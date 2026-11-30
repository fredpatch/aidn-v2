import fs from 'node:fs/promises';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { fileAddress } from '@aidn/shared';
import type { DbExecutor } from '../../../shared/db/index.js';
import {
  documentVersions,
  inspectionAuditPlans,
  inspectionFncs,
  inspectionResultPackages,
  meetings,
  phases,
  requests,
  uploadAssets,
} from '../../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../../shared/uploads-root.js';
import { loadAssignedDossierTeamRequestIds } from '../../dossier-teams/dossier-team-membership.js';
import { resolveStoragePath } from '../../files/file-delivery.js';
import { validateFileContent } from '../../uploads/file-content-validation.js';
import { decideResultEvidenceMutation, deriveResultEvidenceState, isInspectionResultPackageComplete } from './result-evidence.policy.js';
import type {
  InspectionFncView,
  InspectionResultEvidenceView,
  ResultEvidenceCapabilities,
  ResultEvidenceFileView,
} from './result-evidence.types.js';

type PhaseRow = typeof phases.$inferSelect;
type RequestRow = typeof requests.$inferSelect;
type PackageRow = typeof inspectionResultPackages.$inferSelect;
type PlanRow = typeof inspectionAuditPlans.$inferSelect;
type VisitRow = typeof meetings.$inferSelect;
type FncRow = typeof inspectionFncs.$inferSelect;

export interface InspectionResultFacts {
  phase: PhaseRow;
  request: RequestRow;
  resultPackage: PackageRow | null;
  plan: PlanRow | null;
  visit: VisitRow | null;
  hasM7: boolean;
  member: boolean;
  packageCoherent: boolean;
  mutationBlocker: string | null;
  supervisionCurrentDocumentVersionId: number | null;
  supervisionDocument: ResultEvidenceFileView | null;
  closurePreparedCurrentDocumentVersionId: number | null;
  closurePreparedDocument: ResultEvidenceFileView | null;
  closureSignedCurrentDocumentVersionId: number | null;
  closureSignedDocument: ResultEvidenceFileView | null;
  fncs: Array<{ row: FncRow; document: ResultEvidenceFileView | null; currentDocumentVersionId: number | null }>;
}

interface EvidenceCandidate {
  document: typeof documentVersions.$inferSelect;
  asset: typeof uploadAssets.$inferSelect;
}

async function validateCandidate(candidate: EvidenceCandidate): Promise<ResultEvidenceFileView | null> {
  const { document, asset } = candidate;
  if (document.mimeType !== 'application/pdf' || asset.mimeType !== 'application/pdf') return null;
  if (document.fileUrl !== asset.fileUrl || asset.fileUrl !== fileAddress(asset.id)) return null;
  const filePath = resolveStoragePath(UPLOADS_ROOT, asset.storageKey);
  if (!filePath) return null;
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size === 0 || stat.size !== asset.sizeBytes) return null;
    await validateFileContent({ filePath, originalName: asset.originalName, declaredMime: asset.mimeType });
    return {
      documentVersionId: document.id,
      assetId: asset.id,
      fileUrl: asset.fileUrl,
      originalName: asset.originalName,
      mimeType: 'application/pdf',
      sizeBytes: asset.sizeBytes,
    };
  } catch {
    return null;
  }
}

export async function loadInspectionResultFactsByPhase(
  executor: DbExecutor,
  phaseIds: number[],
  actor: { userId: number }
): Promise<Map<number, InspectionResultFacts>> {
  const result = new Map<number, InspectionResultFacts>();
  if (!phaseIds.length) return result;
  const contexts = await executor.select({ phase: phases, request: requests }).from(phases)
    .innerJoin(requests, eq(requests.id, phases.requestId))
    .where(inArray(phases.id, phaseIds));
  if (!contexts.length) return result;
  const requestIds = contexts.map(context => context.request.id);
  const packages = await executor.select().from(inspectionResultPackages).where(inArray(inspectionResultPackages.phaseId, phaseIds));
  const packageIds = packages.map(row => row.id);
  const visitIds = packages.map(row => row.siteVisitId);
  // Sequential DB reads also support a transaction-bound pg client; pg does
  // not permit overlapping queries on one transaction connection.
  const plans = await executor.select().from(inspectionAuditPlans).where(inArray(inspectionAuditPlans.phaseId, phaseIds));
  const visits = await executor.select().from(meetings).where(visitIds.length ? inArray(meetings.id, visitIds) : sql`false`);
  const nextPhases = await executor.select().from(phases).where(and(inArray(phases.requestId, requestIds), eq(phases.phaseCode, 'M7')));
  const fncRows = await executor.select().from(inspectionFncs).where(packageIds.length ? inArray(inspectionFncs.resultPackageId, packageIds) : sql`false`);
  const memberships = await loadAssignedDossierTeamRequestIds(executor, requestIds, actor.userId);

  const fncDocumentIds = fncRows.flatMap(fnc => fnc.documentVersionId === null ? [] : [fnc.documentVersionId]);
  const closureDocumentIds = packages.flatMap(row => [
    row.closurePreparedDocumentVersionId,
    row.closureSignedDocumentVersionId,
  ].filter((id): id is number => id !== null));
  const evidenceOwners = packageIds.length || fncDocumentIds.length || closureDocumentIds.length ? or(
    packageIds.length ? and(eq(documentVersions.ownerType, 'inspection_supervision_report'), inArray(documentVersions.ownerId, packageIds)) : undefined,
    fncDocumentIds.length ? and(eq(documentVersions.ownerType, 'inspection_fnc'), inArray(documentVersions.id, fncDocumentIds)) : undefined,
    closureDocumentIds.length ? and(inArray(documentVersions.id, closureDocumentIds), or(
      eq(documentVersions.ownerType, 'inspection_closure_meeting_cr'),
      eq(documentVersions.ownerType, 'inspection_closure_meeting_cr_signed'),
    )) : undefined,
  ) : sql`false`;
  const currentDocuments = await executor.select().from(documentVersions).where(and(
    eq(documentVersions.isCurrent, true),
    isNull(documentVersions.trashedAt),
    evidenceOwners,
  ));
  const rawEvidence = await executor.select({ document: documentVersions, asset: uploadAssets }).from(documentVersions)
      .innerJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl))
      .where(and(
        eq(documentVersions.isCurrent, true),
        isNull(documentVersions.trashedAt),
        isNull(uploadAssets.orphanedAt),
        evidenceOwners,
      ));

  const validated = new Map<number, ResultEvidenceFileView>();
  await Promise.all(rawEvidence.map(async candidate => {
    const evidence = await validateCandidate(candidate);
    if (evidence) validated.set(candidate.document.id, evidence);
  }));

  for (const context of contexts) {
    const resultPackage = packages.find(row => row.phaseId === context.phase.id) ?? null;
    const plan = resultPackage ? plans.find(row => row.id === resultPackage.auditPlanId) ?? null : null;
    const visit = resultPackage ? visits.find(row => row.id === resultPackage.siteVisitId) ?? null : null;
    const packageCoherent = !!resultPackage && !!plan && !!visit
      && plan.phaseId === context.phase.id && plan.siteVisitId === visit.id && plan.supersededAt === null
      && visit.phaseId === context.phase.id && visit.meetingType === 'site_visit'
      && resultPackage.auditPlanId === plan.id && resultPackage.siteVisitId === visit.id;
    const member = memberships.has(context.request.id);
    const hasM7 = nextPhases.some(row => row.requestId === context.request.id);
    const packageFncs = resultPackage ? fncRows.filter(row => row.resultPackageId === resultPackage.id).sort((a, b) => a.id - b.id) : [];
    const supervisionCandidate = resultPackage ? rawEvidence.find(row =>
      row.document.ownerType === 'inspection_supervision_report'
      && row.document.ownerId === resultPackage.id
      && row.asset.linkedOwnerType === 'inspection_supervision_report'
      && row.asset.linkedOwnerId === resultPackage.id
    ) : undefined;
    const supervisionCurrent = resultPackage ? currentDocuments.find(row =>
      row.ownerType === 'inspection_supervision_report' && row.ownerId === resultPackage.id
    ) : undefined;
    const supervisionDocument = supervisionCandidate ? validated.get(supervisionCandidate.document.id) ?? null : null;
    const closurePreparedCandidate = resultPackage?.closurePreparedDocumentVersionId ? rawEvidence.find(row =>
      row.document.id === resultPackage.closurePreparedDocumentVersionId
      && row.document.ownerType === 'inspection_closure_meeting_cr'
      && row.document.ownerId === resultPackage.id
      && row.asset.linkedOwnerType === 'inspection_closure_meeting_cr'
      && row.asset.linkedOwnerId === resultPackage.id
    ) : undefined;
    const closureSignedCandidate = resultPackage?.closureSignedDocumentVersionId ? rawEvidence.find(row =>
      row.document.id === resultPackage.closureSignedDocumentVersionId
      && row.document.ownerType === 'inspection_closure_meeting_cr_signed'
      && row.document.ownerId === resultPackage.id
      && row.asset.linkedOwnerType === 'inspection_closure_meeting_cr_signed'
      && row.asset.linkedOwnerId === resultPackage.id
    ) : undefined;
    const closurePreparedDocument = closurePreparedCandidate ? validated.get(closurePreparedCandidate.document.id) ?? null : null;
    const closureSignedDocument = closureSignedCandidate ? validated.get(closureSignedCandidate.document.id) ?? null : null;
    const fncs = packageFncs.map(row => {
      if (row.documentVersionId === null) return { row, document: null, currentDocumentVersionId: null };
      const candidate = rawEvidence.find(item => item.document.id === row.documentVersionId
        && item.document.ownerType === 'inspection_fnc' && item.document.ownerId === row.id
        && item.asset.linkedOwnerType === 'inspection_fnc' && item.asset.linkedOwnerId === row.id);
      const current = currentDocuments.find(item => item.ownerType === 'inspection_fnc' && item.ownerId === row.id);
      return { row, document: candidate ? validated.get(candidate.document.id) ?? null : null, currentDocumentVersionId: current?.id ?? row.documentVersionId };
    });
    const mutationBlocker = decideResultEvidenceMutation({
      dossierStatus: context.request.status,
      phaseCode: context.phase.phaseCode,
      phaseStatus: context.phase.status,
      hasM7,
      managedInspection: !!resultPackage || plans.some(row => row.phaseId === context.phase.id),
      packageExists: !!resultPackage,
      packageCoherent,
      visitStatus: visit?.status,
      member,
      completedAt: resultPackage?.completedAt ?? null,
    });
    result.set(context.phase.id, {
      phase: context.phase,
      request: context.request,
      resultPackage,
      plan,
      visit,
      hasM7,
      member,
      packageCoherent,
      mutationBlocker,
      supervisionCurrentDocumentVersionId: supervisionCurrent?.id ?? null,
      supervisionDocument,
      closurePreparedCurrentDocumentVersionId: resultPackage?.closurePreparedDocumentVersionId ?? null,
      closurePreparedDocument,
      closureSignedCurrentDocumentVersionId: resultPackage?.closureSignedDocumentVersionId ?? null,
      closureSignedDocument,
      fncs,
    });
  }
  return result;
}

export async function loadInspectionResultFacts(
  executor: DbExecutor,
  phaseId: number,
  actor: { userId: number }
): Promise<InspectionResultFacts | null> {
  return (await loadInspectionResultFactsByPhase(executor, [phaseId], actor)).get(phaseId) ?? null;
}

function capabilities(facts: InspectionResultFacts): ResultEvidenceCapabilities {
  const mutable = facts.mutationBlocker === null;
  const signedRecorded = facts.closureSignedCurrentDocumentVersionId !== null;
  return {
    canUploadSupervisionReport: mutable && facts.supervisionDocument === null,
    canReplaceSupervisionReport: mutable && facts.supervisionDocument !== null,
    canCreateFnc: mutable,
    canEditFnc: mutable,
    canUploadFncDocument: mutable,
    canReplaceFncDocument: mutable,
    canUploadClosurePreparedCr: mutable && facts.closurePreparedCurrentDocumentVersionId === null && !signedRecorded,
    canReplaceClosurePreparedCr: mutable && facts.closurePreparedCurrentDocumentVersionId !== null && !signedRecorded,
    canRecordClosureSignedReturn: mutable && facts.closurePreparedDocument !== null && !signedRecorded,
  };
}

export function toInspectionResultEvidenceView(facts: InspectionResultFacts | null): InspectionResultEvidenceView | null {
  if (!facts?.resultPackage) return null;
  const fncs: InspectionFncView[] = facts.fncs.map(({ row, document, currentDocumentVersionId }) => ({
    id: row.id,
    clientCreationId: row.clientCreationId,
    businessReference: row.businessReference,
    description: row.description,
    hasDocument: document !== null,
    documentVersionId: currentDocumentVersionId,
    document,
    createdAt: row.createdAt,
  }));
  const incompleteFncIds = fncs.filter(fnc => !fnc.hasDocument).map(fnc => fnc.id);
  const completeness = isInspectionResultPackageComplete({
    inspectionHeld: facts.visit?.status === 'held',
    packageCoherent: facts.packageCoherent,
    supervisionValid: facts.supervisionDocument !== null,
    closurePreparedValid: facts.closurePreparedDocument !== null,
    closureSignedValid: facts.closureSignedDocument !== null,
    fncs: fncs.map(fnc => ({ id: fnc.id, documentValid: fnc.hasDocument })),
  });
  return {
    packageId: facts.resultPackage.id,
    revision: facts.resultPackage.revision,
    performedAt: facts.resultPackage.performedAt,
    recordedAt: facts.resultPackage.createdAt,
    supervisionReport: {
      present: facts.supervisionDocument !== null,
      documentVersionId: facts.supervisionCurrentDocumentVersionId,
      document: facts.supervisionDocument,
    },
    fncs,
    fncCount: fncs.length,
    fncFullyDocumentedCount: fncs.length - incompleteFncIds.length,
    fncIncompleteCount: incompleteFncIds.length,
    incompleteFncIds,
    evidenceStage: deriveResultEvidenceState(facts.supervisionDocument !== null, fncs.map(fnc => fnc.hasDocument)),
    closureMeetingReport: {
      prepared: {
        present: facts.closurePreparedDocument !== null,
        documentVersionId: facts.closurePreparedCurrentDocumentVersionId,
        document: facts.closurePreparedDocument,
      },
      signed: {
        present: facts.closureSignedDocument !== null,
        documentVersionId: facts.closureSignedCurrentDocumentVersionId,
        document: facts.closureSignedDocument,
      },
      final: facts.closureSignedDocument,
    },
    completeness,
    completedAt: facts.resultPackage.completedAt,
    capabilities: capabilities(facts),
  };
}

/** STORAGE-0A - resolves where an upload asset belongs (dossier + stage,
 *  template, report, or its uploader when unlinked). At most two joins; any
 *  broken link in the chain makes the file "unresolvable" (SU only). */
import { and, eq, isNull } from 'drizzle-orm';
import { fileAddress } from '@aidn/shared';
import type { DbExecutor } from '../../shared/db/index.js';
import * as schema from '../../shared/db/schema.js';
import type { FileContext } from './file-access.policy.js';
import { isFormalGateCircuitSourceAsset } from '../formal-request/formal-gate-evidence.js';
import { isInspectionM6ClosureOwnerType, isInspectionPacOwnerType, isInspectionResultEvidenceOwnerType } from '../uploads/uploads.types.js';
import { hasTrustedManagedM6Closure } from '../site-inspection/m6-closure/m6-closure.trust.js';
import { trustedExternalClosureDocument } from '../site-inspection/external-closure.policy.js';
import { isExternalM6, isOperationalPhase } from '../site-inspection/external-tracking.js';

export interface AssetForContext {
  id: number;
  storageKey: string;
  linkedOwnerType: string | null;
  linkedOwnerId: number | null;
  uploadedByUserId: number | null;
  uploadedByApplicantId: number | null;
}

type PhaseOwnedType =
  | 'formal_request_document'
  | 'preliminary_evaluation_form'
  | 'payment_invoice'
  | 'payment_proof'
  | 'meeting_report'
  | 'meeting_report_signed'
  | 'orientation_report_final';
// Final orientation CR follows its meeting -> phase -> request.

export interface FileContextStore {
  /** Only returns an exact, live pinned document/asset binding. */
  findInspectionAuditPlan(ownerId: number, assetId: number): Promise<{ phaseId: number; current: boolean } | null>;
  findInspectionResultEvidence(
    ownerType:
      | 'inspection_supervision_report'
      | 'inspection_fnc'
      | 'inspection_closure_meeting_cr'
      | 'inspection_closure_meeting_cr_signed',
    ownerId: number,
    assetId: number
  ): Promise<{
    requestId: number;
    phaseId: number;
    completed: boolean;
    preparedClosureForSignature?: boolean;
    finalClosureCr?: boolean;
  } | null>;
  findInspectionPacSubmission(ownerId: number, assetId: number): Promise<{ requestId: number; phaseId: number } | null>;
  /** INSPECTION-V2F - only the exact pinned official/signed courrier of an FB-24 attempt. */
  findInspectionM6ClosureCourrier(
    ownerType: 'inspection_m6_closure_courrier' | 'inspection_m6_closure_courrier_signed',
    ownerId: number,
    assetId: number
  ): Promise<{ requestId: number; phaseId: number; active: boolean; completed: boolean } | null>;
  isFormalGateCircuitSource(ownerId: number, assetId: number): Promise<boolean>;
  findRequestApplicant(requestId: number): Promise<number | null>;
  findDgCircuit(dgCircuitDocumentId: number): Promise<{ requestId: number; entityType: string } | null>;
  findPhase(phaseId: number): Promise<{ requestId: number; phaseCode: string; externalM6?: boolean } | null>;
  /** WORKFLOW-FOUNDATION-1B - the phase has a closure courrier (any status). */
  hasPhaseClosureCircuit(phaseId: number): Promise<boolean>;
  findSignedPreliminaryClosure(phaseId: number): Promise<{ fileUrl: string } | null>;
  /** INSPECTION-V2H-H2B - the DG-signed return of an M7 closure courrier (M7 stays open). */
  findSignedM7Closure(phaseId: number): Promise<{ fileUrl: string } | null>;
  findSignedExternalM6Closure?(phaseId: number): Promise<{ fileUrl: string } | null>;
  findOwnerPhaseId(ownerType: PhaseOwnedType, ownerId: number): Promise<number | null>;
  findCertificateRequest(certificateId: number): Promise<number | null>;
  /** INSPECTION-V2H-H2A - the M7 letter row, and whether this asset is its current version. */
  findM7Deliverable(deliverableId: number, assetId: number): Promise<{ requestId: number; finalized: boolean; current: boolean } | null>;
  findLegalDecisionRequest(taskId: number): Promise<number | null>;
  findProposalRequest(proposalId:number):Promise<number|null>;
  findTemplate(templateId: number): Promise<{ active: boolean; fileUrl: string | null } | null>;
  reportExists(reportId: number): Promise<boolean>;
}

const PHASE_OWNED = new Set<string>([
  'formal_request_document',
  'preliminary_evaluation_form',
  'payment_invoice',
  'payment_proof',
  'meeting_report',
  'meeting_report_signed',
  'orientation_report_final',
]);

const UNRESOLVABLE: FileContext = { kind: 'unresolvable' };

async function dossier(
  store: FileContextStore,
  ownerType: string,
  requestId: number | null,
  stage: string
): Promise<FileContext> {
  if (requestId === null) return UNRESOLVABLE;
  const applicantId = await store.findRequestApplicant(requestId);
  return applicantId === null ? UNRESOLVABLE : { kind: 'dossier', ownerType, requestId, applicantId, stage };
}

async function phaseDossier(store: FileContextStore, ownerType: string, phaseId: number | null): Promise<FileContext> {
  if (phaseId === null) return UNRESOLVABLE;
  const phase = await store.findPhase(phaseId);
  if (phase?.externalM6 && ownerType !== 'phase_closure_document') return UNRESOLVABLE;
  if (!phase) return UNRESOLVABLE;
  const context = await dossier(store, ownerType, phase.requestId, phase.phaseCode);
  return context.kind === 'dossier' && phase.externalM6 ? { ...context, externalM6Closure: true } : context;
}

export async function resolveAssetContext(asset: AssetForContext, store: FileContextStore): Promise<FileContext> {
  const { linkedOwnerType: ownerType, linkedOwnerId: ownerId } = asset;
  if (!ownerType || ownerId === null) {
    return {
      kind: 'unlinked',
      uploadedByUserId: asset.uploadedByUserId,
      uploadedByApplicantId: asset.uploadedByApplicantId,
    };
  }

  if (ownerType === 'dg_circuit_document') {
    const circuit = await store.findDgCircuit(ownerId);
    // Both circuits share this owner type: the stage tells them apart (SESSION1-M1-1).
    const stage = ['dn_director_annotation','pre_evaluation_dn_annotation','formal_request_dn_annotation'].includes(circuit?.entityType??'') ? 'dn_annotation' : circuit?.entityType==='pre_evaluation_proposal'?'preliminary_proposal_dg':'dg_circuit';
    return dossier(store, ownerType, circuit?.requestId ?? null, stage);
  }
  if (ownerType === 'inspection_audit_plan') {
    const plan = await store.findInspectionAuditPlan(ownerId, asset.id);
    if (!plan) return UNRESOLVABLE;
    const context = await phaseDossier(store, ownerType, plan.phaseId);
    return context.kind === 'dossier' && context.stage === 'M6'
      ? { ...context, currentAuditPlan: plan.current } : UNRESOLVABLE;
  }
  if (isInspectionResultEvidenceOwnerType(ownerType)) {
    const evidence = await store.findInspectionResultEvidence(ownerType, ownerId, asset.id);
    if (!evidence) return UNRESOLVABLE;
    const context = await dossier(store, ownerType, evidence.requestId, 'M6');
    return context.kind === 'dossier' ? {
      ...context,
      currentResultEvidence: true,
      resultEvidencePhaseId: evidence.phaseId,
      resultEvidenceCompleted: evidence.completed,
      preparedClosureForSignature: evidence.preparedClosureForSignature,
      finalClosureCr: evidence.finalClosureCr,
    } : UNRESOLVABLE;
  }
  if (isInspectionPacOwnerType(ownerType)) {
    const pac = await store.findInspectionPacSubmission(ownerId, asset.id);
    if (!pac) return UNRESOLVABLE;
    const context = await dossier(store, ownerType, pac.requestId, 'M6');
    return context.kind === 'dossier' ? { ...context, currentResultEvidence: true, resultEvidencePhaseId: pac.phaseId } : UNRESOLVABLE;
  }
  if (isInspectionM6ClosureOwnerType(ownerType)) {
    const closure = await store.findInspectionM6ClosureCourrier(ownerType, ownerId, asset.id);
    if (!closure) return UNRESOLVABLE;
    const context = await dossier(store, ownerType, closure.requestId, 'M6');
    return context.kind === 'dossier' ? {
      ...context,
      currentM6ClosureCourrier: true,
      m6ClosureAttemptActive: closure.active,
      m6ClosureCompleted: closure.completed,
      resultEvidencePhaseId: closure.phaseId,
    } : UNRESOLVABLE;
  }
  if (PHASE_OWNED.has(ownerType)) {
    const context = await phaseDossier(store, ownerType, await store.findOwnerPhaseId(ownerType as PhaseOwnedType, ownerId));
    if (ownerType === 'formal_request_document' && context.kind === 'dossier' && context.stage === 'M4'
      && await store.isFormalGateCircuitSource(ownerId, asset.id)) return { ...context, formalGateCircuitSource: true };
    return context;
  }
  if (ownerType === 'phase_closure_document') {
    const context = await phaseDossier(store, ownerType, ownerId);
    if (context.kind !== 'dossier') return context;
    const closureCourrier = await store.hasPhaseClosureCircuit(ownerId);
    const signed = context.stage === 'M3' ? await store.findSignedPreliminaryClosure(ownerId)
      : context.stage === 'M7' ? await store.findSignedM7Closure(ownerId) : null;
    const externalSigned = context.externalM6Closure ? await store.findSignedExternalM6Closure?.(ownerId) : null;
    return {
      ...context,
      ...(closureCourrier ? { closureCourrier: true } : {}),
      ...(signed?.fileUrl === fileAddress(asset.id) ? { applicantSignedClosure: true } : {}),
      ...(externalSigned?.fileUrl === fileAddress(asset.id) ? { applicantSignedExternalM6Closure: true } : {}),
    };
  }
  if (ownerType === 'certificate_document') {
    return dossier(store, ownerType, await store.findCertificateRequest(ownerId), 'M7');
  }
  if (ownerType === 'm7_document_deliverable') {
    const deliverable = await store.findM7Deliverable(ownerId, asset.id);
    if (!deliverable) return UNRESOLVABLE;
    const context = await dossier(store, ownerType, deliverable.requestId, 'M7');
    return context.kind === 'dossier'
      ? { ...context, currentM7Deliverable: deliverable.current, m7DeliverableFinalized: deliverable.finalized }
      : context;
  }
  if (ownerType === 'document_template') {
    const template = await store.findTemplate(ownerId);
    if (!template) return UNRESOLVABLE;
    // Current = the template points at this asset (stable address, or the
    // legacy /uploads address until the rewrite has run).
    const isCurrent =
      template.fileUrl === fileAddress(asset.id) || template.fileUrl === `/uploads/${asset.storageKey}`;
    return { kind: 'template', active: template.active, isCurrent };
  }
  if (ownerType === 'report') {
    return (await store.reportExists(ownerId)) ? { kind: 'report' } : UNRESOLVABLE;
  }
  if (ownerType === 'legal_decision') {
    return dossier(store, ownerType, await store.findLegalDecisionRequest(ownerId), 'legal_decision');
  }
  if(ownerType==='dossier_team_proposal')return dossier(store,ownerType,await store.findProposalRequest(ownerId),'team_proposal');
  return UNRESOLVABLE;
}

type Executor = DbExecutor;

/** A single evidence chain serves both Portal projection and asset authorization.
 * Missing, stale, unsigned or foreign evidence never produces an applicant link. */
export async function findSignedPreliminaryClosureDocument(
  executor: Executor,
  phaseId: number
): Promise<{ fileUrl: string } | null> {
  const { phases, phaseClosureCircuits: closure, documentVersions: versions, uploadAssets: assets } = schema;
  const [row] = await executor
    .select({ assetId: assets.id, fileUrl: assets.fileUrl })
    .from(phases)
    .innerJoin(closure, and(eq(closure.phaseId, phases.id), eq(closure.requestId, phases.requestId)))
    .innerJoin(versions, and(
      eq(versions.ownerType, 'phase_closure_document'), eq(versions.ownerId, phases.id),
      eq(versions.fileUrl, closure.signedDocumentUrl), eq(versions.isCurrent, true), isNull(versions.trashedAt)
    ))
    .innerJoin(assets, and(
      eq(assets.fileUrl, versions.fileUrl), eq(assets.linkedOwnerType, 'phase_closure_document'),
      eq(assets.linkedOwnerId, phases.id), isNull(assets.orphanedAt)
    ))
    .where(and(
      eq(phases.id, phaseId), eq(phases.phaseCode, 'M3'), eq(phases.status, 'closed'),
      eq(closure.status, 'signed_returned'), eq(phases.closureDocumentUrl, closure.signedDocumentUrl)
    ));
  return row && row.fileUrl === fileAddress(row.assetId) ? { fileUrl: row.fileUrl } : null;
}

/** INSPECTION-V2H-H2B - the exact current signed return of the M7 closure
 *  courrier, owned by that M7 phase. Unlike M3 the phase stays open. */
export async function findSignedM7ClosureDocument(executor: Executor, phaseId: number): Promise<{ fileUrl: string } | null> {
  const { phases, phaseClosureCircuits: closure, documentVersions: versions, uploadAssets: assets } = schema;
  const [row] = await executor
    .select({ assetId: assets.id, fileUrl: assets.fileUrl })
    .from(phases)
    .innerJoin(closure, and(eq(closure.phaseId, phases.id), eq(closure.requestId, phases.requestId)))
    .innerJoin(versions, and(
      eq(versions.ownerType, 'phase_closure_document'), eq(versions.ownerId, phases.id),
      eq(versions.fileUrl, closure.signedDocumentUrl), eq(versions.isCurrent, true), isNull(versions.trashedAt)
    ))
    .innerJoin(assets, and(
      eq(assets.fileUrl, versions.fileUrl), eq(assets.linkedOwnerType, 'phase_closure_document'),
      eq(assets.linkedOwnerId, phases.id), isNull(assets.orphanedAt)
    ))
    .where(and(eq(phases.id, phaseId), eq(phases.phaseCode, 'M7'), eq(closure.status, 'signed_returned')));
  return row && row.fileUrl === fileAddress(row.assetId) ? { fileUrl: row.fileUrl } : null;
}

export function createDbFileContextStore(executor: Executor): FileContextStore {
  const one = async <T>(rows: Promise<T[]>): Promise<T | null> => (await rows)[0] ?? null;
  return {
    async findInspectionAuditPlan(ownerId, assetId) {
      const { inspectionAuditPlans: plans, documentVersions: versions, uploadAssets: assets } = schema;
      const rows = await executor.select({ phaseId: plans.phaseId, supersededAt: plans.supersededAt })
        .from(plans)
        .innerJoin(versions, and(eq(versions.id, plans.documentVersionId),
          eq(versions.ownerType, 'inspection_audit_plan'), eq(versions.ownerId, plans.id),
          eq(versions.isCurrent, true), isNull(versions.trashedAt), eq(versions.mimeType, 'application/pdf')))
        .innerJoin(assets, and(eq(assets.fileUrl, versions.fileUrl),
          eq(assets.id, assetId), eq(assets.fileUrl, fileAddress(assetId)), eq(assets.linkedOwnerType, 'inspection_audit_plan'),
          eq(assets.linkedOwnerId, plans.id), isNull(assets.orphanedAt), eq(assets.mimeType, 'application/pdf')))
        .where(eq(plans.id, ownerId));
      if (rows.length !== 1) return null;
      return { phaseId: rows[0].phaseId, current: rows[0].supersededAt === null };
    },
    async findInspectionResultEvidence(ownerType, ownerId, assetId) {
      const { documentVersions: versions, uploadAssets: assets, inspectionResultPackages: packages, inspectionFncs: fncs, phases: phaseTable } = schema;
      if (ownerType === 'inspection_supervision_report') {
        const rows = await executor.select({ requestId: phaseTable.requestId, phaseId: packages.phaseId, completedAt: packages.completedAt }).from(packages)
          .innerJoin(phaseTable, eq(phaseTable.id, packages.phaseId))
          .innerJoin(versions, and(eq(versions.ownerType, ownerType), eq(versions.ownerId, packages.id), eq(versions.isCurrent, true), isNull(versions.trashedAt), eq(versions.mimeType, 'application/pdf')))
          .innerJoin(assets, and(eq(assets.id, assetId), eq(assets.fileUrl, versions.fileUrl), eq(assets.fileUrl, fileAddress(assetId)), eq(assets.linkedOwnerType, ownerType), eq(assets.linkedOwnerId, packages.id), isNull(assets.orphanedAt), eq(assets.mimeType, 'application/pdf')))
          .where(and(eq(packages.id, ownerId), isOperationalPhase(executor)));
        return rows.length === 1 ? { requestId: rows[0].requestId, phaseId: rows[0].phaseId, completed: rows[0].completedAt !== null } : null;
      }
      if (ownerType === 'inspection_closure_meeting_cr' || ownerType === 'inspection_closure_meeting_cr_signed') {
        const pointer = ownerType === 'inspection_closure_meeting_cr'
          ? packages.closurePreparedDocumentVersionId
          : packages.closureSignedDocumentVersionId;
        const rows = await executor.select({ requestId: phaseTable.requestId, phaseId: packages.phaseId, completedAt: packages.completedAt }).from(packages)
          .innerJoin(phaseTable, eq(phaseTable.id, packages.phaseId))
          .innerJoin(versions, and(
            eq(versions.id, pointer), eq(versions.ownerType, ownerType), eq(versions.ownerId, packages.id),
            eq(versions.isCurrent, true), isNull(versions.trashedAt), eq(versions.mimeType, 'application/pdf')
          ))
          .innerJoin(assets, and(
            eq(assets.id, assetId), eq(assets.fileUrl, versions.fileUrl), eq(assets.fileUrl, fileAddress(assetId)),
            eq(assets.linkedOwnerType, ownerType), eq(assets.linkedOwnerId, packages.id),
            isNull(assets.orphanedAt), eq(assets.mimeType, 'application/pdf')
          ))
          .where(and(eq(packages.id, ownerId), isOperationalPhase(executor)));
        return rows.length === 1 ? {
          requestId: rows[0].requestId,
          phaseId: rows[0].phaseId,
          completed: rows[0].completedAt !== null,
          ...(ownerType === 'inspection_closure_meeting_cr' ? { preparedClosureForSignature: true } : { finalClosureCr: true }),
        } : null;
      }
      const rows = await executor.select({ requestId: phaseTable.requestId, phaseId: packages.phaseId, completedAt: packages.completedAt }).from(fncs)
        .innerJoin(packages, eq(packages.id, fncs.resultPackageId))
        .innerJoin(phaseTable, eq(phaseTable.id, packages.phaseId))
        .innerJoin(versions, and(eq(versions.id, fncs.documentVersionId), eq(versions.ownerType, ownerType), eq(versions.ownerId, fncs.id), eq(versions.isCurrent, true), isNull(versions.trashedAt), eq(versions.mimeType, 'application/pdf')))
        .innerJoin(assets, and(eq(assets.id, assetId), eq(assets.fileUrl, versions.fileUrl), eq(assets.fileUrl, fileAddress(assetId)), eq(assets.linkedOwnerType, ownerType), eq(assets.linkedOwnerId, fncs.id), isNull(assets.orphanedAt), eq(assets.mimeType, 'application/pdf')))
        .where(and(eq(fncs.id, ownerId), isOperationalPhase(executor)));
      return rows.length === 1 ? { requestId: rows[0].requestId, phaseId: rows[0].phaseId, completed: rows[0].completedAt !== null } : null;
    },
    async findInspectionPacSubmission(ownerId, assetId) {
      const { inspectionFncPacSubmissions: pac, inspectionFncs: fncs, inspectionResultPackages: packages, phases: phaseTable, documentVersions: versions, uploadAssets: assets } = schema;
      const rows = await executor.select({ requestId: phaseTable.requestId, phaseId: packages.phaseId }).from(pac)
        .innerJoin(fncs, eq(fncs.id, pac.fncId)).innerJoin(packages, eq(packages.id, fncs.resultPackageId)).innerJoin(phaseTable, eq(phaseTable.id, packages.phaseId))
        .innerJoin(versions, and(eq(versions.id, pac.documentVersionId), eq(versions.ownerType, 'inspection_fnc_pac'), eq(versions.ownerId, pac.id), eq(versions.isCurrent, true), isNull(versions.trashedAt), eq(versions.mimeType, 'application/pdf')))
        .innerJoin(assets, and(eq(assets.id, assetId), eq(assets.fileUrl, versions.fileUrl), eq(assets.fileUrl, fileAddress(assetId)), eq(assets.linkedOwnerType, 'inspection_fnc_pac'), eq(assets.linkedOwnerId, pac.id), isNull(assets.orphanedAt), eq(assets.mimeType, 'application/pdf')))
        .where(and(eq(pac.id, ownerId), isOperationalPhase(executor)));
      return rows.length === 1 ? rows[0] : null;
    },
    async findInspectionM6ClosureCourrier(ownerType, ownerId, assetId) {
      const { inspectionM6Closures: closures, phaseClosureCircuits: circuits, documentVersions: versions, uploadAssets: assets } = schema;
      const pinned = ownerType === 'inspection_m6_closure_courrier' ? closures.officialDocumentVersionId : closures.signedDocumentVersionId;
      const rows = await executor.select({
        requestId: closures.requestId, phaseId: closures.phaseId,
        cancelledAt: closures.cancelledAt, completedAt: closures.completedAt, circuitStatus: circuits.status,
      }).from(closures)
        .innerJoin(schema.phases, eq(schema.phases.id, closures.phaseId))
        .innerJoin(circuits, and(eq(circuits.id, closures.closureCircuitId), eq(circuits.phaseId, closures.phaseId)))
        .innerJoin(versions, and(eq(versions.id, pinned), eq(versions.ownerType, ownerType), eq(versions.ownerId, closures.id), eq(versions.isCurrent, true), isNull(versions.trashedAt), eq(versions.mimeType, 'application/pdf')))
        .innerJoin(assets, and(eq(assets.id, assetId), eq(assets.fileUrl, versions.fileUrl), eq(assets.fileUrl, fileAddress(assetId)), eq(assets.linkedOwnerType, ownerType), eq(assets.linkedOwnerId, closures.id), isNull(assets.orphanedAt), eq(assets.mimeType, 'application/pdf')))
        .where(and(eq(closures.id, ownerId), isOperationalPhase(executor)));
      if (rows.length !== 1) return null;
      const [row] = rows;
      return {
        requestId: row.requestId,
        phaseId: row.phaseId,
        active: row.cancelledAt === null && row.completedAt === null && (row.circuitStatus === 'submitted' || row.circuitStatus === 'in_signature_circuit'),
        // F2 - completion counts only with the full trusted provenance, re-read
        // and re-validated on every access (direct download and grant use).
        completed: row.cancelledAt === null && row.completedAt !== null && await hasTrustedManagedM6Closure(executor, row.phaseId),
      };
    },
    isFormalGateCircuitSource: (ownerId, assetId) => isFormalGateCircuitSourceAsset(executor, ownerId, assetId),
    findSignedPreliminaryClosure: (phaseId) => findSignedPreliminaryClosureDocument(executor, phaseId),
    findSignedM7Closure: (phaseId) => findSignedM7ClosureDocument(executor, phaseId),
    async findSignedExternalM6Closure(phaseId) {
      const [phase] = await executor.select().from(schema.phases).where(eq(schema.phases.id, phaseId));
      return phase ? trustedExternalClosureDocument(executor, phase) : null;
    },
    async findRequestApplicant(requestId) {
      const row = await one(
        executor.select({ applicantId: schema.requests.applicantId }).from(schema.requests).where(eq(schema.requests.id, requestId))
      );
      return row?.applicantId ?? null;
    },
    async findDgCircuit(id) {
      const row = await one(
        executor
          .select({
            requestId: schema.dgCircuitDocuments.requestId,
            entityType: schema.dgCircuitDocuments.entityType,
          })
          .from(schema.dgCircuitDocuments)
          .where(eq(schema.dgCircuitDocuments.id, id))
      );
      return row ?? null;
    },
    async findPhase(id) {
      return one(
        executor
          .select({ requestId: schema.phases.requestId, phaseCode: schema.phases.phaseCode, externalM6: isExternalM6(executor).mapWith(Boolean) })
          .from(schema.phases)
          .where(eq(schema.phases.id, id))
      );
    },
    async hasPhaseClosureCircuit(phaseId) {
      const row = await one(
        executor
          .select({ id: schema.phaseClosureCircuits.id })
          .from(schema.phaseClosureCircuits)
          // INSPECTION-V2F - an FB-24 circuit grants only its own pinned courrier
          // (inspection_m6_closure_courrier policy), never phase_closure_document files.
          .leftJoin(schema.inspectionM6Closures, eq(schema.inspectionM6Closures.closureCircuitId, schema.phaseClosureCircuits.id))
          .where(and(eq(schema.phaseClosureCircuits.phaseId, phaseId), isNull(schema.inspectionM6Closures.id)))
          .limit(1)
      );
      return row !== null;
    },
    async findOwnerPhaseId(ownerType, id) {
      const table = {
        formal_request_document: schema.formalRequestDocuments,
        preliminary_evaluation_form: schema.preliminaryEvaluationForms,
        payment_invoice: schema.payments,
        payment_proof: schema.payments,
        meeting_report: schema.meetings,
        meeting_report_signed: schema.meetings,
        orientation_report_final: schema.meetings,
      }[ownerType];
      const row = await one(executor.select({ phaseId: table.phaseId }).from(table).where(eq(table.id, id)));
      return row?.phaseId ?? null;
    },
    async findCertificateRequest(id) {
      const row = await one(
        executor.select({ requestId: schema.certificates.requestId }).from(schema.certificates).where(eq(schema.certificates.id, id))
      );
      return row?.requestId ?? null;
    },
    async findM7Deliverable(id, assetId) {
      const row = await one(
        executor
          .select({ requestId: schema.m7DocumentDeliverables.requestId, finalizedAt: schema.m7DocumentDeliverables.finalizedAt, fileUrl: schema.documentVersions.fileUrl, isCurrent: schema.documentVersions.isCurrent, ownerType: schema.documentVersions.ownerType, ownerId: schema.documentVersions.ownerId })
          .from(schema.m7DocumentDeliverables)
          .leftJoin(schema.documentVersions, eq(schema.documentVersions.id, schema.m7DocumentDeliverables.currentDocumentVersionId))
          .where(eq(schema.m7DocumentDeliverables.id, id))
      );
      if (!row) return null;
      const pinnedHere = row.ownerType === 'm7_document_deliverable' && row.ownerId === id;
      return { requestId: row.requestId, finalized: row.finalizedAt !== null, current: pinnedHere && row.isCurrent === true && row.fileUrl === fileAddress(assetId) };
    },
    async findTemplate(id) {
      return one(
        executor
          .select({ active: schema.documentTemplates.active, fileUrl: schema.documentTemplates.fileUrl })
          .from(schema.documentTemplates)
          .where(eq(schema.documentTemplates.id, id))
      );
    },
    async reportExists(id) {
      return (await one(executor.select({ id: schema.reports.id }).from(schema.reports).where(eq(schema.reports.id, id)))) !== null;
    },
    async findLegalDecisionRequest(id) {
      const row = await one(executor.select({ requestId: schema.legalDecisionTasks.requestId }).from(schema.legalDecisionTasks).where(eq(schema.legalDecisionTasks.id, id)));
      return row?.requestId ?? null;
    },
    async findProposalRequest(id){const row=await one(executor.select({requestId:schema.dossierTeamProposals.requestId}).from(schema.dossierTeamProposals).where(eq(schema.dossierTeamProposals.id,id)));return row?.requestId??null;},
  };
}

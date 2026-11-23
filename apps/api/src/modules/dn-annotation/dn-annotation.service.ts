import { alias } from 'drizzle-orm/pg-core';
import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { DN_CIRCUIT_BUCKETS, OPERATIONAL_OWNERS, countBuckets, workingDaysBetween, type PublicHolidays } from '@aidn/shared';
import { db } from '../../shared/db/index.js';
import { applicants, dgCircuitDocuments, documentVersions, dossierTeamProposals, organisations, requests, phases } from '../../shared/db/schema.js';
import { loadPreliminaryArtifactsForRequests } from '../preliminary-workflow/preliminary-workflow.facts.js';
import { derivePreliminaryWorkflow } from '../preliminary-workflow/preliminary-workflow.view.js';
import { lockOpenPreliminary } from '../dossier-teams/team-validation.js';
import { assertFirstDgReturned } from '../preliminary-workflow/preliminary-workflow.guards.js';
import { logAudit } from '../auth/auth.service.js';
import {
  claimUploadAsset,
  linkLockedAsset,
  trashCurrentVersions,
  versionValues,
  type PreparedAttachment,
} from '../uploads/upload-attachment.js';
import { relocateDossierAssetAfterCommit, type RelocationTarget } from '../files/relocate-asset.js';
import { assertDossierOpen, dossierFlags } from '../requests/dossier-open.js';
import { getPublicHolidays } from '../system-parameters/system-parameters.service.js';
import { cleanupGeneratedFileOnFailure } from '../files/generated-file-cleanup.js';
import type {
  DnAnnotationAction,
  DnAnnotationTaskView,
  DnCircuitQueueItem,
  DnCircuitQueueResponse,
} from './dn-annotation.types.js';

import { FORMAL_DN_ENTITY_TYPE, ensureFormalDnCircuit, hasVerifiedFormalDnReturn } from '../formal-request/formal-dn-circuit.js';
import { lockFormalPhase } from '../formal-request/formal-phase-guard.js';
import { assertVerifiedFormalGateReturn, loadVerifiedFormalGateReturns } from '../formal-request/formal-gate-evidence.js';

type Circuit = typeof dgCircuitDocuments.$inferSelect;

const ENTITY_TYPE = 'dn_director_annotation' as const;
/** The Circuit Directeur DN rows (ROLE-ANALYTICS-1C history). */
export const DN_CIRCUIT_ENTITY_TYPE = ENTITY_TYPE;

/** The only task id shape: `dn_director_annotation:<requestId>`. */
function parseTaskId(taskId: string): number {
  const [source, rawRequestId] = taskId.split(':');
  const requestId = Number(rawRequestId);
  if (![ENTITY_TYPE,'pre_evaluation_dn_annotation',FORMAL_DN_ENTITY_TYPE].includes(source) || !Number.isSafeInteger(requestId)||requestId<=0) throw new Error('DN_TASK_INVALID');
  return requestId;
}

type Operational = Pick<DnCircuitQueueItem, 'bucket' | 'state' | 'owner' | 'actionKey' | 'blockReason'>;

function operationalOf(status: string, dossierClosed: boolean): Operational {
  const pending = status === 'submitted' || status === 'in_signature_circuit';
  if (pending && dossierClosed) return { bucket: 'inactive', state: 'done', owner: null, actionKey: 'none', blockReason: 'dossier_closed' };
  if (status === 'submitted') return { bucket: 'to_send', state: 'action_required', owner: OPERATIONAL_OWNERS.assistantDn, actionKey: 'send_to_director', blockReason: null };
  if (status === 'in_signature_circuit') return { bucket: 'with_director', state: 'waiting', owner: OPERATIONAL_OWNERS.assistantDn, actionKey: 'record_director_annotation', blockReason: null };
  if (status === 'pending_review') return { bucket: 'returned', state: 'done', owner: null, actionKey: 'handed_to_dn', blockReason: null };
  return { bucket: 'inactive', state: 'done', owner: null, actionKey: 'none', blockReason: null };
}

function stepSinceOf(row: Circuit): Date {
  if (row.status === 'in_signature_circuit') return row.signatureSentAt ?? row.depositedAt;
  if (row.status === 'pending_review') return row.pendingReviewAt ?? row.depositedAt;
  return row.depositedAt;
}

function actionsFor(status: string): DnAnnotationAction[] {
  if (status === 'submitted') return ['send_to_director'];
  if (status === 'in_signature_circuit') return ['upload_annotated_return'];
  return [];
}

interface Context {
  holidays: PublicHolidays;
  now: Date;
  requestsById: Map<
    number,
    { reference: string; requestType: string; status: string; organisationName: string | null; applicantName: string | null }
  >;
  documentsByCircuitId: Map<number, { fileUrl: string; mimeType: string }>;
  versionCountByCircuitId: Map<number, number>;
  closedPreliminaryRequests: Set<number>;
  closedFormalRequests: Set<number>;
}

async function loadContext(rows: Circuit[]): Promise<Context> {
  const requestIds = [...new Set(rows.map((row) => row.requestId))];
  const circuitIds = rows.map((row) => row.id);
  const formalPhases = alias(phases, 'formal_phases');
  const [holidays, requestRows, versionRows] = await Promise.all([
    getPublicHolidays(),
    requestIds.length === 0
      ? Promise.resolve([])
      : db
          .select({
            id: requests.id,
            reference: requests.reference,
            requestType: requests.requestType,
            status: requests.status,
            organisationName: organisations.name,
            applicantName: applicants.fullName,
            preliminaryStatus: phases.status,
            formalStatus: formalPhases.status,
          })
          .from(requests)
          .leftJoin(organisations, eq(organisations.id, requests.organisationId))
          .leftJoin(applicants, eq(applicants.id, requests.applicantId))
          .leftJoin(phases, and(eq(phases.requestId, requests.id), eq(phases.phaseCode, 'M3')))
          .leftJoin(formalPhases, and(eq(formalPhases.requestId, requests.id), eq(formalPhases.phaseCode, 'M4')))
          .where(inArray(requests.id, requestIds)),
    circuitIds.length === 0
      ? Promise.resolve([])
      : db
          .select({
            ownerId: documentVersions.ownerId,
            fileUrl: documentVersions.fileUrl,
            mimeType: documentVersions.mimeType,
            isCurrent: documentVersions.isCurrent,
          })
          .from(documentVersions)
          .where(and(eq(documentVersions.ownerType, 'dg_circuit_document'), inArray(documentVersions.ownerId, circuitIds))),
  ]);
  const documentsByCircuitId = new Map<number, { fileUrl: string; mimeType: string }>();
  const versionCountByCircuitId = new Map<number, number>();
  for (const row of versionRows) {
    versionCountByCircuitId.set(row.ownerId, (versionCountByCircuitId.get(row.ownerId) ?? 0) + 1);
    if (row.isCurrent) documentsByCircuitId.set(row.ownerId, { fileUrl: row.fileUrl, mimeType: row.mimeType });
  }
  return {
    holidays,
    now: new Date(),
    requestsById: new Map(requestRows.map((row) => [row.id, row])),
    documentsByCircuitId,
    versionCountByCircuitId,
    closedFormalRequests: new Set(requestRows.filter(r => r.formalStatus !== 'open').map(r => r.id)),
    closedPreliminaryRequests:new Set(requestRows.filter((r)=>r.preliminaryStatus==='closed').map((r)=>r.id)),
  };
}

function buildView(row: Circuit, ctx: Context): DnCircuitQueueItem | null {
  const request = ctx.requestsById.get(row.requestId);
  if (!request) return null;
  const flags = dossierFlags(request.status);
  const inactive=flags.dossierClosed||(row.entityType === FORMAL_DN_ENTITY_TYPE && ctx.closedFormalRequests.has(row.requestId))||(row.entityType==='pre_evaluation_dn_annotation'&&ctx.closedPreliminaryRequests.has(row.requestId));
  const document = ctx.documentsByCircuitId.get(row.id);
  const withDirector = row.status === 'in_signature_circuit' && row.signatureSentAt !== null;
  return {
    id: `${row.entityType}:${row.requestId}`,
    source: row.entityType,
    phaseHref: row.entityType === FORMAL_DN_ENTITY_TYPE ? `/demandes/${row.requestId}/phase-formelle` : undefined,
    sourceLabel: row.entityType === FORMAL_DN_ENTITY_TYPE ? 'Demande formelle - retour DG reçu' : row.entityType==='pre_evaluation_dn_annotation'?'Pré-évaluation - annotation Directeur DN':'Demande initiale - annotation Directeur DN',
    requestId: row.requestId,
    requestReference: request.reference,
    organisationName: request.organisationName ?? '-',
    ...operationalOf(row.status, inactive),
    urgency: 'normal', // D10: Directeur DN aging is informational only
    stepSince: stepSinceOf(row).toISOString(),
    dueAt: null,
    requestType: request.requestType,
    applicantName: request.applicantName ?? '-',
    circuitDocumentId: row.id,
    fileUrl: document?.fileUrl ?? null,
    mimeType: document?.mimeType ?? null,
    createdAt: row.depositedAt,
    sentToDirectorAt: row.signatureSentAt,
    returnedAt: row.pendingReviewAt,
    // K7c - closed dossier: read-only, no action.
    availableActions: inactive ? [] : actionsFor(row.status),
    ...flags,
    directorWorkingDays: withDirector
      ? Math.floor(workingDaysBetween(row.signatureSentAt!, ctx.now, ctx.holidays))
      : null,
    predatesProcess: row.status === 'pending_review' && (ctx.versionCountByCircuitId.get(row.id) ?? 0) === 0,
  };
}

async function viewOf(circuit: Circuit): Promise<DnAnnotationTaskView> {
  const view = buildView(circuit, await loadContext([circuit]));
  if (!view) throw new Error('DN_TASK_NOT_FOUND');
  return view;
}

/** K7d - a pending circuit on a closed dossier is `inactive`: outside the
 *  to_send / with_director lists and counts, still present in the full list. */
export async function listDnAnnotationTasks(filters: {
  bucket?: string;
}): Promise<DnCircuitQueueResponse> {
  const rows = await db
    .select()
    .from(dgCircuitDocuments)
    .where(inArray(dgCircuitDocuments.entityType, [ENTITY_TYPE, 'pre_evaluation_dn_annotation', FORMAL_DN_ENTITY_TYPE]))
    .orderBy(desc(dgCircuitDocuments.depositedAt));
  const ctx = await loadContext(rows);
  const tasks = rows
    .map((row) => buildView(row, ctx))
    .filter((task): task is DnCircuitQueueItem => !!task);
  // Historical open M4 returns are discovered without writing or inventing
  // completion. Only an explicit Assistante DN command prepares their copy.
  const historical = await db.select({ dg: dgCircuitDocuments, request: requests, organisationName: organisations.name, applicantName: applicants.fullName })
    .from(dgCircuitDocuments).innerJoin(requests, eq(requests.id, dgCircuitDocuments.requestId))
    .innerJoin(phases, and(eq(phases.requestId, requests.id), eq(phases.phaseCode, 'M4'), eq(phases.status, 'open')))
    .leftJoin(organisations, eq(organisations.id, requests.organisationId))
    .leftJoin(applicants, eq(applicants.id, requests.applicantId))
    .where(and(eq(dgCircuitDocuments.entityType, 'formal_request_letter'), eq(dgCircuitDocuments.status, 'pending_review')));
  const verified = await loadVerifiedFormalGateReturns(db, historical.map(row => row.request.id));
  for (const { dg, request, organisationName, applicantName } of historical) {
    if (!verified.get(request.id) || dossierFlags(request.status).dossierClosed || rows.some(row => row.requestId === request.id && row.entityType === FORMAL_DN_ENTITY_TYPE)) continue;
    tasks.push({
      id: `${FORMAL_DN_ENTITY_TYPE}:${request.id}`, source: FORMAL_DN_ENTITY_TYPE,
      sourceLabel: 'Demande formelle — retour DG reçu', requestId: request.id, requestReference: request.reference,
      organisationName: organisationName ?? '-', applicantName: applicantName ?? '-', requestType: request.requestType,
      bucket: 'to_send', state: 'action_required', owner: OPERATIONAL_OWNERS.assistantDn, actionKey: 'send_to_director', blockReason: null,
      urgency: 'normal', stepSince: (dg.pendingReviewAt ?? dg.depositedAt).toISOString(), dueAt: null,
      phaseHref: `/demandes/${request.id}/phase-formelle`, circuitDocumentId: null, fileUrl: null, mimeType: null,
      createdAt: dg.pendingReviewAt ?? dg.depositedAt, sentToDirectorAt: null, returnedAt: null,
      availableActions: ['prepare'], directorWorkingDays: null, predatesProcess: false, ...dossierFlags(request.status),
    });
  }
  // Discovery belongs in the existing Assistante DN home. The M3 capability
  // remains the sole availability policy; facts are loaded in a bounded batch.
  const candidates = await db
    .select({ requestId: requests.id, requestType: requests.requestType })
    .from(dossierTeamProposals)
    .innerJoin(requests, eq(requests.id, dossierTeamProposals.requestId))
    .innerJoin(
      phases,
      and(eq(phases.requestId, requests.id), eq(phases.phaseCode, 'M3'), eq(phases.status, 'open'))
    )
    .leftJoin(
      dgCircuitDocuments,
      and(
        eq(dgCircuitDocuments.requestId, requests.id),
        eq(dgCircuitDocuments.entityType, 'pre_evaluation_proposal')
      )
    )
    .where(and(isNotNull(dossierTeamProposals.ciValidatedAt), isNull(dgCircuitDocuments.id)));
  const facts = await loadPreliminaryArtifactsForRequests(
    db,
    candidates.map((c) => c.requestId)
  );
  for (const candidate of candidates) {
    const f = facts.get(candidate.requestId);
    if (!f || !derivePreliminaryWorkflow(f).capabilities.sendProposalToDg) continue;
    const proposal = f.teamProposal!;
    const validatedAt = proposal.ciValidatedAt!;
    tasks.push({
      id: `pre_evaluation_proposal:${candidate.requestId}`,
      source: 'pre_evaluation_proposal',
      sourceLabel: 'Proposition validée - second circuit DG',
      requestId: candidate.requestId,
      requestReference: f.request.reference!,
      organisationName: f.request.organisationName ?? '-',
      applicantName: f.request.applicantName ?? '-',
      requestType: candidate.requestType,
      bucket: 'to_send',
      state: 'action_required',
      owner: OPERATIONAL_OWNERS.assistantDn,
      actionKey: 'send_proposal_to_dg',
      blockReason: null,
      urgency: 'normal',
      stepSince: validatedAt.toISOString(),
      dueAt: null,
      phaseHref: `/demandes/${candidate.requestId}/phase-preliminaire`,
      circuitDocumentId: null,
      fileUrl: proposal.proposalDocumentUrl,
      mimeType: null,
      createdAt: validatedAt,
      sentToDirectorAt: null,
      returnedAt: null,
      availableActions: [],
      directorWorkingDays: null,
      predatesProcess: false,
      ...dossierFlags(f.request.status),
    });
  }
  const items = filters.bucket ? tasks.filter((task) => task.bucket === filters.bucket) : tasks;
  return { items, counts: countBuckets(DN_CIRCUIT_BUCKETS, tasks) };
}

/** Assistante DN hands the DG-annotated dossier to the Directeur DN. The
 *  timing (signatureSentAt) is recorded; no automatic alert is attached yet. */
export async function sendToDirector(taskId: string, actorUserId: number): Promise<DnAnnotationTaskView> {
  const requestId = parseTaskId(taskId);
  const entityType = taskId.startsWith(`${FORMAL_DN_ENTITY_TYPE}:`) ? FORMAL_DN_ENTITY_TYPE : taskId.startsWith('pre_evaluation_dn_annotation:') ? 'pre_evaluation_dn_annotation' : ENTITY_TYPE;
  const updated = await db.transaction(async (tx) => {
    if (entityType === FORMAL_DN_ENTITY_TYPE) { await lockFormalPhase(tx, requestId); await assertVerifiedFormalGateReturn(tx, requestId); } else if(entityType==='pre_evaluation_dn_annotation'){await lockOpenPreliminary(tx,requestId);await assertFirstDgReturned(tx,requestId);}else await assertDossierOpen(tx, requestId);
    const [circuit] = await tx
      .select()
      .from(dgCircuitDocuments)
      .where(and(eq(dgCircuitDocuments.entityType, entityType), eq(dgCircuitDocuments.requestId, requestId)))
      .for('update');
    if (!circuit) throw new Error('DN_TASK_NOT_FOUND');
    if (circuit.status !== 'submitted') throw new Error('INVALID_CIRCUIT_TRANSITION');

    const [sent] = await tx
      .update(dgCircuitDocuments)
      .set({ status: 'in_signature_circuit', signatureSentAt: new Date() })
      .where(eq(dgCircuitDocuments.id, circuit.id))
      .returning();
    await logAudit(
      {
        userId: actorUserId,
        action: 'DN_ANNOTATION_SENT_TO_DIRECTOR',
        module: entityType === FORMAL_DN_ENTITY_TYPE ? 'M4' : entityType===ENTITY_TYPE?'M1':'M3',
        entityId: sent.id,
        details: { requestId },
      },
      tx
    );
    return sent;
  });
  return viewOf(updated);
}

/** Assistante DN uploads the Directeur DN annotated return. In ONE transaction:
 *  the file becomes the circuit's current version (the copied DG-annotated file
 *  stays as a trashed version), the circuit moves to pending_review and the
 *  request becomes pending_review - the only place that unlocks M3. */
export async function returnAnnotated(
  taskId: string,
  attachment: PreparedAttachment,
  actorUserId: number
): Promise<DnAnnotationTaskView> {
  const requestId = parseTaskId(taskId);
  const entityType = taskId.startsWith(`${FORMAL_DN_ENTITY_TYPE}:`) ? FORMAL_DN_ENTITY_TYPE : taskId.startsWith('pre_evaluation_dn_annotation:') ? 'pre_evaluation_dn_annotation' : ENTITY_TYPE;
  let target: RelocationTarget | undefined;

  const updated = await db.transaction(async (tx) => {
    if (entityType === FORMAL_DN_ENTITY_TYPE) { await lockFormalPhase(tx, requestId); await assertVerifiedFormalGateReturn(tx, requestId); } else if(entityType==='pre_evaluation_dn_annotation'){await lockOpenPreliminary(tx,requestId);await assertFirstDgReturned(tx,requestId);}else await assertDossierOpen(tx, requestId);
    const [circuit] = await tx
      .select()
      .from(dgCircuitDocuments)
      .where(and(eq(dgCircuitDocuments.entityType, entityType), eq(dgCircuitDocuments.requestId, requestId)))
      .for('update');
    if (!circuit) throw new Error('DN_TASK_NOT_FOUND');

    target = { ownerType: 'dg_circuit_document', ownerId: circuit.id };
    if ((await claimUploadAsset(tx, attachment, target)) === 'attached_here') {
      if (entityType === FORMAL_DN_ENTITY_TYPE && !await hasVerifiedFormalDnReturn(tx, requestId)) throw new Error('FORMAL_DN_RETURN_REQUIRED');
      return circuit;
    }
    if (circuit.status !== 'in_signature_circuit') throw new Error('INVALID_CIRCUIT_TRANSITION');

    await trashCurrentVersions(tx, 'dg_circuit_document', circuit.id);
    const [returnedVersion] = await tx.insert(documentVersions).values(versionValues(attachment, 'dg_circuit_document', circuit.id)).returning();
    await linkLockedAsset(tx, attachment.assetId, target);

    const now = new Date();
    const [returned] = await tx
      .update(dgCircuitDocuments)
      .set({ status: 'pending_review', signedAt: now, pendingReviewAt: now })
      .where(eq(dgCircuitDocuments.id, circuit.id))
      .returning();

    if (entityType === ENTITY_TYPE) {
    const [request] = await tx
      .update(requests)
      .set({ status: 'pending_review', updatedAt: now })
      .where(and(eq(requests.id, requestId), eq(requests.status, 'submitted')))
      .returning({ id: requests.id });
    if (!request) throw new Error('REQUEST_NOT_AWAITING_DN_ANNOTATION');
    }

    await logAudit(
      {
        userId: actorUserId,
        ...(entityType === FORMAL_DN_ENTITY_TYPE ? { action: 'FORMAL_DN_ANNOTATION_RETURNED' }
          : entityType === ENTITY_TYPE ? { action: 'DN_ANNOTATION_RETURNED' } : { action: 'PRE_EVALUATION_DN_RETURNED' }),
        module: entityType === FORMAL_DN_ENTITY_TYPE ? 'M4' : entityType===ENTITY_TYPE?'M1':'M3',
        entityId: returned.id,
        details: { requestId, ...(entityType === FORMAL_DN_ENTITY_TYPE ? { returnedVersionId: returnedVersion.id, returnedAssetId: attachment.assetId } : {}) },
      },
      tx
    );
    if (entityType === FORMAL_DN_ENTITY_TYPE && !await hasVerifiedFormalDnReturn(tx, requestId)) {
      throw new Error('FORMAL_DN_RETURN_REQUIRED');
    }
    return returned;
  });

  if (target) await relocateDossierAssetAfterCommit(attachment.assetId, target);
  return viewOf(updated);
}

export async function prepareFormalDn(taskId: string, actorUserId: number): Promise<DnAnnotationTaskView> {
  const requestId = parseTaskId(taskId);
  if (!taskId.startsWith(FORMAL_DN_ENTITY_TYPE + ':')) throw new Error('DN_TASK_INVALID');
  let copyPath: string | undefined;
  const circuit = await db.transaction(tx => ensureFormalDnCircuit(tx, requestId, actorUserId, createdPath => { copyPath = createdPath; }))
    .catch(async error => {
      if (copyPath) await cleanupGeneratedFileOnFailure(copyPath, 'formal-dn-circuit');
      throw error;
    });
  return viewOf(circuit);
}

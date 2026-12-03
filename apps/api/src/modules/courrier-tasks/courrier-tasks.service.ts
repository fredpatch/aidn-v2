import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  COURRIER_BUCKETS,
  OPERATIONAL_OWNERS,
  countBuckets,
  subtractWorkingDays,
  urgencyFromAge,
  workingDaysBetween,
  type PublicHolidays,
} from '@aidn/shared';
import { db } from '../../shared/db/index.js';
import {
  applicants,
  dgCircuitDocuments,
  documentVersions,
  inspectionM6Closures,
  organisations,
  phaseClosureCircuits,
  phases,
  requests,
  uploadAssets,
} from '../../shared/db/schema.js';
import { logAudit } from '../auth/auth.service.js';
import {
  claimUploadAsset,
  linkLockedAsset,
  trashCurrentVersions,
  versionValues,
  type PreparedAttachment,
} from '../uploads/upload-attachment.js';
import { relocateDossierAssetAfterCommit, type RelocationTarget } from '../files/relocate-asset.js';
import type {
  CourrierCircuitStep,
  CourrierQueueItem,
  CourrierQueueResponse,
  CourrierTaskSource,
  CourrierTaskView,
} from './courrier-tasks.types.js';
import { returnIntakeDgAnnotation } from '../dn-annotation/intake-dg-return.js';
import { returnPreliminaryDgCircuit } from '../preliminary-workflow/preliminary-circuits.js';
import { lockOpenPreliminary } from '../dossier-teams/team-validation.js';
import { assertOrientationFinal } from '../preliminary-workflow/preliminary-workflow.guards.js';
import { assertDossierOpen, dossierFlags } from '../requests/dossier-open.js';
import { getPublicHolidays } from '../system-parameters/system-parameters.service.js';
import { loadThresholds } from '../operational/thresholds.js';
import { calendarDaysSince } from '../operational/aging.js';
import { markPhaseClosureInCircuit, recordPhaseClosureReturn } from '../phase-closure/phase-closure.service.js';
import { findM6ClosureOfCircuit, recordManagedM6SignedReturn, sendM6ClosureToDg } from '../site-inspection/m6-closure/m6-closure.service.js';
import { lockFormalPhase } from '../formal-request/formal-phase-guard.js';
import { assertVerifiedFormalReturn } from '../formal-request/formal-letter-evidence.js';
import { assertFormalGateDocument, assertFormalGateCircuitSource, loadFormalGateCircuitSources, assertVerifiedFormalGateReturn } from '../formal-request/formal-gate-evidence.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';
import { storedFileExistsIn } from '../files/stored-file.js';
import { cleanupGeneratedFileOnFailure } from '../files/generated-file-cleanup.js';
import { loadFormalSourceDocuments, type FormalSourceDocument } from '../formal-request/formal-source-documents.js';
import { ensureFormalDnCircuit } from '../formal-request/formal-dn-circuit.js';

/** The reception-family circuits (Courriers cockpit; ROLE-ANALYTICS-1C history). */
/** The DG circuit sources (dg_circuit_documents.entity_type). */
type DgCourrierSource = Exclude<CourrierTaskSource, 'phase_closure'>;

export const MANAGED_ENTITY_TYPES: readonly DgCourrierSource[] = [
  'intake_request',
  'formal_request_letter',
  'pre_evaluation',
  'pre_evaluation_proposal',
];

/** WORKFLOW-FOUNDATION-1B - closure courriers are `phase_closure:<closure id>`. */
const CLOSURE_SOURCE = 'phase_closure';

function parseClosureTaskId(taskId: string): number | null {
  const [source, rawId] = taskId.split(':');
  if (source !== CLOSURE_SOURCE) return null;
  const closureId = Number(rawId);
  if (!Number.isSafeInteger(closureId) || closureId <= 0) throw new Error('COURRIER_TASK_INVALID');
  return closureId;
}

function parseTaskId(taskId: string): { source: DgCourrierSource; requestId: number } {
  const [source, rawRequestId] = taskId.split(':');
  const requestId = Number(rawRequestId);

  if (
    !MANAGED_ENTITY_TYPES.includes(source as DgCourrierSource) ||
    !Number.isInteger(requestId)
  ) {
    throw new Error('COURRIER_TASK_INVALID');
  }

  return { source: source as DgCourrierSource, requestId };
}

function moduleForEntityType(entityType: string): string {
  if (entityType === 'formal_request_letter') return 'M4';
  if (entityType === 'pre_evaluation' || entityType === 'pre_evaluation_proposal') return 'M3';
  return 'M1';
}

/** Phase whose open status gates the circuit actions (ensureTaskCanMutate);
 *  intake requests (M1) have none. */
function phaseCodeFor(entityType: string): 'M3' | 'M4' | null {
  if (entityType === 'formal_request_letter') return 'M4';
  if (entityType === 'pre_evaluation' || entityType === 'pre_evaluation_proposal') return 'M3';
  return null;
}

/** C2c - read once per list (or per mutation), never per row. */
interface TaskContext {
  formalSources: Map<number, FormalSourceDocument[]>;
  formalGates: Map<number, boolean>;
  now: Date;
  thresholds: { dgAlertWorkingDays: number; depositDays: number };
  holidays: PublicHolidays;
  /** `${requestId}:${phaseCode}` of every open phase among the listed requests. */
  openPhases: Set<string>;
  /** C2d - loaded in batch (no query per row): request with its organisation
   *  and applicant names, and the current document of each circuit. */
  requestsById: Map<number, RequestRow>;
  documentsByCircuitId: Map<number, { fileUrl: string; mimeType: string }>;
}

type ClosureRow = typeof phaseClosureCircuits.$inferSelect;

/** A closure courrier with its phase code and current document, read in the
 *  same query (the queue's query count does not depend on the data). */
interface ClosureEntry {
  row: ClosureRow;
  phaseCode: string;
  currentFileUrl: string | null;
  currentMimeType: string | null;
  /** INSPECTION-V2F - the circuit belongs to an FB-24 managed M6 closure
   *  attempt: its pinned official courrier version (the signed return pins it). */
  fb24?: { officialDocumentVersionId: number };
}

/** What buildTaskView reads of a circuit: a DG circuit row, or a closure
 *  courrier mapped onto the same steps (with its task id, phase and document). */
interface CircuitRow {
  id: number;
  entityType: string;
  requestId: number;
  status: string;
  depositedAt: Date;
  signatureSentAt: Date | null;
  signedAt: Date | null;
  pendingReviewAt: Date | null;
  closure?: { taskId: string; phaseCode: string; status: string; document: { fileUrl: string; mimeType: string | null }; fb24?: { officialDocumentVersionId: number } };
}

interface RequestRow {
  reference: string;
  requestType: string;
  status: string;
  organisationName: string | null;
  applicantName: string | null;
}

async function loadTaskContext(
  rows: Array<typeof dgCircuitDocuments.$inferSelect>,
  closures: ClosureRow[] = []
): Promise<TaskContext> {
  const requestIds = [...new Set([...rows, ...closures].map((row) => row.requestId))];
  const circuitIds = rows.map((row) => row.id);
  const none = Promise.resolve([]);
  const [limits, holidays, openRows, requestRows, documentRows] = await Promise.all([
    loadThresholds(['dgAlertWorkingDays', 'signatureDepositDays']),
    getPublicHolidays(),
    requestIds.length === 0
      ? none
      : db
          .select({ requestId: phases.requestId, phaseCode: phases.phaseCode })
          .from(phases)
          .where(
            and(
              inArray(phases.requestId, requestIds),
              inArray(phases.phaseCode, ['M3', 'M4']),
              eq(phases.status, 'open')
            )
          ),
    requestIds.length === 0
      ? none
      : db
          .select({
            id: requests.id,
            reference: requests.reference,
            requestType: requests.requestType,
            status: requests.status,
            organisationName: organisations.name,
            applicantName: applicants.fullName,
          })
          .from(requests)
          .leftJoin(organisations, eq(organisations.id, requests.organisationId))
          .leftJoin(applicants, eq(applicants.id, requests.applicantId))
          .where(inArray(requests.id, requestIds)),
    circuitIds.length === 0
      ? none
      : db
          .select({
            ownerId: documentVersions.ownerId,
            fileUrl: documentVersions.fileUrl,
            mimeType: documentVersions.mimeType,
          })
          .from(documentVersions)
          .where(
            and(
              eq(documentVersions.ownerType, 'dg_circuit_document'),
              inArray(documentVersions.ownerId, circuitIds),
              eq(documentVersions.isCurrent, true)
            )
          ),
  ]);
  return {
    formalSources: await loadFormalSourceDocuments(db, rows.filter(row => row.entityType === 'formal_request_letter').map(row => row.requestId)),
    formalGates: await loadFormalGateCircuitSources(db, rows.filter(row => row.entityType === 'formal_request_letter').map(row => row.requestId)),
    now: new Date(),
    thresholds: { dgAlertWorkingDays: limits.dgAlertWorkingDays, depositDays: limits.signatureDepositDays },
    holidays,
    openPhases: new Set(openRows.map((row) => `${row.requestId}:${row.phaseCode}`)),
    requestsById: new Map(requestRows.map((row) => [row.id, row])),
    documentsByCircuitId: new Map(
      documentRows.map((row) => [row.ownerId, { fileUrl: row.fileUrl, mimeType: row.mimeType }])
    ),
  };
}

/** WORKFLOW-FOUNDATION-1B - a closure courrier on the DG circuit steps:
 *  deposited -> with the DG -> returned (signed_returned: the phase closed). */
function closureCircuitRow({ row, phaseCode, currentFileUrl, currentMimeType, fb24 }: ClosureEntry): CircuitRow {
  const fileUrl = row.signedDocumentUrl ?? row.draftDocumentUrl;
  return {
    id: row.id,
    entityType: CLOSURE_SOURCE,
    requestId: row.requestId,
    status: row.status === 'signed_returned' ? 'pending_review' : row.status,
    depositedAt: row.submittedAt,
    signatureSentAt: row.signatureSentAt,
    signedAt: row.signedAt,
    pendingReviewAt: row.signedAt,
    closure: {
      taskId: `${CLOSURE_SOURCE}:${row.id}`,
      phaseCode,
      status: row.status,
      document: { fileUrl, mimeType: currentFileUrl === fileUrl ? currentMimeType : null },
      ...(fb24 ? { fb24 } : {}),
    },
  };
}

/** The closure courriers (or one): one query, phase code and current
 *  document (owner phase_closure_document) joined. */
async function loadClosureRows(closureId?: number): Promise<ClosureEntry[]> {
  // INSPECTION-V2F - an FB-24 circuit's document is the attempt's pinned
  // official courrier (business-owned), then its pinned DG-signed return (F2);
  // never a phase_closure_document version.
  const fb24Official = alias(documentVersions, 'fb24_official');
  const fb24Signed = alias(documentVersions, 'fb24_signed');
  const rows = await db
    .select({
      row: phaseClosureCircuits,
      phaseCode: phases.phaseCode,
      currentFileUrl: documentVersions.fileUrl,
      currentMimeType: documentVersions.mimeType,
      fb24AttemptId: inspectionM6Closures.id,
      fb24OfficialVersionId: inspectionM6Closures.officialDocumentVersionId,
      fb24FileUrl: fb24Official.fileUrl,
      fb24MimeType: fb24Official.mimeType,
      fb24SignedFileUrl: fb24Signed.fileUrl,
      fb24SignedMimeType: fb24Signed.mimeType,
    })
    .from(phaseClosureCircuits)
    .innerJoin(phases, eq(phases.id, phaseClosureCircuits.phaseId))
    .leftJoin(
      documentVersions,
      and(
        eq(documentVersions.ownerType, 'phase_closure_document'),
        eq(documentVersions.ownerId, phaseClosureCircuits.phaseId),
        eq(documentVersions.isCurrent, true)
      )
    )
    .leftJoin(inspectionM6Closures, eq(inspectionM6Closures.closureCircuitId, phaseClosureCircuits.id))
    .leftJoin(fb24Official, eq(fb24Official.id, inspectionM6Closures.officialDocumentVersionId))
    .leftJoin(fb24Signed, eq(fb24Signed.id, inspectionM6Closures.signedDocumentVersionId))
    .where(and(ne(phaseClosureCircuits.status, 'cancelled'), closureId === undefined ? undefined : eq(phaseClosureCircuits.id, closureId)))
    .orderBy(desc(phaseClosureCircuits.submittedAt));
  return rows.map(({ fb24AttemptId, fb24OfficialVersionId, fb24FileUrl, fb24MimeType, fb24SignedFileUrl, fb24SignedMimeType, ...entry }) => {
    if (fb24AttemptId === null || fb24OfficialVersionId === null) return entry;
    const signed = entry.row.signedDocumentUrl !== null && fb24SignedFileUrl === entry.row.signedDocumentUrl;
    return {
      ...entry,
      currentFileUrl: signed ? fb24SignedFileUrl : fb24FileUrl,
      currentMimeType: signed ? fb24SignedMimeType : fb24MimeType,
      fb24: { officialDocumentVersionId: fb24OfficialVersionId },
    };
  });
}

async function closureTaskView(closureId: number): Promise<CourrierTaskView> {
  const [found] = await loadClosureRows(closureId);
  if (!found) throw new Error('COURRIER_TASK_NOT_FOUND');
  const ctx = await loadTaskContext([], [found.row]);
  const task = buildTaskView(closureCircuitRow(found), ctx);
  if (!task) throw new Error('COURRIER_TASK_NOT_FOUND');
  return task;
}

function actionsForStatus(status: string): CourrierTaskView['availableActions'] {
  if (status === 'submitted') return ['print', 'confirm_signature_circuit'];
  if (status === 'in_signature_circuit') return ['upload_signed_return'];
  return [];
}

function circuitStepFor(status: string): CourrierCircuitStep {
  if (status === 'in_signature_circuit') return 'with_dg';
  if (status === 'pending_review') return 'returned';
  if (status === 'signed') return 'legacy_signed';
  return 'deposited';
}

function stepSinceOf(row: CircuitRow): Date {
  if (row.status === 'in_signature_circuit') return row.signatureSentAt ?? row.depositedAt;
  if (row.status === 'pending_review') return row.pendingReviewAt ?? row.signedAt ?? row.depositedAt;
  if (row.status === 'signed') return row.signedAt ?? row.pendingReviewAt ?? row.depositedAt;
  return row.depositedAt;
}

type Operational = Pick<CourrierQueueItem, 'bucket' | 'state' | 'owner' | 'actionKey' | 'blockReason' | 'urgency'>;

function buildTaskView(row: CircuitRow, ctx: TaskContext): CourrierQueueItem | null {
  const request = ctx.requestsById.get(row.requestId);
  if (!request) return null;
  const currentDocument = row.closure ? row.closure.document : ctx.documentsByCircuitId.get(row.id);
  // K7c - closed dossier: no print, no signature circuit, no return; the
  // document stays viewable (fileUrl).
  const flags = dossierFlags(request.status);
  // C2c - same guard as ensureTaskCanMutate: a pending courrier of an M3 / M4
  // phase that is not open offers no action (the API would refuse it).
  const statusActions = actionsForStatus(row.status);
  const pending = statusActions.length > 0;
  const phaseCode = phaseCodeFor(row.entityType);
  const phaseBlocked = !flags.dossierClosed && pending && phaseCode !== null && !ctx.openPhases.has(`${row.requestId}:${phaseCode}`);
  const formalGateBlocked = row.entityType === 'formal_request_letter' && pending && !ctx.formalGates.get(row.requestId);
  const inSignature = row.status === 'in_signature_circuit' && row.signatureSentAt !== null;
  const signatureWorkingDays = inSignature ? Math.floor(workingDaysBetween(row.signatureSentAt!, ctx.now, ctx.holidays)) : null;
  // Exactly the alert job's cutoff: sent before it = more than N working days.
  const signatureLate =
    inSignature && row.signatureSentAt! < subtractWorkingDays(ctx.now, ctx.thresholds.dgAlertWorkingDays, ctx.holidays);

  const inactive = (state: Operational['state'], owner: Operational['owner'], blockReason: Operational['blockReason']): Operational => ({
    bucket: 'inactive', state, owner, actionKey: 'none', blockReason, urgency: 'normal',
  });
  let op: Operational;
  if (pending && flags.dossierClosed) op = inactive('done', null, 'dossier_closed');
  else if (phaseBlocked || formalGateBlocked) op = inactive('blocked', OPERATIONAL_OWNERS.dn, 'phase_not_open');
  else if (row.status === 'submitted') {
    op = {
      bucket: 'to_print', state: 'action_required', owner: OPERATIONAL_OWNERS.reception, actionKey: 'print_for_dg', blockReason: null,
      urgency: urgencyFromAge(calendarDaysSince(row.depositedAt, ctx.now), ctx.thresholds.depositDays),
    };
  } else if (row.status === 'in_signature_circuit') {
    // Overdue is exactly the alert job's cutoff; the step before it is the warning.
    const byAge = urgencyFromAge(signatureWorkingDays, ctx.thresholds.dgAlertWorkingDays);
    op = {
      bucket: 'with_dg', state: 'waiting', owner: OPERATIONAL_OWNERS.assistantDg, actionKey: 'record_dg_annotation', blockReason: null,
      urgency: signatureLate ? 'overdue' : byAge === 'normal' ? 'normal' : 'warning',
    };
  } else if (row.status === 'pending_review') {
    op = {
      bucket: 'returned', state: 'done', owner: null, blockReason: null, urgency: 'normal',
      // B6 - since M1-1 an initial request goes to the Assistante DN (Circuit Directeur DN).
      actionKey: ['intake_request', 'formal_request_letter'].includes(row.entityType) ? 'handed_to_assistant_dn' : 'handed_to_dn',
    };
  } else op = inactive('done', null, null); // legacy `signed` or an unknown status: history

  return {
    id: row.closure?.taskId ?? `${row.entityType}:${row.requestId}`,
    requestId: row.requestId,
    requestReference: request.reference,
    organisationName: request.organisationName ?? '-',
    ...op,
    stepSince: stepSinceOf(row).toISOString(),
    dueAt: null,
    ...flags,
    source: row.entityType as CourrierTaskSource,
    requestType: request.requestType,
    applicantName: request.applicantName ?? '-',
    circuitDocumentId: row.id,
    phaseCode: row.closure?.phaseCode ?? null,
    circuitStatus: row.closure?.status ?? row.status,
    circuitStep: circuitStepFor(row.status),
    fileUrl: currentDocument?.fileUrl ?? null,
    mimeType: currentDocument?.mimeType ?? null,
    sourceDocuments: row.entityType === 'formal_request_letter' ? ctx.formalSources.get(row.requestId) ?? [] : [],
    depositedAt: row.depositedAt,
    signatureSentAt: row.signatureSentAt,
    signedAt: row.signedAt,
    pendingReviewAt: row.pendingReviewAt,
    availableActions: flags.dossierClosed || phaseBlocked || formalGateBlocked ? [] : statusActions,
    // INSPECTION-V2F-F2 - FB-24 tasks run through the dedicated handlers; the
    // signed return must pin this exact official courrier version.
    ...(row.closure?.fb24 ? { managedM6Closure: row.closure.fb24 } : {}),
    signatureWorkingDays,
    signatureLate,
  };
}

async function getCircuitForTask(taskId: string) {
  const { source, requestId } = parseTaskId(taskId);
  const [circuit] = await db
    .select()
    .from(dgCircuitDocuments)
    .where(
      and(eq(dgCircuitDocuments.entityType, source), eq(dgCircuitDocuments.requestId, requestId))
    );
  if (!circuit) throw new Error('COURRIER_TASK_NOT_FOUND');
  return circuit;
}

async function ensureTaskCanMutate(circuit: typeof dgCircuitDocuments.$inferSelect): Promise<void> {
  // K7 - closed dossier: read-only (requests/dossier-open.ts), every circuit type.
  await assertDossierOpen(db, circuit.requestId);
  const phaseCode = phaseCodeFor(circuit.entityType);
  if (!phaseCode) return;

  const [phase] = await db
    .select()
    .from(phases)
    .where(and(eq(phases.requestId, circuit.requestId), eq(phases.phaseCode, phaseCode)));
  if (!phase) throw new Error('PHASE_NOT_FOUND');
  if (phase.status !== 'open') throw new Error('PHASE_NOT_OPEN');
}

export async function listCourrierTasks(filters: {
  bucket?: string;
  source?: string;
}): Promise<CourrierQueueResponse> {
  const onlyClosures = filters.source === CLOSURE_SOURCE;
  const rows = onlyClosures
    ? []
    : filters.source && MANAGED_ENTITY_TYPES.includes(filters.source as DgCourrierSource)
      ? await db
          .select()
          .from(dgCircuitDocuments)
          .where(eq(dgCircuitDocuments.entityType, filters.source as DgCourrierSource))
          .orderBy(desc(dgCircuitDocuments.depositedAt))
      : await db.select().from(dgCircuitDocuments).orderBy(desc(dgCircuitDocuments.depositedAt));

  const managed = rows.filter((row) =>
    MANAGED_ENTITY_TYPES.includes(row.entityType as DgCourrierSource)
  );
  // WORKFLOW-FOUNDATION-1B - the closure courriers share the queue.
  const closures = !filters.source || onlyClosures ? await loadClosureRows() : [];
  const ctx = await loadTaskContext(
    managed,
    closures.map((closure) => closure.row)
  );
  const circuits: CircuitRow[] = [
    ...managed,
    ...closures.map(closureCircuitRow),
  ].sort((a, b) => b.depositedAt.getTime() - a.depositedAt.getTime());
  const tasks = circuits
    .map((row) => buildTaskView(row, ctx))
    .filter((task): task is CourrierQueueItem => !!task);

  const items = filters.bucket ? tasks.filter((task) => task.bucket === filters.bucket) : tasks;
  return {
    items,
    counts: countBuckets(COURRIER_BUCKETS, tasks),
    thresholds: ctx.thresholds,
  };
}

export async function confirmPrintedForSignature(
  taskId: string,
  actorUserId: number
): Promise<CourrierTaskView> {
  const closureId = parseClosureTaskId(taskId);
  if (closureId !== null) {
    // INSPECTION-V2F-F2 - a circuit owned by an FB-24 attempt (never by phase
    // number) goes to the managed handler; any other keeps the generic path.
    if (await findM6ClosureOfCircuit(closureId)) await sendM6ClosureToDg(closureId, { userId: actorUserId });
    else await markPhaseClosureInCircuit(closureId, actorUserId);
    return closureTaskView(closureId);
  }
  const circuit = await getCircuitForTask(taskId);
  if (circuit.entityType === 'formal_request_letter') {
    const updated = await db.transaction(async (tx) => {
      await lockFormalPhase(tx, circuit.requestId);
      const [locked] = await tx.select().from(dgCircuitDocuments)
        .where(and(eq(dgCircuitDocuments.id, circuit.id), eq(dgCircuitDocuments.requestId, circuit.requestId),
          eq(dgCircuitDocuments.entityType, 'formal_request_letter'))).for('update');
      if (!locked || locked.status !== 'submitted') throw new Error('INVALID_CIRCUIT_TRANSITION');
      await assertFormalGateCircuitSource(tx, circuit.requestId);
      const [saved] = await tx.update(dgCircuitDocuments)
        .set({ status: 'in_signature_circuit', signatureSentAt: new Date() })
        .where(eq(dgCircuitDocuments.id, locked.id)).returning();
      await logAudit({ userId: actorUserId, requestId: saved.requestId, action: 'COURRIER_SENT_TO_SIGNATURE',
        module: 'M4', entityId: saved.id, details: { requestId: saved.requestId, entityType: saved.entityType } }, tx);
      return saved;
    });
    const task = buildTaskView(updated, await loadTaskContext([updated]));
    if (!task) throw new Error('COURRIER_TASK_NOT_FOUND');
    return task;
  }
  if (['pre_evaluation', 'pre_evaluation_proposal'].includes(circuit.entityType)) {
    const updated = await db.transaction(async (tx) => {
      const phase = await lockOpenPreliminary(tx, circuit.requestId);
      await assertOrientationFinal(tx, phase.id);
      const [locked] = await tx.select().from(dgCircuitDocuments).where(eq(dgCircuitDocuments.id, circuit.id)).for('update');
      if (locked.status !== 'submitted') throw new Error('INVALID_CIRCUIT_TRANSITION');
      const [saved] = await tx.update(dgCircuitDocuments)
        .set({ status: 'in_signature_circuit', signatureSentAt: new Date() })
        .where(eq(dgCircuitDocuments.id, locked.id)).returning();
      await logAudit({ userId: actorUserId, requestId: circuit.requestId, action: 'COURRIER_SENT_TO_SIGNATURE',
        module: 'M3', entityId: saved.id, details: { requestId: saved.requestId, entityType: saved.entityType } }, tx);
      return saved;
    });
    const task = await buildTaskView(updated, await loadTaskContext([updated]));
    if (!task) throw new Error('COURRIER_TASK_NOT_FOUND');
    return task;
  }
  await ensureTaskCanMutate(circuit);
  if (circuit.status !== 'submitted') throw new Error('INVALID_CIRCUIT_TRANSITION');

  const [updated] = await db
    .update(dgCircuitDocuments)
    .set({ status: 'in_signature_circuit', signatureSentAt: new Date() })
    .where(eq(dgCircuitDocuments.id, circuit.id))
    .returning();

  await logAudit({
    userId: actorUserId,
    action: 'COURRIER_SENT_TO_SIGNATURE',
    module: moduleForEntityType(updated.entityType),
    entityId: updated.id,
    details: { requestId: updated.requestId, entityType: updated.entityType },
  });

  const task = await buildTaskView(updated, await loadTaskContext([updated]));
  if (!task) throw new Error('COURRIER_TASK_NOT_FOUND');
  return task;
}

/** INSPECTION-V2F-F2 - the DG-signed return of an FB-24 circuit, with its
 *  exact official version pin; null when the task is not an FB-24 circuit. */
export async function returnManagedM6Signed(taskId: string, actorUserId: number, body: unknown): Promise<CourrierTaskView | null> {
  const closureId = parseClosureTaskId(taskId);
  if (closureId === null || !(await findM6ClosureOfCircuit(closureId))) return null;
  await recordManagedM6SignedReturn(closureId, { userId: actorUserId }, body);
  return closureTaskView(closureId);
}

export async function returnSigned(
  taskId: string,
  attachment: PreparedAttachment,
  actorUserId: number
): Promise<CourrierTaskView> {
  const closureId = parseClosureTaskId(taskId);
  if (closureId !== null) {
    // The signed return closes the phase (phase-closure.service.ts).
    await recordPhaseClosureReturn(closureId, actorUserId, attachment);
    return closureTaskView(closureId);
  }
  const found = await getCircuitForTask(taskId);
  if (found.entityType !== 'formal_request_letter') await ensureTaskCanMutate(found);

  // SESSION1-M1-1 - the DG-annotated intake return has one implementation,
  // shared with requests.returnSignedFromDg: it creates the Directeur DN circuit
  // and no longer unlocks M3.
  if (found.entityType === 'intake_request') {
    const { circuit } = await returnIntakeDgAnnotation({
      requestId: found.requestId,
      attachment,
      actorUserId,
    });
    const intakeTask = await buildTaskView(circuit, await loadTaskContext([circuit]));
    if (!intakeTask) throw new Error('COURRIER_TASK_NOT_FOUND');
    return intakeTask;
  }

  const target: RelocationTarget = { ownerType: 'dg_circuit_document', ownerId: found.id };
  if(found.entityType==='pre_evaluation'||found.entityType==='pre_evaluation_proposal'){
    const updated=await returnPreliminaryDgCircuit(found.requestId,found.entityType,actorUserId,attachment);
    const task=await buildTaskView(updated,await loadTaskContext([updated]));if(!task)throw new Error('COURRIER_TASK_NOT_FOUND');return task;
  }
  let dnCopyPath: string | undefined;
  const onCopyCreated = (storagePath: string) => { dnCopyPath = storagePath; };
  const updated = await db.transaction(async (tx) => {
    // FORMAL-V2B1: request -> M4 phase -> circuit -> upload asset/version.
    await lockFormalPhase(tx, found.requestId);
    const [circuit] = await tx
      .select()
      .from(dgCircuitDocuments)
      .where(and(eq(dgCircuitDocuments.id, found.id), eq(dgCircuitDocuments.requestId, found.requestId),
        eq(dgCircuitDocuments.entityType, 'formal_request_letter')))
      .for('update');
    if (!circuit) throw new Error('COURRIER_TASK_NOT_FOUND');
    await assertFormalGateDocument(tx, circuit.requestId);
    if ((await claimUploadAsset(tx, attachment, target)) === 'attached_here') {
      // The original deposit is linked to the same circuit too: it is never a
      // successful returned-scan replay. Only the committed returned asset is.
      await assertVerifiedFormalGateReturn(tx, circuit.requestId);
      const [current] = await tx.select().from(documentVersions).where(and(
        eq(documentVersions.ownerType, 'dg_circuit_document'), eq(documentVersions.ownerId, circuit.id),
        eq(documentVersions.isCurrent, true),
      ));
      if (current?.fileUrl !== attachment.fileUrl) throw new Error('FORMAL_RETURN_EVIDENCE_REQUIRED');
      await ensureFormalDnCircuit(tx, circuit.requestId, actorUserId, onCopyCreated);
      return circuit;
    }
    if (circuit.status !== 'in_signature_circuit') throw new Error('INVALID_CIRCUIT_TRANSITION');
    await assertFormalGateCircuitSource(tx, circuit.requestId);

    const [asset] = await tx.select().from(uploadAssets).where(eq(uploadAssets.id, attachment.assetId));
    const previous = await tx.select({ version: documentVersions, storageKey: uploadAssets.storageKey })
      .from(documentVersions).leftJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl))
      .where(and(eq(documentVersions.ownerType, 'dg_circuit_document'), eq(documentVersions.ownerId, circuit.id)));
    if (!asset || asset.fileUrl !== attachment.fileUrl || asset.mimeType !== attachment.mimeType
      || !storedFileExistsIn(UPLOADS_ROOT, asset.storageKey)
      || !previous.some(({ version }) => version.isCurrent && !version.trashedAt)
      || previous.some(({ version, storageKey }) => version.fileUrl === asset.fileUrl || storageKey === asset.storageKey)) {
      throw new Error('FORMAL_RETURN_EVIDENCE_REQUIRED');
    }

    await trashCurrentVersions(tx, 'dg_circuit_document', circuit.id);
    const [returnedVersion] = await tx
      .insert(documentVersions)
      .values(versionValues(attachment, 'dg_circuit_document', circuit.id)).returning();
    await linkLockedAsset(tx, attachment.assetId, target);

    const now = new Date();
    const [signed] = await tx
      .update(dgCircuitDocuments)
      .set({ status: 'pending_review', signedAt: now, pendingReviewAt: now })
      .where(eq(dgCircuitDocuments.id, circuit.id))
      .returning();

    await logAudit(
      {
        userId: actorUserId,
        action: 'COURRIER_SIGNED_RETURNED',
        module: moduleForEntityType(signed.entityType),
        entityId: signed.id,
        requestId: signed.requestId,
        details: { requestId: signed.requestId, entityType: signed.entityType,
          returnedVersionId: returnedVersion.id, returnedAssetId: attachment.assetId },
      },
      tx
    );
    await assertVerifiedFormalReturn(tx, signed.requestId);
    await assertVerifiedFormalGateReturn(tx, signed.requestId);
    await ensureFormalDnCircuit(tx, signed.requestId, actorUserId, onCopyCreated);
    return signed;
  }).catch(async error => {
    if (dnCopyPath) await cleanupGeneratedFileOnFailure(dnCopyPath, 'formal-dn-circuit');
    throw error;
  });

  await relocateDossierAssetAfterCommit(attachment.assetId, target);

  const task = await buildTaskView(updated, await loadTaskContext([updated]));
  if (!task) throw new Error('COURRIER_TASK_NOT_FOUND');
  return task;
}

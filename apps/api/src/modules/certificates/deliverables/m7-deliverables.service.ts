/** INSPECTION-V2H-H2A - M7 « Approbation documentaire » commands and read
 *  models. Every command runs in one transaction: request (share), then M7
 *  phase (update), then the deliverable rows (update, type order), then the
 *  upload asset - the H1 certificate order with the deliverable rows in place
 *  of the certificate. The closure courrier, the invitation gate and the
 *  handover are H2B: H2A only reads whether a closure circuit exists.
 *  ANO-09 - the invitation needs the delivery readiness (no courrier); the
 *  closure courrier needs it plus the recorded handover. */
import fs from 'node:fs/promises';
import { fileAddress } from '@aidn/shared';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { db, type DbExecutor, type DbTx } from '../../../shared/db/index.js';
import {
  certificates,
  documentVersions,
  m7DocumentDeliverables,
  payments,
  phaseClosureCircuits,
  phases,
  requests,
  uploadAssets,
} from '../../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../../shared/uploads-root.js';
import { logAudit } from '../../auth/auth.service.js';
import { resolveStoragePath } from '../../files/file-delivery.js';
import { relocateDossierAssetAfterCommit, type RelocationTarget } from '../../files/relocate-asset.js';
import { assertDossierOpen, isDossierClosed } from '../../requests/dossier-open.js';
import { validPinnedPdf } from '../../site-inspection/m6-closure/m6-closure.trust.js';
import { findSignedM7ClosureDocument } from '../../files/file-context.js';
import { activeM7ClosureCircuit, hasTrustedM7Closure } from '../closure/m7-closure.trust.js';
import { validateFileContent } from '../../uploads/file-content-validation.js';
import {
  claimUploadAsset,
  linkLockedAsset,
  parseUploadAssetId,
  prepareUploadAttachment,
  trashCurrentVersionsForBusinessService,
  versionValues,
} from '../../uploads/upload-attachment.js';
import {
  ALWAYS_REQUIRED_DELIVERABLES,
  M7_APPLICABILITY_SUBJECTS,
  M7_DELIVERABLE_LABELS,
  M7_DELIVERABLE_TYPES,
  decideApplicability,
  decideFinalize,
  decideUpload,
  initialApplicability,
  isM7ApplicabilitySubject,
  isM7DeliverableType,
  m7ClosureReadiness,
  m7DeliveryReadiness,
  mutabilityBlocker,
  parseApplicabilityInput,
  type DeliverableFacts,
  type M7Applicability,
  type M7DeliverableType,
  type M7Readiness,
  type M7ReadinessBlocker,
  type M7ReadinessFacts,
} from './m7-deliverables.policy.js';

export const M7_DELIVERABLE_OWNER = 'm7_document_deliverable' as const;
const PDF_ONLY = { acceptedMimeTypes: ['application/pdf'] as const };

type DeliverableRow = typeof m7DocumentDeliverables.$inferSelect;
type Actor = { userId: number };

// ── Initialization ──────────────────────────────────────────────────────────

/** The eight rows of an M7 phase. Idempotent: the unique (phase, type) index
 *  absorbs a concurrent or repeated call. */
export async function initializeM7Deliverables(executor: DbExecutor, phase: { id: number; requestId: number }): Promise<void> {
  await executor
    .insert(m7DocumentDeliverables)
    .values(M7_DELIVERABLE_TYPES.map((deliverableType) => ({
      phaseId: phase.id,
      requestId: phase.requestId,
      deliverableType,
      applicability: initialApplicability(deliverableType),
    })))
    .onConflictDoNothing({ target: [m7DocumentDeliverables.phaseId, m7DocumentDeliverables.deliverableType] });
}

// ── Lock path ───────────────────────────────────────────────────────────────

interface LockedM7 {
  request: typeof requests.$inferSelect;
  phase: typeof phases.$inferSelect;
  rows: DeliverableRow[];
  closureCircuitActive: boolean;
}

/** request (share) -> M7 phase (update) -> deliverable rows (update). An open
 *  M7 of an open dossier gets its rows here when it predates H2A; a closed M7
 *  or a closed dossier is never initialized. */
async function lockM7Deliverables(tx: DbTx, requestId: number): Promise<LockedM7> {
  const [request] = await tx.select().from(requests).where(eq(requests.id, requestId)).for('share');
  if (!request) throw new Error('REQUEST_NOT_FOUND');
  const [phase] = await tx
    .select()
    .from(phases)
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M7')))
    .for('update');
  if (!phase) throw new Error('M7_PHASE_NOT_FOUND');
  if (phase.status === 'open' && !isDossierClosed(request.status)) await initializeM7Deliverables(tx, phase);
  const rows = await tx
    .select()
    .from(m7DocumentDeliverables)
    .where(eq(m7DocumentDeliverables.phaseId, phase.id))
    .orderBy(asc(m7DocumentDeliverables.deliverableType))
    .for('update');
  const [circuit] = await tx
    .select({ id: phaseClosureCircuits.id })
    .from(phaseClosureCircuits)
    .where(and(eq(phaseClosureCircuits.phaseId, phase.id), ne(phaseClosureCircuits.status, 'cancelled')));
  return { request, phase, rows, closureCircuitActive: !!circuit };
}

/** Same facts as lockM7Deliverables, unlocked and never writing (read models). */
async function readM7Deliverables(requestId: number): Promise<LockedM7> {
  const [request] = await db.select().from(requests).where(eq(requests.id, requestId));
  if (!request) throw new Error('REQUEST_NOT_FOUND');
  const [phase] = await db.select().from(phases).where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M7')));
  if (!phase) throw new Error('M7_PHASE_NOT_FOUND');
  const rows = await db
    .select()
    .from(m7DocumentDeliverables)
    .where(eq(m7DocumentDeliverables.phaseId, phase.id))
    .orderBy(asc(m7DocumentDeliverables.deliverableType));
  const [circuit] = await db
    .select({ id: phaseClosureCircuits.id })
    .from(phaseClosureCircuits)
    .where(and(eq(phaseClosureCircuits.phaseId, phase.id), ne(phaseClosureCircuits.status, 'cancelled')));
  return { request, phase, rows, closureCircuitActive: !!circuit };
}

function mutability(locked: Pick<LockedM7, 'request' | 'phase' | 'closureCircuitActive'>) {
  return {
    dossierOpen: !isDossierClosed(locked.request.status),
    phaseOpen: locked.phase.status === 'open',
    closureCircuitActive: locked.closureCircuitActive,
  };
}

/** H2B hook: every deliverable mutation passes here; H2B's closure courrier
 *  freezes them through closureCircuitActive. */
export function assertM7DeliverablesMutable(locked: Pick<LockedM7, 'request' | 'phase' | 'closureCircuitActive'>): void {
  const blocker = mutabilityBlocker(mutability(locked));
  if (blocker) throw new Error(blocker);
}

function rowOf(locked: LockedM7, type: M7DeliverableType): DeliverableRow {
  const row = locked.rows.find((candidate) => candidate.deliverableType === type);
  if (!row) throw new Error('M7_DELIVERABLES_NOT_AVAILABLE');
  return row;
}

function factsOf(row: DeliverableRow): DeliverableFacts {
  return {
    deliverableType: row.deliverableType,
    applicability: row.applicability,
    applicabilityReason: row.applicabilityReason,
    hasDocument: row.currentDocumentVersionId !== null,
    finalized: row.finalizedAt !== null,
  };
}

// ── Files ───────────────────────────────────────────────────────────────────

interface CurrentDocument {
  documentVersionId: number;
  fileUrl: string;
  document: typeof documentVersions.$inferSelect;
  asset: typeof uploadAssets.$inferSelect | null;
}

async function currentDocuments(executor: DbExecutor, rows: readonly DeliverableRow[]): Promise<Map<number, CurrentDocument>> {
  const ids = rows.map((row) => row.currentDocumentVersionId).filter((id): id is number => id !== null);
  const result = new Map<number, CurrentDocument>();
  if (!ids.length) return result;
  const found = await executor
    .select({ document: documentVersions, asset: uploadAssets })
    .from(documentVersions)
    .leftJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl))
    .where(inArray(documentVersions.id, ids));
  for (const { document, asset } of found) {
    result.set(document.id, { documentVersionId: document.id, fileUrl: document.fileUrl, document, asset });
  }
  return result;
}

/** Owner link, current version, PDF, physical file and content. */
async function isValidCurrentFile(row: DeliverableRow, current: CurrentDocument | undefined): Promise<boolean> {
  if (!current?.asset) return false;
  return (await validPinnedPdf(current.document, current.asset, M7_DELIVERABLE_OWNER, row.id)) !== null;
}

/** The upload is a real, non-empty PDF before anything is locked. */
async function assertValidPdfUpload(assetId: number): Promise<void> {
  const [asset] = await db.select().from(uploadAssets).where(eq(uploadAssets.id, assetId));
  const path = asset ? resolveStoragePath(UPLOADS_ROOT, asset.storageKey) : null;
  try {
    if (!asset || !path || asset.mimeType !== 'application/pdf') throw new Error('invalid');
    const stat = await fs.stat(path);
    if (!stat.isFile() || stat.size === 0 || stat.size !== asset.sizeBytes) throw new Error('invalid');
    await validateFileContent({ filePath: path, originalName: asset.originalName, declaredMime: asset.mimeType });
  } catch {
    throw new Error('M7_DELIVERABLE_FILE_INVALID');
  }
}

// ── Commands ────────────────────────────────────────────────────────────────

/** One business decision per subject (« intégré au MPM ? »); the Quality
 *  Manual pair always moves together. Refused once a letter of the subject
 *  is finalized. */
export async function setM7Applicability(requestId: number, subject: unknown, body: unknown, actor: Actor): Promise<void> {
  if (!isM7ApplicabilitySubject(subject)) throw new Error('M7_APPLICABILITY_SUBJECT_INVALID');
  const decision = parseApplicabilityInput(body);
  const types: readonly M7DeliverableType[] = M7_APPLICABILITY_SUBJECTS[subject];
  await db.transaction(async (tx) => {
    const locked = await lockM7Deliverables(tx, requestId);
    assertM7DeliverablesMutable(locked);
    const rows = types.map((type) => rowOf(locked, type));
    if (decideApplicability(rows.map(factsOf), decision) === 'replay') return;
    const applicability: M7Applicability = decision.integratedInMpm ? 'not_applicable' : 'required';
    const now = new Date();
    await tx
      .update(m7DocumentDeliverables)
      .set({
        applicability,
        applicabilityReason: decision.reason,
        applicabilityDecidedByUserId: actor.userId,
        applicabilityDecidedAt: now,
        updatedAt: now,
      })
      .where(and(inArray(m7DocumentDeliverables.id, rows.map((row) => row.id)), isNull(m7DocumentDeliverables.finalizedAt)));
    await logAudit({
      userId: actor.userId,
      action: 'M7_DELIVERABLE_APPLICABILITY_SET',
      module: 'M7',
      entityId: locked.phase.id,
      requestId,
      details: { subject, integratedInMpm: decision.integratedInMpm, applicability, deliverableTypes: [...types] },
    }, tx);
  });
}

/** Upload, or replace before finalization. The same asset again is a replay. */
export async function uploadM7Deliverable(requestId: number, type: unknown, rawUploadAssetId: unknown, actor: Actor): Promise<void> {
  if (!isM7DeliverableType(type)) throw new Error('M7_DELIVERABLE_TYPE_INVALID');
  // K7 - a closed dossier answers DOSSIER_CLOSED before the asset is examined
  // (re-decided under the locks below).
  await assertDossierOpen(db, requestId);
  const attachment = await prepareUploadAttachment(parseUploadAssetId(rawUploadAssetId), { kind: 'staff', userId: actor.userId }, PDF_ONLY);
  await assertValidPdfUpload(attachment.assetId);
  const target = await db.transaction(async (tx): Promise<RelocationTarget | null> => {
    const locked = await lockM7Deliverables(tx, requestId);
    assertM7DeliverablesMutable(locked);
    const row = rowOf(locked, type);
    decideUpload(factsOf(row));
    const target: RelocationTarget = { ownerType: M7_DELIVERABLE_OWNER, ownerId: row.id };
    if ((await claimUploadAsset(tx, attachment, target, PDF_ONLY)) === 'attached_here') {
      const current = (await currentDocuments(tx, [row])).get(row.currentDocumentVersionId ?? -1);
      if (current?.fileUrl === attachment.fileUrl) return null;
      throw new Error('M7_DELIVERABLE_DOCUMENT_CONFLICT');
    }
    await trashCurrentVersionsForBusinessService(tx, M7_DELIVERABLE_OWNER, row.id);
    const [document] = await tx.insert(documentVersions).values(versionValues(attachment, M7_DELIVERABLE_OWNER, row.id)).returning();
    await linkLockedAsset(tx, attachment.assetId, target);
    await tx
      .update(m7DocumentDeliverables)
      .set({ currentDocumentVersionId: document.id, updatedAt: new Date() })
      .where(and(eq(m7DocumentDeliverables.id, row.id), isNull(m7DocumentDeliverables.finalizedAt)));
    await logAudit({
      userId: actor.userId,
      action: 'M7_DELIVERABLE_UPLOADED',
      module: 'M7',
      entityId: row.id,
      requestId,
      details: { deliverableType: type, documentVersionId: document.id, replacedDocumentVersionId: row.currentDocumentVersionId },
    }, tx);
    return target;
  });
  if (target) await relocateDossierAssetAfterCommit(attachment.assetId, target);
}

/** Validated by the DN and returned to the applicant, in one step; frozen
 *  afterwards. Finalizing a finalized letter is a replay. */
export async function finalizeM7Deliverable(requestId: number, type: unknown, actor: Actor): Promise<void> {
  if (!isM7DeliverableType(type)) throw new Error('M7_DELIVERABLE_TYPE_INVALID');
  await db.transaction(async (tx) => {
    const locked = await lockM7Deliverables(tx, requestId);
    // K7 first (as H1): a closed dossier answers DOSSIER_CLOSED even to a replay.
    assertM7DeliverablesMutable(locked);
    const row = rowOf(locked, type);
    const current = (await currentDocuments(tx, [row])).get(row.currentDocumentVersionId ?? -1);
    if (decideFinalize(factsOf(row), await isValidCurrentFile(row, current)) === 'replay') return;
    const now = new Date();
    const [finalized] = await tx
      .update(m7DocumentDeliverables)
      .set({ finalizedByUserId: actor.userId, finalizedAt: now, updatedAt: now })
      .where(and(eq(m7DocumentDeliverables.id, row.id), isNull(m7DocumentDeliverables.finalizedAt)))
      .returning({ id: m7DocumentDeliverables.id });
    if (!finalized) throw new Error('M7_DELIVERABLE_FINALIZED');
    await logAudit({
      userId: actor.userId,
      action: 'M7_DELIVERABLE_FINALIZED',
      module: 'M7',
      entityId: row.id,
      requestId,
      details: { deliverableType: type, documentVersionId: row.currentDocumentVersionId },
    }, tx);
  });
}

// ── Read models ─────────────────────────────────────────────────────────────

export interface M7DeliverableView {
  type: M7DeliverableType;
  label: string;
  alwaysRequired: boolean;
  applicability: M7Applicability | null;
  applicabilityReason: string | null;
  hasDocument: boolean;
  fileUrl: string | null;
  finalizedAt: Date | null;
  canSetApplicability: boolean;
  canUpload: boolean;
  canFinalize: boolean;
}

export interface M7DeliverablesView {
  /** False when M7 is closed or the dossier closed before H2A: no rows exist. */
  available: boolean;
  deliverables: M7DeliverableView[];
  /** Readiness of the closure courrier (delivery readiness + handover). */
  readiness: { ready: boolean; blockers: M7ReadinessBlocker[] };
  /** ANO-09 - pre-closure delivery readiness: the invitation gate. */
  deliveryReadiness: { ready: boolean; blockers: M7ReadinessBlocker[] };
  closure: M7ClosureView;
}

/** INSPECTION-V2H-H2B - the M7 closure courrier as the screens show it. */
export interface M7ClosureView {
  state: 'not_ready' | 'ready' | 'submitted' | 'in_signature' | 'signed_returned' | 'anomaly';
  submittedAt: Date | null;
  signatureSentAt: Date | null;
  signedReturnedAt: Date | null;
  /** ANO-09 - the certificate is archived and the delivery readiness holds
   *  (documentary approval finalized and intact); no closure courrier. */
  canInvite: boolean;
  /** What an invited / collected certificate was invited on (computed, never
   *  stored):
   *  - 'documentary_approval': ANO-09 order, every required letter was
   *    finalized at the invitation (the closure courrier comes after the
   *    handover);
   *  - 'trusted_closure' / 'closure_anomaly': LEGACY ONLY (H2B order), the
   *    signed closure courrier was recorded before the invitation, and is
   *    intact / no longer intact. No new invitation is recorded this way;
   *  - 'pre_h2': invited before the documentary approval existed. */
  invitationBasis: 'documentary_approval' | 'trusted_closure' | 'closure_anomaly' | 'pre_h2' | null;
}

/** DN / SU view. Initializes an open pre-H2A M7 on first access. */
export async function getM7DeliverablesView(requestId: number): Promise<M7DeliverablesView> {
  // Plain read; the lock path runs only to create the rows of an open M7
  // opened before H2A (then never again for that phase).
  let locked = await readM7Deliverables(requestId);
  if (locked.rows.length === 0 && locked.phase.status === 'open' && !isDossierClosed(locked.request.status)) {
    locked = await db.transaction((tx) => lockM7Deliverables(tx, requestId));
  }
  const mutable = mutabilityBlocker(mutability(locked)) === null;
  const facts = await loadM7ReadinessFacts(db, requestId);
  const readiness = m7ClosureReadiness(facts);
  const deliveryReadiness = m7DeliveryReadiness(facts);
  const documents = await currentDocuments(db, locked.rows);
  const subjectFinalized = (type: M7DeliverableType) => {
    const subject = Object.values(M7_APPLICABILITY_SUBJECTS).find((types) => (types as readonly string[]).includes(type));
    return !!subject && locked.rows.some((row) => (subject as readonly string[]).includes(row.deliverableType) && row.finalizedAt);
  };
  const deliverables = locked.rows.map((row): M7DeliverableView => {
    const alwaysRequired = ALWAYS_REQUIRED_DELIVERABLES.includes(row.deliverableType);
    const finalized = row.finalizedAt !== null;
    const canUpload = mutable && !finalized && row.applicability === 'required';
    return {
      type: row.deliverableType,
      label: M7_DELIVERABLE_LABELS[row.deliverableType],
      alwaysRequired,
      applicability: row.applicability,
      applicabilityReason: row.applicabilityReason,
      hasDocument: row.currentDocumentVersionId !== null,
      fileUrl: documents.get(row.currentDocumentVersionId ?? -1)?.fileUrl ?? null,
      finalizedAt: row.finalizedAt,
      canSetApplicability: mutable && !alwaysRequired && !subjectFinalized(row.deliverableType),
      canUpload,
      canFinalize: canUpload && row.currentDocumentVersionId !== null,
    };
  });
  return {
    available: locked.rows.length > 0,
    deliverables,
    readiness,
    deliveryReadiness,
    closure: await getM7ClosureView(locked, readiness.ready, deliveryReadiness.ready),
  };
}

async function getM7ClosureView(locked: LockedM7, ready: boolean, deliveryReady: boolean): Promise<M7ClosureView> {
  const circuit = await activeM7ClosureCircuit(db, locked.phase.id);
  const trusted = circuit?.status === 'signed_returned' && (await hasTrustedM7Closure(db, locked.phase.id));
  const [certificate] = await db
    .select({ status: certificates.status, notifiedAt: certificates.notifiedAt })
    .from(certificates)
    .where(eq(certificates.requestId, locked.request.id));
  const state: M7ClosureView['state'] = !circuit ? (ready ? 'ready' : 'not_ready')
    : circuit.status === 'submitted' ? 'submitted'
    : circuit.status === 'in_signature_circuit' ? 'in_signature'
    : trusted ? 'signed_returned' : 'anomaly';
  const invited = certificate?.status === 'notified' || certificate?.status === 'collected';
  return {
    state,
    submittedAt: circuit?.submittedAt ?? null,
    signatureSentAt: circuit?.signatureSentAt ?? null,
    signedReturnedAt: circuit?.signedAt ?? null,
    canInvite: deliveryReady && certificate?.status === 'archived' && locked.phase.status === 'open' && !isDossierClosed(locked.request.status),
    invitationBasis: !invited ? null : invitationBasis(locked.rows, circuit, trusted, certificate.notifiedAt),
  };
}

/** See M7ClosureView.invitationBasis. A signed courrier recorded at or before
 *  the invitation is the legacy H2B order; 'closure_anomaly' when its
 *  evidence is no longer intact (reported, never repaired). */
function invitationBasis(
  rows: readonly DeliverableRow[],
  circuit: Awaited<ReturnType<typeof activeM7ClosureCircuit>>,
  trusted: boolean,
  notifiedAt: Date | null
): NonNullable<M7ClosureView['invitationBasis']> {
  const signedBeforeInvitation = circuit?.status === 'signed_returned' && !!circuit.signedAt
    && (!notifiedAt || circuit.signedAt.getTime() <= notifiedAt.getTime());
  if (signedBeforeInvitation) return trusted ? 'trusted_closure' : 'closure_anomaly';
  const byType = new Map(rows.map((row) => [row.deliverableType, row]));
  const finalizedAtInvitation = rows.length > 0 && M7_DELIVERABLE_TYPES.every((type) => {
    const row = byType.get(type);
    const applicability = row ? row.applicability : initialApplicability(type);
    if (applicability === 'not_applicable') return true;
    return applicability === 'required' && !!row?.finalizedAt && (!notifiedAt || row.finalizedAt.getTime() <= notifiedAt.getTime());
  });
  return finalizedAtInvitation ? 'documentary_approval' : 'pre_h2';
}

export interface ApplicantClosureDocument {
  label: string;
  returnedAt: Date;
  fileUrl: string;
}

/** The DG-signed M7 closure courrier of the applicant's own dossier, once
 *  recorded; never the draft, no circuit or document ids. */
export async function loadApplicantClosureDocument(requestId: number): Promise<ApplicantClosureDocument | null> {
  const [phase] = await db.select({ id: phases.id }).from(phases).where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M7')));
  if (!phase) return null;
  const signed = await findSignedM7ClosureDocument(db, phase.id);
  const circuit = await activeM7ClosureCircuit(db, phase.id);
  if (!signed || !circuit?.signedAt) return null;
  return { label: 'Courrier de clôture de la phase de délivrance', returnedAt: circuit.signedAt, fileUrl: signed.fileUrl };
}

export interface ApplicantApprovalDocument {
  type: M7DeliverableType;
  label: string;
  finalizedAt: Date;
  fileUrl: string;
}

/** The applicant's own returned letters: finalized only, safe fields only. */
export async function loadApplicantApprovalDocuments(requestId: number): Promise<ApplicantApprovalDocument[]> {
  const rows = await db
    .select({ type: m7DocumentDeliverables.deliverableType, finalizedAt: m7DocumentDeliverables.finalizedAt, fileUrl: documentVersions.fileUrl })
    .from(m7DocumentDeliverables)
    .innerJoin(documentVersions, eq(documentVersions.id, m7DocumentDeliverables.currentDocumentVersionId))
    .where(and(eq(m7DocumentDeliverables.requestId, requestId), eq(m7DocumentDeliverables.applicability, 'required')));
  const order = (type: M7DeliverableType) => M7_DELIVERABLE_TYPES.indexOf(type);
  return rows
    .filter((row): row is typeof row & { finalizedAt: Date } => row.finalizedAt !== null)
    .sort((a, b) => order(a.type) - order(b.type))
    .map((row) => ({ type: row.type, label: M7_DELIVERABLE_LABELS[row.type], finalizedAt: row.finalizedAt, fileUrl: row.fileUrl }));
}

/** Read-only: may the M7 closure courrier start (H2B)? Delivery readiness
 *  plus the recorded handover (ANO-09). */
export async function getM7ClosureReadiness(executor: DbExecutor, requestId: number): Promise<M7Readiness> {
  return m7ClosureReadiness(await loadM7ReadinessFacts(executor, requestId));
}

/** ANO-09 - read-only: may the applicant be invited to collect? No closure
 *  courrier involved. Read under the caller's locks inside a command. */
export async function getM7DeliveryReadiness(executor: DbExecutor, requestId: number): Promise<M7Readiness> {
  return m7DeliveryReadiness(await loadM7ReadinessFacts(executor, requestId));
}

/** The readiness facts, rechecking every finalized letter and the signed
 *  certificate scan on disk. */
async function loadM7ReadinessFacts(executor: DbExecutor, requestId: number): Promise<M7ReadinessFacts> {
  const [request] = await executor.select({ status: requests.status }).from(requests).where(eq(requests.id, requestId));
  const [phase] = await executor.select().from(phases).where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M7')));
  const [payment] = phase ? await executor.select({ status: payments.status }).from(payments).where(eq(payments.phaseId, phase.id)) : [];
  const [certificate] = await executor.select().from(certificates).where(eq(certificates.requestId, requestId));
  const rows = phase ? await executor.select().from(m7DocumentDeliverables).where(eq(m7DocumentDeliverables.phaseId, phase.id)) : [];
  const documents = await currentDocuments(executor, rows);
  const deliverables = await Promise.all(rows.map(async (row) => ({
    ...factsOf(row),
    currentFileValid: row.finalizedAt ? await isValidCurrentFile(row, documents.get(row.currentDocumentVersionId ?? -1)) : false,
  })));
  return {
    dossierOpen: !!request && !isDossierClosed(request.status),
    phaseOpen: phase?.status === 'open',
    paymentValidated: payment?.status === 'validated',
    certificateStatus: certificate?.status ?? null,
    certificateCollectedAt: certificate?.collectedAt ?? null,
    certificateScanValid: certificate ? await isValidCertificateScan(executor, certificate) : false,
    deliverables,
  };
}

/** The signed scan is the certificate's current document and a valid PDF. */
async function isValidCertificateScan(executor: DbExecutor, certificate: typeof certificates.$inferSelect): Promise<boolean> {
  if (!certificate.signedFileUrl) return false;
  const [found] = await executor
    .select({ document: documentVersions, asset: uploadAssets })
    .from(documentVersions)
    .innerJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl))
    .where(and(
      eq(documentVersions.ownerType, 'certificate_document'),
      eq(documentVersions.ownerId, certificate.id),
      eq(documentVersions.isCurrent, true),
      eq(documentVersions.fileUrl, certificate.signedFileUrl),
    ));
  if (!found) return false;
  const { document, asset } = found;
  // The scan may be a PDF or an image (markSigned accepts every document
  // type): same owner / address / currentness rules as pinned PDFs, then the
  // live file is checked against its own declared type.
  if (document.ownerType !== 'certificate_document' || document.ownerId !== certificate.id
    || asset.linkedOwnerType !== 'certificate_document' || asset.linkedOwnerId !== certificate.id
    || asset.fileUrl !== fileAddress(asset.id) || document.trashedAt || asset.orphanedAt) return false;
  const path = resolveStoragePath(UPLOADS_ROOT, asset.storageKey);
  if (!path) return false;
  try {
    const stat = await fs.stat(path);
    if (!stat.isFile() || stat.size === 0 || stat.size !== asset.sizeBytes) return false;
    await validateFileContent({ filePath: path, originalName: asset.originalName, declaredMime: asset.mimeType });
    return true;
  } catch {
    return false;
  }
}

import fs from 'node:fs/promises';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { db, type DbTx } from '../../../shared/db/index.js';
import {
  auditLogs, documentVersions, inspectionM6Closures, inspectionResultPackages, phaseClosureCircuits, phases, requests, uploadAssets, userRoles, users,
} from '../../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../../shared/uploads-root.js';
import { resolveStoragePath } from '../../files/file-delivery.js';
import { validateFileContent } from '../../uploads/file-content-validation.js';
import { logAudit } from '../../auth/auth.service.js';
import { lockAssignedDossierTeamMember } from '../../dossier-teams/dossier-team-membership.js';
import { relocateDossierAssetAfterCommit } from '../../files/relocate-asset.js';
import { isDossierClosed } from '../../requests/dossier-open.js';
import { claimUploadAsset, linkLockedAsset, prepareUploadAttachment, versionValues } from '../../uploads/upload-attachment.js';
import { lockM6ClosureWorkflowReadiness, lockManagedM6Phase } from '../pac/m6-closure.guard.js';
import { assertInternalInspection } from '../external-tracking.js';
import type { PacReadinessView } from '../pac/pac.readiness.policy.js';
import type { ResultEvidenceCommandResult } from '../result-evidence/result-evidence.types.js';
import { loadAuthoritativeResultEvidence, m6ClosureFactsOf, type M6ClosureRecords } from './m6-closure.facts.js';
import { loadPinnedCourriers, M6_SIGNED_OWNER } from './m6-closure.trust.js';
import {
  decideLegacyCircuitRecovery,
  decideM6ClosureCancel,
  decideM6ClosureDeposit,
  decideM6ClosureSendToDg,
  decideM6ClosureSignedReturn,
  parseM6ClosureDepositInput,
  parseM6SignedReturnInput,
  type DgCircuitFacts,
  parseM6ClosureReasonInput,
} from './m6-closure.policy.js';

/** INSPECTION-V2F-F1 - FB-24 commands. Lock order (all commands):
 *  request (share) -> M6 phase (update) [-> result package -> FNCs -> PAC
 *  submissions, deposit only, via lockM6ClosureWorkflowReadiness] -> final
 *  team (share) -> FB-24 attempts -> closure circuits -> asset. The E1/E2 PAC
 *  flows and the generic closure guard take request -> phase first as well. */

type Actor = { userId: number };
const PDF_ONLY = { acceptedMimeTypes: ['application/pdf'] as const };
const OFFICIAL = 'inspection_m6_closure_courrier' as const;

interface LockedClosureState {
  requestId: number;
  dossierOpen: boolean;
  phaseOpen: boolean;
  hasM7: boolean;
  member: boolean;
  records: M6ClosureRecords;
}

/** After the phase lock: team, then every attempt and circuit of the phase. */
async function lockClosureRows(tx: DbTx, phase: typeof phases.$inferSelect, actor: Actor): Promise<LockedClosureState> {
  const [request] = await tx.select({ status: requests.status }).from(requests).where(eq(requests.id, phase.requestId));
  const member = await lockAssignedDossierTeamMember(tx, phase.requestId, actor.userId);
  const [m7] = await tx.select({ id: phases.id }).from(phases).where(and(eq(phases.requestId, phase.requestId), eq(phases.phaseCode, 'M7')));
  const attempts = await tx.select().from(inspectionM6Closures).where(eq(inspectionM6Closures.phaseId, phase.id)).orderBy(asc(inspectionM6Closures.id)).for('update');
  const circuits = await tx.select().from(phaseClosureCircuits).where(eq(phaseClosureCircuits.phaseId, phase.id)).orderBy(asc(phaseClosureCircuits.id)).for('update');
  return {
    requestId: phase.requestId,
    dossierOpen: !!request && !isDossierClosed(request.status),
    phaseOpen: phase.status === 'open',
    hasM7: !!m7,
    member,
    records: { attempts, circuits, officialDocuments: new Map(), signedDocuments: new Map() },
  };
}

function factsOf(state: LockedClosureState, managed: boolean, readiness: PacReadinessView | null) {
  // F1 mutations decide on the attempt rows (a completed attempt refuses
  // them); trusted completion is not evaluated here.
  return m6ClosureFactsOf(state.records, {
    managed, dossierOpen: state.dossierOpen, phaseOpen: state.phaseOpen, hasM7: state.hasM7, member: state.member, readiness,
  });
}

/** Final dossier team deposits the official courrier finalized outside AIDN.
 *  Deposit is not publication: the applicant never sees this document. */
export async function depositM6ClosureCourrier(requestId: number, actor: Actor, rawInput: unknown): Promise<ResultEvidenceCommandResult> {
  const input = parseM6ClosureDepositInput(rawInput);
  const [located] = await db.select({ id: phases.id }).from(phases).where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M6')));
  if (!located) throw new Error('INSPECTION_M6_CLOSURE_NOT_FOUND');
  const attachment = await prepareUploadAttachment(input.uploadAssetId, { kind: 'staff', userId: actor.userId }, PDF_ONLY);

  const command = await db.transaction(async tx => {
    const { phase, managed, readiness } = await lockM6ClosureWorkflowReadiness(tx, located.id);
    const state = await lockClosureRows(tx, phase, actor);
    const facts = factsOf(state, managed, readiness);

    // Exact network retry of the same asset on the active attempt: no change.
    const active = state.records.attempts.find(row => row.cancelledAt === null);
    if (active && facts.managed && facts.member) {
      const [official] = await tx.select({ fileUrl: documentVersions.fileUrl }).from(documentVersions).where(eq(documentVersions.id, active.officialDocumentVersionId));
      if (official?.fileUrl === attachment.fileUrl) return { closureId: active.id, changed: false };
    }
    const denial = decideM6ClosureDeposit(facts);
    if (denial) throw new Error(denial);

    const [resultPackage] = await tx.select({ id: inspectionResultPackages.id }).from(inspectionResultPackages).where(eq(inspectionResultPackages.phaseId, phase.id));
    if (!resultPackage) throw new Error('INSPECTION_M6_CLOSURE_NOT_READY');
    const sequence = await tx.execute<{ id: number }>(sql`select nextval(pg_get_serial_sequence('inspection_m6_closures','id'))::int as id`);
    const closureId = sequence.rows[0].id;
    const target = { ownerType: OFFICIAL, ownerId: closureId };
    if ((await claimUploadAsset(tx, attachment, target, PDF_ONLY)) !== 'unlinked') throw new Error('INSPECTION_M6_CLOSURE_DOCUMENT_CONFLICT');
    const [document] = await tx.insert(documentVersions).values(versionValues(attachment, OFFICIAL, closureId)).returning();
    await linkLockedAsset(tx, attachment.assetId, target);
    const [circuit] = await tx.insert(phaseClosureCircuits)
      .values({ phaseId: phase.id, requestId: phase.requestId, draftDocumentUrl: attachment.fileUrl, createdBy: actor.userId })
      .returning();
    const [closure] = await tx.insert(inspectionM6Closures).values({
      id: closureId,
      phaseId: phase.id,
      requestId: phase.requestId,
      resultPackageId: resultPackage.id,
      closureCircuitId: circuit.id,
      officialDocumentVersionId: document.id,
      startedByUserId: actor.userId,
    }).returning();
    await logAudit({
      userId: actor.userId,
      requestId: phase.requestId,
      action: 'INSPECTION_M6_CLOSURE_COURRIER_DEPOSITED',
      module: 'M6',
      entityId: closure.id,
      details: {
        requestId: phase.requestId, phaseId: phase.id, closureId: closure.id, closureCircuitId: circuit.id,
        officialDocumentVersionId: document.id, depositedAt: closure.startedAt,
      },
    }, tx);
    return { closureId: closure.id, changed: true };
  });

  if (command.changed) await relocateDossierAssetAfterCommit(attachment.assetId, { ownerType: OFFICIAL, ownerId: command.closureId });
  return { resultEvidence: await loadAuthoritativeResultEvidence(db, located.id, actor) };
}

/** Explicit, reasoned cancellation of the active unsigned attempt. The
 *  official courrier and the circuit are kept as history. */
export async function cancelM6ClosureAttempt(closureId: number, actor: Actor, rawInput: unknown): Promise<ResultEvidenceCommandResult> {
  const { reason } = parseM6ClosureReasonInput(rawInput);
  const [located] = await db.select({ phaseId: inspectionM6Closures.phaseId }).from(inspectionM6Closures).where(eq(inspectionM6Closures.id, closureId));
  if (!located) throw new Error('INSPECTION_M6_CLOSURE_NOT_FOUND');

  await db.transaction(async tx => {
    await assertInternalInspection(tx, located.phaseId);
    const { phase, managed } = await lockManagedM6Phase(tx, located.phaseId);
    const state = await lockClosureRows(tx, phase, actor);
    const facts = factsOf(state, managed, null);
    const row = state.records.attempts.find(attempt => attempt.id === closureId) ?? null;
    const circuit = row ? state.records.circuits.find(item => item.id === row.closureCircuitId) : undefined;
    const outcome = decideM6ClosureCancel(facts, row ? {
      cancelledAt: row.cancelledAt, cancelReason: row.cancelReason, completed: row.completedAt !== null, circuitStatus: circuit?.status ?? 'missing',
    } : null, reason);
    if (outcome.kind === 'deny') throw new Error(outcome.code);
    if (outcome.kind === 'replay' || !row || !circuit) return;

    const now = new Date();
    await tx.update(inspectionM6Closures).set({ cancelledAt: now, cancelledByUserId: actor.userId, cancelReason: reason })
      .where(eq(inspectionM6Closures.id, row.id));
    await tx.update(phaseClosureCircuits).set({ status: 'cancelled', updatedAt: now }).where(eq(phaseClosureCircuits.id, circuit.id));
    await logAudit({
      userId: actor.userId,
      requestId: phase.requestId,
      action: 'INSPECTION_M6_CLOSURE_CANCELLED',
      module: 'M6',
      entityId: row.id,
      details: { closureId: row.id, phaseId: phase.id, closureCircuitId: circuit.id, previousCircuitStatus: circuit.status, reason, cancelledAt: now },
    }, tx);
  });
  return { resultEvidence: await loadAuthoritativeResultEvidence(db, located.phaseId, actor) };
}

/** Narrow recovery: cancel an unsigned generic (pre-FB-24) closure circuit of
 *  a managed M6 so FB-24 can start. No provenance is created or adopted. */
export async function recoverLegacyM6ClosureCircuit(circuitId: number, actor: Actor, rawInput: unknown): Promise<ResultEvidenceCommandResult> {
  const { reason } = parseM6ClosureReasonInput(rawInput);
  const [located] = await db.select({ phaseId: phaseClosureCircuits.phaseId, phaseCode: phases.phaseCode })
    .from(phaseClosureCircuits).innerJoin(phases, eq(phases.id, phaseClosureCircuits.phaseId))
    .where(eq(phaseClosureCircuits.id, circuitId));
  if (!located || located.phaseCode !== 'M6') throw new Error('INSPECTION_M6_LEGACY_CIRCUIT_NOT_FOUND');

  await db.transaction(async tx => {
    await assertInternalInspection(tx, located.phaseId);
    const { phase, managed } = await lockManagedM6Phase(tx, located.phaseId);
    const state = await lockClosureRows(tx, phase, actor);
    const facts = factsOf(state, managed, null);
    const circuit = state.records.circuits.find(item => item.id === circuitId) ?? null;
    const denial = decideLegacyCircuitRecovery(facts, circuit ? {
      status: circuit.status,
      ownedByAttempt: state.records.attempts.some(attempt => attempt.closureCircuitId === circuit.id),
    } : null);
    if (denial) throw new Error(denial);
    if (!circuit) return;

    const now = new Date();
    await tx.update(phaseClosureCircuits).set({ status: 'cancelled', updatedAt: now }).where(eq(phaseClosureCircuits.id, circuit.id));
    await logAudit({
      userId: actor.userId,
      requestId: phase.requestId,
      action: 'INSPECTION_M6_LEGACY_CLOSURE_CIRCUIT_CANCELLED',
      module: 'M6',
      entityId: circuit.id,
      details: {
        managedRecovery: true, preFb24GenericCircuit: true, phaseId: phase.id, closureCircuitId: circuit.id,
        previousCircuitStatus: circuit.status, reason, cancelledAt: now,
      },
    }, tx);
  });
  return { resultEvidence: await loadAuthoritativeResultEvidence(db, located.phaseId, actor) };
}

/* ── INSPECTION-V2F-F2 - DG signature circuit and signed return ───────────────
 * Lock order (both commands): request (share) -> M6 phase (update) -> result
 * package -> FNCs -> PAC submissions (lockM6ClosureWorkflowReadiness) -> FB-24
 * attempts -> closure circuits -> asset. The same prefix as F1 deposit/cancel
 * and openDeliveryPhase (request -> M6), so every FB-24 and M7 decision on one
 * dossier is serialized by the M6 phase lock. */

/** Signature-circuit actors: the courrier roles (route guard), rechecked here. */
const SIGNATURE_CIRCUIT_ROLES = ['reception', 'assistant_dg', 'SU'];

async function isSignatureCircuitActor(tx: DbTx, userId: number): Promise<boolean> {
  const rows = await tx.select({ role: userRoles.role }).from(users).innerJoin(userRoles, eq(userRoles.userId, users.id))
    .where(and(eq(users.id, userId), eq(users.active, true)));
  return rows.some(row => SIGNATURE_CIRCUIT_ROLES.includes(row.role));
}

/** The FB-24 attempt that owns a closure circuit, or null (generic circuit). */
export async function findM6ClosureOfCircuit(circuitId: number): Promise<{ closureId: number; phaseId: number } | null> {
  const [row] = await db.select({ closureId: inspectionM6Closures.id, phaseId: inspectionM6Closures.phaseId })
    .from(inspectionM6Closures).where(eq(inspectionM6Closures.closureCircuitId, circuitId));
  return row ?? null;
}

interface LockedCircuitState {
  phase: typeof phases.$inferSelect;
  facts: DgCircuitFacts;
  attempt: typeof inspectionM6Closures.$inferSelect;
  circuit: typeof phaseClosureCircuits.$inferSelect | null;
  official: Awaited<ReturnType<typeof loadPinnedCourriers>>['official'];
  signed: Awaited<ReturnType<typeof loadPinnedCourriers>>['signed'];
}

async function lockDgCircuit(tx: DbTx, located: { closureId: number; phaseId: number }, circuitId: number, actor: Actor): Promise<LockedCircuitState | null> {
  const { phase, managed, readiness } = await lockM6ClosureWorkflowReadiness(tx, located.phaseId);
  const [request] = await tx.select({ status: requests.status }).from(requests).where(eq(requests.id, phase.requestId));
  const [m7] = await tx.select({ id: phases.id }).from(phases).where(and(eq(phases.requestId, phase.requestId), eq(phases.phaseCode, 'M7')));
  const attempts = await tx.select().from(inspectionM6Closures).where(eq(inspectionM6Closures.phaseId, phase.id)).orderBy(asc(inspectionM6Closures.id)).for('update');
  const circuits = await tx.select().from(phaseClosureCircuits).where(eq(phaseClosureCircuits.phaseId, phase.id)).orderBy(asc(phaseClosureCircuits.id)).for('update');
  const attempt = attempts.find(row => row.id === located.closureId && row.closureCircuitId === circuitId);
  if (!attempt) return null;
  const { official, signed } = await loadPinnedCourriers(tx, attempt);
  return {
    phase,
    attempt,
    circuit: circuits.find(row => row.id === circuitId) ?? null,
    official,
    signed,
    facts: {
      managed,
      dossierOpen: !!request && !isDossierClosed(request.status),
      phaseOpen: phase.status === 'open',
      hasM7: !!m7,
      signatureActor: await isSignatureCircuitActor(tx, actor.userId),
      readiness,
      officialValid: official !== null,
    },
  };
}

function circuitTarget(state: LockedCircuitState) {
  return {
    cancelled: state.attempt.cancelledAt !== null,
    completed: state.attempt.completedAt !== null,
    circuitStatus: state.circuit?.status ?? 'missing',
    officialDocumentVersionId: state.attempt.officialDocumentVersionId,
  };
}

/** Reception / Assistant DG / SU send the trusted attempt's official courrier
 *  to the DG: submitted -> in_signature_circuit. M6 stays open. */
export async function sendM6ClosureToDg(circuitId: number, actor: Actor): Promise<{ changed: boolean }> {
  const located = await findM6ClosureOfCircuit(circuitId);
  if (!located) throw new Error('INSPECTION_M6_CLOSURE_NOT_FOUND');
  return db.transaction(async tx => {
    const state = await lockDgCircuit(tx, located, circuitId, actor);
    const [lastSent] = state?.circuit?.status === 'in_signature_circuit'
      ? await tx.select({ userId: auditLogs.userId }).from(auditLogs)
        .where(and(eq(auditLogs.action, 'PHASE_CLOSURE_SENT_TO_DG'), eq(auditLogs.entityId, circuitId), eq(auditLogs.module, 'M6')))
        .orderBy(desc(auditLogs.id)).limit(1)
      : [];
    const outcome = state
      ? decideM6ClosureSendToDg(state.facts, circuitTarget(state), lastSent?.userId === actor.userId)
      : { kind: 'deny' as const, code: 'INSPECTION_M6_CLOSURE_NOT_FOUND' };
    if (outcome.kind === 'deny') throw new Error(outcome.code);
    if (outcome.kind === 'replay' || !state || !state.circuit) return { changed: false };

    const now = new Date();
    await tx.update(phaseClosureCircuits).set({ status: 'in_signature_circuit', signatureSentAt: now, updatedAt: now })
      .where(eq(phaseClosureCircuits.id, circuitId));
    await logAudit({
      userId: actor.userId,
      requestId: state.phase.requestId,
      action: 'PHASE_CLOSURE_SENT_TO_DG',
      module: 'M6',
      entityId: circuitId,
      details: {
        phaseId: state.phase.id, phaseCode: 'M6', requestId: state.phase.requestId, closureId: state.attempt.id, closureCircuitId: circuitId,
        officialDocumentVersionId: state.attempt.officialDocumentVersionId, sentAt: now,
      },
    }, tx);
    return { changed: true };
  });
}

/** The signed upload is a real, non-empty PDF before anything is locked. */
async function assertValidPdfUpload(assetId: number): Promise<void> {
  const [asset] = await db.select().from(uploadAssets).where(eq(uploadAssets.id, assetId));
  const path = asset ? resolveStoragePath(UPLOADS_ROOT, asset.storageKey) : null;
  try {
    if (!asset || !path || asset.mimeType !== 'application/pdf') throw new Error('invalid');
    const stat = await fs.stat(path);
    if (!stat.isFile() || stat.size === 0 || stat.size !== asset.sizeBytes) throw new Error('invalid');
    await validateFileContent({ filePath: path, originalName: asset.originalName, declaredMime: asset.mimeType });
  } catch {
    throw new Error('INSPECTION_M6_SIGNED_RETURN_FILE_INVALID');
  }
}

/** The DG-signed return of the exact official courrier: one transaction
 *  rechecks readiness, pins the signed PDF in its own owner, completes the
 *  trusted attempt, closes the circuit and closes M6 at the same instant. */
export async function recordManagedM6SignedReturn(circuitId: number, actor: Actor, rawInput: unknown): Promise<{ changed: boolean }> {
  const input = parseM6SignedReturnInput(rawInput);
  const located = await findM6ClosureOfCircuit(circuitId);
  if (!located) throw new Error('INSPECTION_M6_CLOSURE_NOT_FOUND');
  await assertInternalInspection(db, located.phaseId);
  const attachment = await prepareUploadAttachment(input.uploadAssetId, { kind: 'staff', userId: actor.userId }, PDF_ONLY);
  await assertValidPdfUpload(attachment.assetId);
  const target = { ownerType: M6_SIGNED_OWNER, ownerId: located.closureId };

  const command = await db.transaction(async tx => {
    const state = await lockDgCircuit(tx, located, circuitId, actor);
    const outcome = state ? decideM6ClosureSignedReturn(state.facts, {
      ...circuitTarget(state),
      completedByUserId: state.attempt.completedByUserId,
      signedAssetId: state.signed?.assetId ?? null,
    }, input, actor.userId) : { kind: 'deny' as const, code: 'INSPECTION_M6_CLOSURE_NOT_FOUND' };
    if (outcome.kind === 'deny') throw new Error(outcome.code);
    if (outcome.kind === 'replay' || !state || !state.circuit) return { changed: false };
    const { phase, attempt, circuit } = state;

    if ((await claimUploadAsset(tx, attachment, target, PDF_ONLY)) !== 'unlinked') throw new Error('INSPECTION_M6_CLOSURE_DOCUMENT_CONFLICT');
    const [document] = await tx.insert(documentVersions).values(versionValues(attachment, M6_SIGNED_OWNER, attempt.id)).returning();
    await linkLockedAsset(tx, attachment.assetId, target);

    // One authoritative instant for the attempt, the circuit and the phase.
    const now = new Date();
    const completed = await tx.update(inspectionM6Closures)
      .set({ signedDocumentVersionId: document.id, completedByUserId: actor.userId, completedAt: now })
      .where(and(eq(inspectionM6Closures.id, attempt.id), isNull(inspectionM6Closures.cancelledAt), isNull(inspectionM6Closures.completedAt)))
      .returning({ id: inspectionM6Closures.id });
    if (completed.length !== 1) throw new Error('INSPECTION_M6_CLOSURE_STALE');
    const returned = await tx.update(phaseClosureCircuits)
      .set({ status: 'signed_returned', signedAt: now, signedDocumentUrl: attachment.fileUrl, updatedAt: now })
      .where(and(eq(phaseClosureCircuits.id, circuit.id), eq(phaseClosureCircuits.status, 'in_signature_circuit')))
      .returning({ id: phaseClosureCircuits.id });
    if (returned.length !== 1) throw new Error('INSPECTION_M6_CLOSURE_CIRCUIT_INCOHERENT');
    const closed = await tx.update(phases)
      .set({ status: 'closed', closedAt: now, closureDocumentUrl: attachment.fileUrl })
      .where(and(eq(phases.id, phase.id), eq(phases.status, 'open')))
      .returning({ id: phases.id });
    if (closed.length !== 1) throw new Error('INSPECTION_M6_CLOSURE_PHASE_NOT_OPEN');

    const details = {
      phaseId: phase.id, phaseCode: 'M6', requestId: phase.requestId, closureId: attempt.id, resultPackageId: attempt.resultPackageId,
      closureCircuitId: circuit.id, officialDocumentVersionId: attempt.officialDocumentVersionId, signedDocumentVersionId: document.id, completedAt: now,
    };
    await logAudit({ userId: actor.userId, requestId: phase.requestId, action: 'PHASE_CLOSURE_RETURNED', module: 'M6', entityId: circuit.id, details }, tx);
    await logAudit({ userId: actor.userId, requestId: phase.requestId, action: 'PHASE_CLOSED', module: 'M6', entityId: phase.id, details }, tx);
    return { changed: true };
  });

  if (command.changed) await relocateDossierAssetAfterCommit(attachment.assetId, target);
  return command;
}

import { and, asc, eq, sql } from 'drizzle-orm';
import { db, type DbTx } from '../../../shared/db/index.js';
import { documentVersions, inspectionM6Closures, inspectionResultPackages, phaseClosureCircuits, phases, requests } from '../../../shared/db/schema.js';
import { logAudit } from '../../auth/auth.service.js';
import { lockAssignedDossierTeamMember } from '../../dossier-teams/dossier-team-membership.js';
import { relocateDossierAssetAfterCommit } from '../../files/relocate-asset.js';
import { isDossierClosed } from '../../requests/dossier-open.js';
import { claimUploadAsset, linkLockedAsset, prepareUploadAttachment, versionValues } from '../../uploads/upload-attachment.js';
import { lockM6ClosureWorkflowReadiness, lockManagedM6Phase } from '../pac/m6-closure.guard.js';
import type { PacReadinessView } from '../pac/pac.readiness.policy.js';
import type { ResultEvidenceCommandResult } from '../result-evidence/result-evidence.types.js';
import { loadAuthoritativeResultEvidence, m6ClosureFactsOf, type M6ClosureRecords } from './m6-closure.facts.js';
import {
  decideLegacyCircuitRecovery,
  decideM6ClosureCancel,
  decideM6ClosureDeposit,
  parseM6ClosureDepositInput,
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
    records: { attempts, circuits, officialDocuments: new Map() },
  };
}

function factsOf(state: LockedClosureState, managed: boolean, readiness: PacReadinessView | null) {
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

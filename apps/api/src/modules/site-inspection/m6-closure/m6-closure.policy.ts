import { z } from 'zod';
import type { PacReadinessView } from '../pac/pac.readiness.policy.js';

/** INSPECTION-V2F-F1 - FB-24 managed M6 closure: pure state and command
 *  decisions. Facts are gathered by m6-closure.facts.ts (read model, no
 *  locks) or by the service under its transaction locks. Readiness itself is
 *  E3's single authority; nothing here re-derives PAC or D3 rules. */

export type M6ClosureState = 'not_ready' | 'ready_for_courrier' | 'awaiting_dg_signature' | 'closed' | 'anomaly';
export type OpenCircuitStatus = 'submitted' | 'in_signature_circuit';

export const OPEN_CIRCUIT_STATUSES: readonly string[] = ['submitted', 'in_signature_circuit'];

export interface M6ClosureFacts {
  managed: boolean;
  dossierOpen: boolean;
  phaseOpen: boolean;
  hasM7: boolean;
  member: boolean;
  /** E3 readiness; null before the D3 result is completed. */
  readiness: PacReadinessView | null;
  /** The non-cancelled FB-24 attempt, if any. */
  activeAttempt: { circuitStatus: string; completed: boolean } | null;
  /** Trusted FB-24 completion (F2): the full provenance predicate holds. */
  trustedCompleted: boolean;
  /** A non-cancelled closure circuit of the phase that no FB-24 attempt owns
   *  (pre-E3 generic/historical residue). */
  genericCircuit: { status: string } | null;
}

export interface M6ClosureDerivation {
  state: M6ClosureState;
  blockers: string[];
  anomalies: string[];
}

export function deriveM6ClosureState(facts: M6ClosureFacts): M6ClosureDerivation {
  const anomalies: string[] = [];
  if (!facts.phaseOpen && !facts.trustedCompleted) anomalies.push('m6_closed_without_trusted_closure');
  if (facts.hasM7 && !facts.trustedCompleted) anomalies.push('m7_without_trusted_closure');
  if (facts.activeAttempt?.completed && !facts.trustedCompleted) anomalies.push('trusted_closure_evidence_invalid');
  if (facts.genericCircuit?.status === 'signed_returned') anomalies.push('generic_circuit_signed_returned');
  if (facts.activeAttempt && !facts.activeAttempt.completed && !OPEN_CIRCUIT_STATUSES.includes(facts.activeAttempt.circuitStatus)) {
    anomalies.push('attempt_circuit_incoherent');
  }
  if (facts.activeAttempt && facts.genericCircuit) anomalies.push('multiple_active_circuits');
  if (anomalies.length) return { state: 'anomaly', blockers: [], anomalies };
  if (facts.trustedCompleted) return { state: 'closed', blockers: [], anomalies };
  if (facts.activeAttempt) return { state: 'awaiting_dg_signature', blockers: [], anomalies };

  const blockers: string[] = [];
  if (!facts.dossierOpen) blockers.push('dossier_closed');
  if (facts.genericCircuit) blockers.push('legacy_closure_circuit_active');
  if (!facts.readiness) blockers.push('result_not_completed');
  else if (!facts.readiness.readyForClosureWorkflow) {
    blockers.push(facts.readiness.allRequiredPacsAccepted ? 'result_integrity_broken' : 'pac_not_accepted');
  }
  return { state: blockers.length ? 'not_ready' : 'ready_for_courrier', blockers, anomalies };
}

/** Common preconditions of every FB-24 mutation, in a stable order. */
function commonDenial(facts: M6ClosureFacts): string | null {
  if (!facts.managed) return 'INSPECTION_M6_CLOSURE_MANAGED_REQUIRED';
  if (!facts.member) return 'INSPECTION_TEAM_MEMBERSHIP_REQUIRED';
  if (!facts.dossierOpen) return 'DOSSIER_CLOSED';
  if (!facts.phaseOpen) return 'INSPECTION_M6_CLOSURE_PHASE_NOT_OPEN';
  if (facts.hasM7) return 'INSPECTION_M6_CLOSURE_M7_EXISTS';
  return null;
}

export function decideM6ClosureDeposit(facts: M6ClosureFacts): string | null {
  const common = commonDenial(facts);
  if (common) return common;
  if (facts.activeAttempt) return 'INSPECTION_M6_CLOSURE_ATTEMPT_ACTIVE';
  if (facts.genericCircuit) return 'INSPECTION_M6_CLOSURE_LEGACY_CIRCUIT_ACTIVE';
  if (!facts.readiness?.readyForClosureWorkflow) return 'INSPECTION_M6_CLOSURE_NOT_READY';
  return null;
}

export type M6ClosureCommandOutcome = { kind: 'apply' } | { kind: 'replay' } | { kind: 'deny'; code: string };

export interface M6ClosureCancelTarget {
  cancelledAt: Date | null;
  cancelReason: string | null;
  completed: boolean;
  circuitStatus: string;
}

export function decideM6ClosureCancel(facts: M6ClosureFacts, target: M6ClosureCancelTarget | null, reason: string): M6ClosureCommandOutcome {
  if (!facts.managed) return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_MANAGED_REQUIRED' };
  if (!facts.member) return { kind: 'deny', code: 'INSPECTION_TEAM_MEMBERSHIP_REQUIRED' };
  if (!target) return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_NOT_FOUND' };
  if (target.cancelledAt) {
    return target.cancelReason === reason ? { kind: 'replay' } : { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_ALREADY_CANCELLED' };
  }
  const common = commonDenial(facts);
  if (common) return { kind: 'deny', code: common };
  if (target.completed || target.circuitStatus === 'signed_returned') return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_COMPLETED' };
  if (!OPEN_CIRCUIT_STATUSES.includes(target.circuitStatus)) return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_CIRCUIT_INCOHERENT' };
  return { kind: 'apply' };
}

export interface LegacyCircuitRecoveryTarget {
  status: string;
  /** An FB-24 attempt owns this circuit: it is not legacy residue. */
  ownedByAttempt: boolean;
}

/** Narrow recovery: an unsigned generic closure circuit left on a managed M6
 *  (pre-E3 residue) may be cancelled so FB-24 can start. Nothing is trusted. */
export function decideLegacyCircuitRecovery(facts: M6ClosureFacts, target: LegacyCircuitRecoveryTarget | null): string | null {
  const common = commonDenial(facts);
  if (common) return common;
  if (!target) return 'INSPECTION_M6_LEGACY_CIRCUIT_NOT_FOUND';
  if (target.ownedByAttempt) return 'INSPECTION_M6_LEGACY_CIRCUIT_TRUSTED';
  if (facts.trustedCompleted) return 'INSPECTION_M6_CLOSURE_COMPLETED';
  if (!OPEN_CIRCUIT_STATUSES.includes(target.status)) return 'INSPECTION_M6_LEGACY_CIRCUIT_NOT_ACTIVE';
  return null;
}

const positiveId = z.number().int().positive().safe();
const depositSchema = z.object({ uploadAssetId: positiveId }).strict();
const reason = z.string().transform(value => value.trim().replace(/\s+/g, ' ')).pipe(z.string().min(1).max(2000));
const reasonSchema = z.object({ reason }).strict();

export function parseM6ClosureDepositInput(input: unknown): { uploadAssetId: number } {
  const parsed = depositSchema.safeParse(input);
  if (!parsed.success) throw new Error('INSPECTION_M6_CLOSURE_INPUT_INVALID');
  return parsed.data;
}

export function parseM6ClosureReasonInput(input: unknown): { reason: string } {
  const parsed = reasonSchema.safeParse(input);
  if (!parsed.success) throw new Error('INSPECTION_M6_CLOSURE_REASON_REQUIRED');
  return parsed.data;
}

/* ── INSPECTION-V2F-F2 - DG signature circuit of a trusted attempt ─────────── */

/** Facts read under the F2 locks. Signature actors (Reception, Assistant DG,
 *  SU) run the circuit; final-team membership is irrelevant here. */
export interface DgCircuitFacts {
  managed: boolean;
  dossierOpen: boolean;
  phaseOpen: boolean;
  hasM7: boolean;
  signatureActor: boolean;
  readiness: PacReadinessView | null;
  /** The pinned official courrier is still a valid live PDF. */
  officialValid: boolean;
}

export interface DgCircuitTarget {
  cancelled: boolean;
  completed: boolean;
  circuitStatus: string;
  officialDocumentVersionId: number;
}

function dgCircuitPhaseDenial(facts: DgCircuitFacts): string | null {
  if (!facts.dossierOpen) return 'DOSSIER_CLOSED';
  if (!facts.phaseOpen) return 'INSPECTION_M6_CLOSURE_PHASE_NOT_OPEN';
  if (facts.hasM7) return 'INSPECTION_M6_CLOSURE_M7_EXISTS';
  return null;
}

function dgCircuitEvidenceDenial(facts: DgCircuitFacts): string | null {
  if (!facts.readiness?.readyForClosureWorkflow) return 'INSPECTION_M6_CLOSURE_NOT_READY';
  if (!facts.officialValid) return 'INSPECTION_M6_CLOSURE_OFFICIAL_DOCUMENT_INVALID';
  return null;
}

/** submitted -> in_signature_circuit. `sentBySameActor`: the circuit is
 *  already with the DG through this actor's own transition (exact retry). */
export function decideM6ClosureSendToDg(facts: DgCircuitFacts, target: DgCircuitTarget | null, sentBySameActor: boolean): M6ClosureCommandOutcome {
  if (!facts.signatureActor) return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_SIGNATURE_ROLE_REQUIRED' };
  if (!target) return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_NOT_FOUND' };
  if (!facts.managed) return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_MANAGED_REQUIRED' };
  if (target.cancelled) return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_STALE' };
  if (target.completed || target.circuitStatus === 'signed_returned') return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_ALREADY_COMPLETED' };
  const phase = dgCircuitPhaseDenial(facts);
  if (phase) return { kind: 'deny', code: phase };
  if (target.circuitStatus === 'in_signature_circuit') {
    return sentBySameActor ? { kind: 'replay' } : { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_ALREADY_IN_SIGNATURE' };
  }
  if (target.circuitStatus !== 'submitted') return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_CIRCUIT_INCOHERENT' };
  const evidence = dgCircuitEvidenceDenial(facts);
  return evidence ? { kind: 'deny', code: evidence } : { kind: 'apply' };
}

export interface SignedReturnTarget extends DgCircuitTarget {
  completedByUserId: number | null;
  /** Asset of the recorded signed return, once completed. */
  signedAssetId: number | null;
}

/** in_signature_circuit -> signed_returned, closing M6. The return pins the
 *  exact official courrier the DG signed; anything else is stale. */
export function decideM6ClosureSignedReturn(
  facts: DgCircuitFacts,
  target: SignedReturnTarget | null,
  input: { uploadAssetId: number; expectedOfficialDocumentVersionId: number },
  actorUserId: number,
): M6ClosureCommandOutcome {
  if (!facts.signatureActor) return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_SIGNATURE_ROLE_REQUIRED' };
  if (!target) return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_NOT_FOUND' };
  if (!facts.managed) return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_MANAGED_REQUIRED' };
  if (target.cancelled || target.officialDocumentVersionId !== input.expectedOfficialDocumentVersionId) {
    return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_STALE' };
  }
  if (target.completed) {
    return target.signedAssetId === input.uploadAssetId && target.completedByUserId === actorUserId
      ? { kind: 'replay' } : { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_ALREADY_COMPLETED' };
  }
  const phase = dgCircuitPhaseDenial(facts);
  if (phase) return { kind: 'deny', code: phase };
  if (target.circuitStatus === 'submitted') return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_NOT_IN_SIGNATURE' };
  if (target.circuitStatus !== 'in_signature_circuit') return { kind: 'deny', code: 'INSPECTION_M6_CLOSURE_CIRCUIT_INCOHERENT' };
  const evidence = dgCircuitEvidenceDenial(facts);
  return evidence ? { kind: 'deny', code: evidence } : { kind: 'apply' };
}

const signedReturnSchema = z.object({ uploadAssetId: positiveId, expectedOfficialDocumentVersionId: positiveId }).strict();

export function parseM6SignedReturnInput(input: unknown): { uploadAssetId: number; expectedOfficialDocumentVersionId: number } {
  const parsed = signedReturnSchema.safeParse(input);
  if (!parsed.success) throw new Error('INSPECTION_M6_SIGNED_RETURN_INPUT_INVALID');
  return parsed.data;
}

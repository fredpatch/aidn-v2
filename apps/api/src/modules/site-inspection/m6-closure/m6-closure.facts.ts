import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../../shared/db/index.js';
import { documentVersions, inspectionM6Closures, phaseClosureCircuits, uploadAssets } from '../../../shared/db/schema.js';
import { isDossierClosed } from '../../requests/dossier-open.js';
import { isTrustedM6Closure, M6_OFFICIAL_OWNER, M6_SIGNED_OWNER, validPinnedPdf } from './m6-closure.trust.js';
import { loadPacViewsByFnc, type PacReviewReadContext } from '../pac/pac.facts.js';
import { pacReadinessOfEvidence } from '../pac/pac.readiness.facts.js';
import type { PacReadinessView } from '../pac/pac.readiness.policy.js';
import { loadInspectionResultFacts, toInspectionResultEvidenceView, type InspectionResultFacts } from '../result-evidence/result-evidence.facts.js';
import type { InspectionResultEvidenceView, ResultEvidenceFileView } from '../result-evidence/result-evidence.types.js';
import { deriveM6ClosureState, OPEN_CIRCUIT_STATUSES, type M6ClosureFacts, type M6ClosureState, type OpenCircuitStatus } from './m6-closure.policy.js';

type ClosureRow = typeof inspectionM6Closures.$inferSelect;
type CircuitRow = typeof phaseClosureCircuits.$inferSelect;

export interface M6ClosureAttemptView {
  id: number;
  depositedAt: Date;
  cancelledAt: Date | null;
  cancelReason: string | null;
  officialDocument: ResultEvidenceFileView | null;
  /** F2 - completion of the authoritative attempt (DG-signed return recorded). */
  completedAt: Date | null;
  signedDocument: ResultEvidenceFileView | null;
}

/** Internal staff projection only; the applicant projection never includes it. */
export interface M6ClosureView {
  state: M6ClosureState;
  circuitStatus: OpenCircuitStatus | 'signed_returned' | null;
  blockers: string[];
  anomalies: string[];
  activeAttempt: M6ClosureAttemptView | null;
  attemptHistory: M6ClosureAttemptView[];
  /** Unsigned generic circuit eligible for the narrow recovery cancellation. */
  legacyCircuit: { id: number; status: string } | null;
  capabilities: { canDeposit: boolean; canCancel: boolean; canRecoverLegacyCircuit: boolean };
}

export interface M6ClosureRecords {
  attempts: ClosureRow[];
  circuits: CircuitRow[];
  officialDocuments: Map<number, ResultEvidenceFileView>;
  /** F2 - validated DG-signed returns, by attempt id. */
  signedDocuments: Map<number, ResultEvidenceFileView>;
}

const EMPTY: M6ClosureRecords = { attempts: [], circuits: [], officialDocuments: new Map(), signedDocuments: new Map() };

/** Every FB-24 attempt and closure circuit of the phases, plus the validated
 *  official courriers: three queries whatever the number of phases. */
/** validateHistory=false (queue) checks only active attempts' files; history
 *  documents then show as unavailable until the dossier page loads them. */
export async function loadM6ClosureRecordsByPhase(
  executor: DbExecutor,
  phaseIds: number[],
  { queryWhenEmpty = false, validateHistory = true }: { queryWhenEmpty?: boolean; validateHistory?: boolean } = {},
): Promise<Map<number, M6ClosureRecords>> {
  const result = new Map<number, M6ClosureRecords>();
  if (!phaseIds.length && !queryWhenEmpty) return result;
  const attempts = await executor.select().from(inspectionM6Closures)
    .where(phaseIds.length ? inArray(inspectionM6Closures.phaseId, phaseIds) : sql`false`).orderBy(asc(inspectionM6Closures.id));
  const circuits = await executor.select().from(phaseClosureCircuits)
    .where(phaseIds.length ? inArray(phaseClosureCircuits.phaseId, phaseIds) : sql`false`).orderBy(asc(phaseClosureCircuits.id));
  const versionIds = attempts.flatMap(row => row.signedDocumentVersionId ? [row.officialDocumentVersionId, row.signedDocumentVersionId] : [row.officialDocumentVersionId]);
  const documents = await executor.select({ document: documentVersions, asset: uploadAssets }).from(documentVersions)
    .innerJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl))
    .where(versionIds.length ? and(inArray(documentVersions.id, versionIds), inArray(documentVersions.ownerType, [M6_OFFICIAL_OWNER, M6_SIGNED_OWNER])) : sql`false`);
  const officialDocuments = new Map<number, ResultEvidenceFileView>();
  const signedDocuments = new Map<number, ResultEvidenceFileView>();
  const validate = async (target: Map<number, ResultEvidenceFileView>, attemptId: number, versionId: number | null, ownerType: string) => {
    const candidate = versionId ? documents.find(row => row.document.id === versionId) : undefined;
    const file = candidate ? await validPinnedPdf(candidate.document, candidate.asset, ownerType, attemptId) : null;
    if (file) target.set(attemptId, file);
  };
  await Promise.all(attempts.filter(attempt => validateHistory || attempt.cancelledAt === null).flatMap(attempt => [
    validate(officialDocuments, attempt.id, attempt.officialDocumentVersionId, M6_OFFICIAL_OWNER),
    validate(signedDocuments, attempt.id, attempt.signedDocumentVersionId, M6_SIGNED_OWNER),
  ]));
  for (const phaseId of phaseIds) {
    result.set(phaseId, {
      attempts: attempts.filter(row => row.phaseId === phaseId),
      circuits: circuits.filter(row => row.phaseId === phaseId),
      officialDocuments,
      signedDocuments,
    });
  }
  return result;
}

export interface M6ClosureContext {
  managed: boolean;
  dossierOpen: boolean;
  phaseOpen: boolean;
  hasM7: boolean;
  member: boolean;
  readiness: PacReadinessView | null;
  /** F2 - the M6 phase row and its result package, for the trusted predicate
   *  (read models). Absent: trusted completion is not evaluated (false). */
  phase?: { id: number; requestId: number; phaseCode: string; status: string; closedAt: Date | null; closureDocumentUrl: string | null };
  resultPackage?: { id: number; phaseId: number } | null;
}

/** The trusted predicate over records already loaded (read models). */
export function trustedCompletionOf(records: M6ClosureRecords, context: Pick<M6ClosureContext, 'phase' | 'resultPackage'>): boolean {
  if (!context.phase) return false;
  const attempts = records.attempts.filter(row => row.cancelledAt === null);
  const attempt = attempts.length === 1 ? attempts[0] : null;
  return isTrustedM6Closure({
    phase: context.phase,
    attempts,
    circuit: attempt ? records.circuits.find(row => row.id === attempt.closureCircuitId) ?? null : null,
    resultPackage: context.resultPackage ?? null,
    official: attempt ? records.officialDocuments.get(attempt.id) ?? null : null,
    signed: attempt ? records.signedDocuments.get(attempt.id) ?? null : null,
  });
}

export function m6ClosureFactsOf(records: M6ClosureRecords, context: M6ClosureContext): M6ClosureFacts {
  const active = records.attempts.find(row => row.cancelledAt === null) ?? null;
  const activeCircuit = active ? records.circuits.find(row => row.id === active.closureCircuitId) ?? null : null;
  const owned = new Set(records.attempts.map(row => row.closureCircuitId));
  const generic = records.circuits.find(row => row.status !== 'cancelled' && !owned.has(row.id)) ?? null;
  return {
    managed: context.managed,
    dossierOpen: context.dossierOpen,
    phaseOpen: context.phaseOpen,
    hasM7: context.hasM7,
    member: context.member,
    readiness: context.readiness,
    activeAttempt: active ? { circuitStatus: activeCircuit?.status ?? 'missing', completed: active.completedAt !== null } : null,
    trustedCompleted: trustedCompletionOf(records, context),
    genericCircuit: generic ? { status: generic.status } : null,
  };
}

function attemptView(row: ClosureRow, records: M6ClosureRecords): M6ClosureAttemptView {
  return { id: row.id, depositedAt: row.startedAt, cancelledAt: row.cancelledAt, cancelReason: row.cancelReason, officialDocument: records.officialDocuments.get(row.id) ?? null,
    completedAt: row.completedAt, signedDocument: records.signedDocuments.get(row.id) ?? null };
}

export function toM6ClosureView(records: M6ClosureRecords, context: M6ClosureContext): M6ClosureView {
  const facts = m6ClosureFactsOf(records, context);
  const { state, blockers, anomalies } = deriveM6ClosureState(facts);
  const active = records.attempts.find(row => row.cancelledAt === null) ?? null;
  const activeCircuit = active ? records.circuits.find(row => row.id === active.closureCircuitId) : undefined;
  const owned = new Set(records.attempts.map(row => row.closureCircuitId));
  const generic = records.circuits.find(row => row.status !== 'cancelled' && !owned.has(row.id)) ?? null;
  const mutable = context.managed && context.member && context.dossierOpen && context.phaseOpen && !context.hasM7;
  return {
    state,
    circuitStatus: state === 'closed' ? 'signed_returned'
      : state === 'awaiting_dg_signature' && activeCircuit && OPEN_CIRCUIT_STATUSES.includes(activeCircuit.status)
        ? activeCircuit.status as OpenCircuitStatus : null,
    blockers,
    anomalies,
    activeAttempt: active ? attemptView(active, records) : null,
    attemptHistory: records.attempts.filter(row => row.cancelledAt !== null).map(row => attemptView(row, records)),
    legacyCircuit: generic && OPEN_CIRCUIT_STATUSES.includes(generic.status) ? { id: generic.id, status: generic.status } : null,
    capabilities: {
      canDeposit: mutable && state === 'ready_for_courrier',
      canCancel: mutable && state === 'awaiting_dg_signature',
      canRecoverLegacyCircuit: mutable && state === 'not_ready' && blockers.includes('legacy_closure_circuit_active'),
    },
  };
}

/** The M6 closure projection of result facts already loaded for a viewer. */
export function closureContextOf(facts: InspectionResultFacts, evidence: InspectionResultEvidenceView): M6ClosureContext {
  return {
    managed: true,
    dossierOpen: !isDossierClosed(facts.request.status),
    phaseOpen: facts.phase.status === 'open',
    hasM7: facts.hasM7,
    member: facts.member,
    readiness: evidence.pacReadiness ?? null,
    phase: facts.phase,
    resultPackage: facts.resultPackage ? { id: facts.resultPackage.id, phaseId: facts.resultPackage.phaseId } : null,
  };
}

/** Internal result evidence with PAC views, PAC readiness and the M6 closure
 *  projection: the authoritative response of every post-completion command. */
export async function loadAuthoritativeResultEvidence(executor: DbExecutor, phaseId: number, actor: { userId: number }): Promise<InspectionResultEvidenceView> {
  const facts = await loadInspectionResultFacts(executor, phaseId, actor);
  const view = toInspectionResultEvidenceView(facts);
  if (!facts || !view) throw new Error('PAC_REVIEW_RESULT_NOT_COMPLETED');
  const context: PacReviewReadContext = {
    actorUserId: actor.userId,
    activeFinalTeamMember: facts.member,
    dossierOpen: !isDossierClosed(facts.request.status),
    phaseCode: facts.phase.phaseCode,
    phaseStatus: facts.phase.status,
    hasM7: facts.hasM7,
    resultCompleted: !!facts.resultPackage?.completedAt,
    resultIntegrityValid: view.completeness.complete,
  };
  const pacs = await loadPacViewsByFnc(executor, view.fncs.map(fnc => fnc.id), false, context);
  view.fncs = view.fncs.map(fnc => ({ ...fnc, pac: pacs.get(fnc.id) }));
  view.pacReadiness = pacReadinessOfEvidence(view, pacs);
  const records = (await loadM6ClosureRecordsByPhase(executor, [phaseId])).get(phaseId) ?? EMPTY;
  view.m6Closure = toM6ClosureView(records, closureContextOf(facts, view));
  return view;
}

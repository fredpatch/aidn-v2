import { and, eq, inArray } from 'drizzle-orm';
import { type PhaseClosureReadiness } from '@aidn/shared';
import { externalClosureBlocker } from '../site-inspection/external-closure.policy.js';
import { resolveInspectionManagementMode } from '../site-inspection/external-tracking.js';
import type { DbExecutor } from '../../shared/db/index.js';
import { hasFormalGateDocument, hasVerifiedFormalGateReturn } from '../formal-request/formal-gate-evidence.js';
import { hasVerifiedFormalMeetingReports } from '../meetings/formal-meeting-report.evidence.js';
import { loadAuthoritativeFormalMeeting } from '../formal-request/formal-meeting-policy.js';
import {loadPreliminaryArtifacts,preliminaryReadinessBlocker,type PreliminaryArtifacts} from '../preliminary-workflow/preliminary-workflow.facts.js';
import { M7_READINESS_MESSAGES } from '../certificates/deliverables/m7-deliverables.policy.js';
import { getM7ClosureReadiness } from '../certificates/deliverables/m7-deliverables.service.js';
import {
  dgCircuitDocuments,
  documentEvaluations,
  formalRequestDocuments,
  meetings,
  payments,
  phases,
} from '../../shared/db/schema.js';

/** WORKFLOW-FOUNDATION-1A - business readiness of a phase: is its substantive
 *  work done, so its closure courrier may start? M3 uses the validated V2
 *  artifact sequence; M4 requires verified return and authoritative held meeting;
 *  M5 retains its rules. Readiness is computed,
 *  never stored.
 *
 *  WORKFLOW-FOUNDATION-1B - the rules are pure functions of the phase's
 *  facts: the closure workflow loads one phase's facts (loadClosureFacts),
 *  the Demandes cockpit builds them from its batch rows (no query per
 *  dossier). One rule, two ways to gather its facts. */

export interface ClosurePhase {
  id: number;
  requestId: number;
  phaseCode: string;
}

/** What the readiness rules read. Each phase uses its own fields. */
export interface ClosureFacts {
  formal?: FormalCoreReadinessFacts;
  preliminary?:PreliminaryArtifacts;
  /** The phase's meetings (all of them; the current one is chosen here). */
  meetings: Array<{ status: string; scheduledAt: Date }>;
  /** M3 - the pre-evaluation declaration returned by the applicant. */
  declarationFileUrl: string | null;
  /** M3 - the declaration's DG circuit (pre_evaluation). */
  preEvaluationCircuitStatus: string | null;
  /** M4 - the formal letter's DG circuit (formal_request_letter). */
  letterCircuitStatus: string | null;
  /** M4 - the formal documents of the phase. */
  formalDocuments: Array<{ status: string }>;
  /** M5 - the phase payment. */
  paymentStatus: string | null;
  /** M5 - the verdicts of the evaluations of the M4 documents. */
  m4EvaluationVerdicts: Array<string | null>;
}

/** M3 - all V2 artifacts, including the final preliminary meeting held. */
function preliminaryBlocker(facts: ClosureFacts): string | null {
  return facts.preliminary?preliminaryReadinessBlocker(facts.preliminary):'ORIENTATION_NOT_HELD';
}

/** Core M4 facts, shared by commands and read projections. */
export interface FormalCoreReadinessFacts {
  gateSatisfied?: boolean;
  verifiedFormalReturn: boolean;
  verifiedFinalReport?: boolean;
  authoritativeMeeting: { status: string } | null;
  meetingBlockerCode?: string | null;
  closureInProgress?: boolean;
}

/** Artifact authority shared by closure commands and B3 projections. Supporting
 * slots deliberately do not participate in this policy. */
export function formalCoreReadiness(facts: FormalCoreReadinessFacts): PhaseClosureReadiness {
  const code = !facts.gateSatisfied ? 'FORMAL_GATE_DOCUMENT_REQUIRED'
    : !facts.verifiedFormalReturn ? 'FORMAL_RETURN_EVIDENCE_REQUIRED'
    : facts.meetingBlockerCode ? facts.meetingBlockerCode
    : !facts.authoritativeMeeting ? 'FORMAL_MEETING_REQUIRED'
    : facts.authoritativeMeeting.status !== 'held' ? 'FORMAL_MEETING_NOT_HELD'
    : !facts.verifiedFinalReport ? 'FORMAL_FINAL_REPORT_REQUIRED'
    : facts.closureInProgress ? 'FORMAL_CLOSURE_IN_PROGRESS'
    : null;
  return { ready: code === null, blockerCode: code, blockerMessage: code ? READINESS_BLOCKER_MESSAGES[code] : null };
}

function formalBlocker(facts: ClosureFacts): string | null {
  return formalCoreReadiness(facts.formal ?? { verifiedFormalReturn: false, authoritativeMeeting: null }).blockerCode;
}

/** M5 - payment validated, every evaluation of the M4 documents validated
 *  (none: nothing to check). */
function deepEvaluationBlocker(facts: ClosureFacts): string | null {
  if (facts.paymentStatus !== 'validated') return 'PAYMENT_NOT_VALIDATED';
  if (!facts.m4EvaluationVerdicts.every((verdict) => verdict === 'validated')) return 'DOCUMENTS_NOT_ALL_VALIDATED';
  return null;
}

/** Not available through these synchronous facts. M6: the current site
 *  inspection is obsolete and auto-closes on the verdict until Inspection
 *  V2 replaces it. M7 never reaches this table: its readiness is the
 *  delivery view's (assertPhaseReadyForClosure below). */
const deferred = (): string => 'PHASE_CLOSURE_NOT_SUPPORTED';

const BLOCKER_BY_PHASE: Record<string, (facts: ClosureFacts) => string | null> = {
  M3: preliminaryBlocker,
  M4: formalBlocker,
  M5: deepEvaluationBlocker,
  M6: deferred,
  M7: deferred,
};

/** The phase's readiness refusal code, or null when ready. Pure. */
export function closureBlocker(phaseCode: string, facts: ClosureFacts): string | null {
  return (Object.hasOwn(BLOCKER_BY_PHASE, phaseCode) ? BLOCKER_BY_PHASE[phaseCode] : deferred)(facts);
}

/** WORKFLOW-FOUNDATION-1B - the French wording of every readiness refusal,
 *  one place for the error responses and the read model's blocker. */
export const READINESS_BLOCKER_MESSAGES: Record<string, string> = {
  FORMAL_GATE_DOCUMENT_REQUIRED: 'Le formulaire DN-AIR-R2-3-F-E-010 obligatoire doit être déposé avec son document courant.',
  FORMAL_RETURN_EVIDENCE_REQUIRED: 'Le retour signé du formulaire DN-AIR-R2-3-F-E-010 doit être enregistré avec son document.',
  FORMAL_FINAL_REPORT_REQUIRED: 'Le CR final de la réunion formelle est requis après le retour signé du postulant.',
  FORMAL_MEETING_REQUIRED: 'Une réunion formelle faisant autorité est requise.',
  FORMAL_MEETING_NOT_HELD: 'La réunion formelle doit avoir été tenue.',
  FORMAL_MEETING_RECOVERY_REQUIRED: 'Les tentatives de réunion formelle nécessitent une sélection explicite de la réunion faisant autorité.',
  FORMAL_CLOSURE_IN_PROGRESS: 'Un courrier de clôture formelle est déjà en cours.',
  ORIENTATION_NOT_HELD:'La réunion d’orientation doit être tenue.',
  ORIENTATION_FINAL_REPORT_REQUIRED:'Le CR final d’orientation signé par les deux parties est requis.',
  PRE_EVALUATION_DN_RETURN_REQUIRED:'Le retour de l’annotation Directeur DN sur la pré-évaluation est requis.',
  TEAM_PROPOSAL_REQUIRED:'La proposition d’équipe et de numéro est requise.',
  PROPOSAL_DOCUMENT_REQUIRED:'Le formulaire complété par la DN est requis.',
  CI_VALIDATION_REQUIRED:'La validation après consultation CI est requise.',
  SECOND_DG_RETURN_REQUIRED:'Le second retour DG est requis.',
  LEGAL_DECISION_REQUIRED:'La Decision juridique doit être téléversée.',
  FINAL_TEAM_REQUIRED:'L’équipe définitive et le numéro validé sont requis.',
  PRELIMINARY_MEETING_NOT_HELD:'La réunion préliminaire doit avoir été tenue.',
  PRELIMINARY_FINAL_REPORT_REQUIRED: 'Le CR final de la réunion préliminaire est requis.',
  MEETING_NOT_RESOLVED:
    "La réunion doit d'abord être résolue (tenue, absence, ou dossier annulé) avant de clôturer la phase.",
  DECLARATION_NOT_SUBMITTED:
    "Le postulant doit d'abord retourner sa déclaration de pré-évaluation remplie avant de clôturer la phase.",
  PRELIMINARY_DG_RETURN_REQUIRED:
    "La déclaration de pré-évaluation doit d'abord revenir signée/visée par la DG (circuit courrier) avant de clôturer la phase.",
  LETTER_NOT_TRANSMITTED: "La lettre de demande formelle doit d'abord être transmise à la DN avant de clôturer.",
  DOCUMENTS_INCOMPLETE: 'Les 11 documents doivent tous être soumis avant de clôturer la phase.',
  PAYMENT_NOT_VALIDATED: 'Le paiement doit être validé avant de clôturer la phase.',
  DOCUMENTS_NOT_ALL_VALIDATED: 'Tous les documents doivent être validés avant de clôturer la phase.',
  PHASE_CLOSURE_NOT_SUPPORTED: "La clôture par courrier n'est pas encore disponible pour cette phase.",
  // INSPECTION-V2H-H2B - M7 closure courrier readiness (H2A facts).
  EXTERNAL_COMPLETION_NOT_CONFIRMED: 'Une confirmation administrative active est requise.',
  EXTERNAL_COMPLETION_M7_EXISTS: 'La phase M7 existe déjà.',
  ...M7_READINESS_MESSAGES,
};

export function readinessOf(phaseCode: string, facts: ClosureFacts): PhaseClosureReadiness {
  const code = closureBlocker(phaseCode, facts);
  return code === null
    ? { ready: true, blockerCode: null, blockerMessage: null }
    : { ready: false, blockerCode: code, blockerMessage: READINESS_BLOCKER_MESSAGES[code] };
}

const NO_FACTS: ClosureFacts = {
  meetings: [],
  declarationFileUrl: null,
  preEvaluationCircuitStatus: null,
  letterCircuitStatus: null,
  formalDocuments: [],
  paymentStatus: null,
  m4EvaluationVerdicts: [],
};

async function circuitStatus(executor: DbExecutor, requestId: number, entityType: 'pre_evaluation' | 'formal_request_letter') {
  const [circuit] = await executor
    .select({ status: dgCircuitDocuments.status })
    .from(dgCircuitDocuments)
    .where(and(eq(dgCircuitDocuments.entityType, entityType), eq(dgCircuitDocuments.requestId, requestId)));
  return circuit?.status ?? null;
}

const phaseMeetings = (executor: DbExecutor, phaseId: number) =>
  executor.select({ status: meetings.status, scheduledAt: meetings.scheduledAt }).from(meetings).where(eq(meetings.phaseId, phaseId));

/** One phase's facts, read on `executor` (inside the caller's transaction). */
export async function loadClosureFacts(executor: DbExecutor, phase: ClosurePhase): Promise<ClosureFacts> {
  if (phase.phaseCode === 'M3') {
    return {
      ...NO_FACTS,
      preliminary:await loadPreliminaryArtifacts(phase.requestId,executor),
    };
  }
  if (phase.phaseCode === 'M4') {
    const authority = await loadAuthoritativeFormalMeeting(executor, phase.id);
    return {
      ...NO_FACTS,
      formal: {
        gateSatisfied: await hasFormalGateDocument(executor, phase.requestId),
        verifiedFormalReturn: await hasVerifiedFormalGateReturn(executor, phase.requestId),
        authoritativeMeeting: authority.meeting,
        meetingBlockerCode: authority.blockerCode,
        verifiedFinalReport: authority.meeting ? await hasVerifiedFormalMeetingReports(executor, authority.meeting) : false,
      },
      meetings: await phaseMeetings(executor, phase.id),
      letterCircuitStatus: await circuitStatus(executor, phase.requestId, 'formal_request_letter'),
      formalDocuments: await executor
        .select({ status: formalRequestDocuments.status })
        .from(formalRequestDocuments)
        .where(eq(formalRequestDocuments.phaseId, phase.id)),
    };
  }
  if (phase.phaseCode === 'M5') {
    const [payment] = await executor.select({ status: payments.status }).from(payments).where(eq(payments.phaseId, phase.id));
    const verdicts = await executor
      .select({ verdict: documentEvaluations.verdict })
      .from(documentEvaluations)
      .innerJoin(formalRequestDocuments, eq(formalRequestDocuments.id, documentEvaluations.formalRequestDocumentId))
      .innerJoin(phases, eq(phases.id, formalRequestDocuments.phaseId))
      .where(and(eq(phases.requestId, phase.requestId), inArray(phases.phaseCode, ['M4'])));
    return { ...NO_FACTS, paymentStatus: payment?.status ?? null, m4EvaluationVerdicts: verdicts.map((row) => row.verdict) };
  }
  return NO_FACTS;
}

/** The phase's readiness rule, by phase code; precise error codes kept. */
export async function assertPhaseReadyForClosure(executor: DbExecutor, phase: ClosurePhase): Promise<void> {
  // INSPECTION-V2H-H2B - M7: H2A readiness (certificate archived with a valid
  // scan, every « Approbation documentaire » decision and letter) and, since
  // ANO-09, the recorded handover; never the synchronous facts below.
  if (phase.phaseCode === 'M7') {
    const readiness = await getM7ClosureReadiness(executor, phase.requestId);
    if (!readiness.ready) throw new Error(readiness.blockers[0].code);
    return;
  }
  const code = phase.phaseCode === 'M6' && await resolveInspectionManagementMode(phase.id, executor) === 'external'
    ? await externalClosureBlocker(executor, phase)
    : closureBlocker(phase.phaseCode, await loadClosureFacts(executor, phase));
  if (code) throw new Error(code);
}

/** The same rule as a read: ready, or the refusal with its wording. */
export async function phaseClosureReadiness(executor: DbExecutor, phase: ClosurePhase): Promise<PhaseClosureReadiness> {
  if (phase.phaseCode === 'M7') {
    const readiness = await getM7ClosureReadiness(executor, phase.requestId);
    const code = readiness.ready ? null : readiness.blockers[0].code;
    return { ready: readiness.ready, blockerCode: code, blockerMessage: code ? READINESS_BLOCKER_MESSAGES[code] : null };
  }
  if (phase.phaseCode === 'M6' && await resolveInspectionManagementMode(phase.id, executor) === 'external') {
    const code = await externalClosureBlocker(executor, phase);
    return { ready: !code, blockerCode: code, blockerMessage: code === 'DOSSIER_CLOSED' ? 'Le dossier est clôturé.' : code ? READINESS_BLOCKER_MESSAGES[code] : null };
  }
  return readinessOf(phase.phaseCode, await loadClosureFacts(executor, phase));
}

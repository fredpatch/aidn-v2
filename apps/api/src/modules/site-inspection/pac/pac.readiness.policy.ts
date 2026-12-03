import type { PacReviewDecision } from './pac.policy.js';

/** E3 - the authoritative PAC aggregate. Pure: callers gather the facts (read
 *  model without locks, mutation guards under their transaction locks) and
 *  every consumer reuses this single evaluation. */

export interface PacReadinessFncFacts {
  fncId: number;
  /** Highest revision only. Older revisions never participate. */
  latest: { reviewDecision: PacReviewDecision | null; evidenceValid: boolean } | null;
}

export type PacReadinessBlocker =
  | `pac_missing:${number}`
  | `pac_awaiting_review:${number}`
  | `pac_revision_requested:${number}`
  | `pac_document_invalid:${number}`;

export interface PacAggregateDecision {
  accepted: boolean;
  fncCount: number;
  acceptedCount: number;
  blockers: PacReadinessBlocker[];
}

function blockerOf(fnc: PacReadinessFncFacts): PacReadinessBlocker | null {
  const latest = fnc.latest;
  if (!latest) return `pac_missing:${fnc.fncId}`;
  // Broken evidence outranks any decision: an accepted PAC whose PDF no longer
  // passes integrity is not an accepted PAC.
  if (!latest.evidenceValid) return `pac_document_invalid:${fnc.fncId}`;
  if (latest.reviewDecision === null) return `pac_awaiting_review:${fnc.fncId}`;
  if (latest.reviewDecision === 'revision_requested') return `pac_revision_requested:${fnc.fncId}`;
  return null;
}

/** Zero FNC requires no PAC. Otherwise every FNC needs its latest submission
 *  accepted with valid evidence. Blockers are ordered by FNC id. */
export function areAllRequiredPacsAccepted(fncs: readonly PacReadinessFncFacts[]): PacAggregateDecision {
  const ordered = [...fncs].sort((a, b) => a.fncId - b.fncId);
  const blockers = ordered.map(blockerOf).filter((value): value is PacReadinessBlocker => value !== null);
  return { accepted: blockers.length === 0, fncCount: ordered.length, acceptedCount: ordered.length - blockers.length, blockers };
}

export interface M6ClosureWorkflowFacts {
  resultCompleted: boolean;
  resultIntegrityValid: boolean;
  pacs: PacAggregateDecision;
}

/** Eligibility to ENTER the future FB-24 closure workflow. It never closes M6,
 *  never opens M7 and never authorizes the generic closure courrier. */
export function isM6ReadyForClosureWorkflow(facts: M6ClosureWorkflowFacts): boolean {
  return facts.resultCompleted && facts.resultIntegrityValid && facts.pacs.accepted;
}

export interface PacReadinessView {
  fncCount: number;
  acceptedCount: number;
  allRequiredPacsAccepted: boolean;
  blockers: PacReadinessBlocker[];
  readyForClosureWorkflow: boolean;
}

export function toPacReadinessView(facts: M6ClosureWorkflowFacts): PacReadinessView {
  return {
    fncCount: facts.pacs.fncCount,
    acceptedCount: facts.pacs.acceptedCount,
    allRequiredPacsAccepted: facts.pacs.accepted,
    blockers: facts.pacs.blockers,
    readyForClosureWorkflow: isM6ReadyForClosureWorkflow(facts),
  };
}

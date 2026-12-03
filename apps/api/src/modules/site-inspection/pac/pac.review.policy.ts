import { z } from 'zod';
import type { PacReviewDecision } from './pac.policy.js';

const reason = z.string().transform(value => value.trim().replace(/\s+/g, ' ')).pipe(z.string().min(1).max(2000));
const commandSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('accepted') }).strict(),
  z.object({ decision: z.literal('revision_requested'), reason }).strict(),
]);

export type NormalizedPacReviewCommand =
  | { decision: 'accepted'; reason: null }
  | { decision: 'revision_requested'; reason: string };

export interface PacReviewPolicyFacts {
  actorUserId: number;
  activeFinalTeamMember: boolean;
  dossierOpen: boolean;
  phaseCode: string;
  phaseStatus: string;
  hasM7: boolean;
  resultCompleted: boolean;
  resultIntegrityValid: boolean;
  targetEvidenceValid: boolean;
  targetSubmissionId: number | null;
  currentSubmissionId: number | null;
  targetReviewDecision: PacReviewDecision | null;
  targetReviewReason: string | null;
  targetReviewedByUserId: number | null;
}

export type PacReviewPolicyOutcome =
  | { kind: 'apply' }
  | { kind: 'replay' }
  | { kind: 'deny'; code: string };

export function parsePacReviewCommand(input: unknown): NormalizedPacReviewCommand {
  const parsed = commandSchema.safeParse(input);
  if (!parsed.success) throw new Error('PAC_REVIEW_INPUT_INVALID');
  return parsed.data.decision === 'accepted' ? { decision: 'accepted', reason: null } : parsed.data;
}

export function decidePacReview(facts: PacReviewPolicyFacts, command: NormalizedPacReviewCommand): PacReviewPolicyOutcome {
  if (!facts.activeFinalTeamMember) return { kind: 'deny', code: 'PAC_REVIEW_TEAM_MEMBERSHIP_REQUIRED' };
  if (!facts.dossierOpen) return { kind: 'deny', code: 'PAC_REVIEW_DOSSIER_CLOSED' };
  if (facts.phaseCode !== 'M6' || facts.phaseStatus !== 'open') return { kind: 'deny', code: 'PAC_REVIEW_PHASE_NOT_OPEN' };
  if (facts.hasM7) return { kind: 'deny', code: 'PAC_REVIEW_M7_EXISTS' };
  if (!facts.resultCompleted) return { kind: 'deny', code: 'PAC_REVIEW_RESULT_NOT_COMPLETED' };
  if (!facts.resultIntegrityValid) return { kind: 'deny', code: 'PAC_REVIEW_RESULT_INTEGRITY_BROKEN' };
  if (facts.targetSubmissionId === null) return { kind: 'deny', code: 'PAC_REVIEW_SUBMISSION_NOT_FOUND' };
  if (facts.targetSubmissionId !== facts.currentSubmissionId) return { kind: 'deny', code: 'PAC_REVIEW_SUBMISSION_STALE' };
  if (!facts.targetEvidenceValid) return { kind: 'deny', code: 'PAC_REVIEW_DOCUMENT_INVALID' };
  if (facts.targetReviewDecision !== null) {
    const exact = facts.targetReviewedByUserId === facts.actorUserId
      && facts.targetReviewDecision === command.decision
      && facts.targetReviewReason === command.reason;
    return exact ? { kind: 'replay' } : { kind: 'deny', code: 'PAC_REVIEW_ALREADY_REVIEWED' };
  }
  return { kind: 'apply' };
}

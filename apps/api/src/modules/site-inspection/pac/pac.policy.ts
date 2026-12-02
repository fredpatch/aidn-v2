import { z } from 'zod';

export type PacReviewDecision = 'accepted' | 'revision_requested';
export type PacState = 'awaiting_submission' | 'submitted' | 'revision_requested' | 'accepted';

export function derivePacState(latest: { reviewDecision: PacReviewDecision | null } | null): PacState {
  if (!latest) return 'awaiting_submission';
  return latest.reviewDecision ?? 'submitted';
}

const positiveId = z.number().int().positive().safe();
const pacSubmissionSchema = z.object({
  uploadAssetId: positiveId,
  clientSubmissionId: z.string().uuid(),
  expectedCurrentSubmissionId: positiveId.nullable(),
}).strict();

export type PacSubmissionInput = z.infer<typeof pacSubmissionSchema>;

export function parsePacSubmissionInput(input: unknown): PacSubmissionInput {
  const parsed = pacSubmissionSchema.safeParse(input);
  if (!parsed.success) throw new Error('PAC_SUBMISSION_INPUT_INVALID');
  return parsed.data;
}

import { z } from 'zod';
import { isDossierClosed } from '../../requests/dossier-open.js';
import type { ResultEvidenceStage } from './result-evidence.types.js';

export interface ResultEvidenceMutationFacts {
  dossierStatus: string;
  phaseCode: string;
  phaseStatus: string;
  hasM7: boolean;
  managedInspection: boolean;
  packageExists: boolean;
  packageCoherent: boolean;
  visitStatus: string | undefined;
  member: boolean;
  completedAt: Date | null;
}

export function decideResultEvidenceMutation(facts: ResultEvidenceMutationFacts): string | null {
  if (isDossierClosed(facts.dossierStatus)) return 'DOSSIER_CLOSED';
  if (facts.phaseCode !== 'M6') return 'RESULT_EVIDENCE_PHASE_NOT_FOUND';
  if (facts.phaseStatus !== 'open') return 'RESULT_EVIDENCE_PHASE_NOT_OPEN';
  if (facts.hasM7) return 'RESULT_EVIDENCE_PHASE_PASSED';
  if (!facts.managedInspection) return 'RESULT_EVIDENCE_MANAGED_INSPECTION_REQUIRED';
  if (!facts.packageExists) return 'RESULT_EVIDENCE_PACKAGE_REQUIRED';
  if (!facts.packageCoherent) return 'RESULT_EVIDENCE_PACKAGE_INTEGRITY_CONFLICT';
  if (facts.visitStatus !== 'held') return 'RESULT_EVIDENCE_VISIT_NOT_HELD';
  if (!facts.member) return 'INSPECTION_TEAM_MEMBERSHIP_REQUIRED';
  if (facts.completedAt !== null) return 'RESULT_EVIDENCE_PACKAGE_COMPLETED';
  return null;
}

export function deriveResultEvidenceState(hasSupervisionReport: boolean, fncDocuments: boolean[]): ResultEvidenceStage {
  if (hasSupervisionReport && fncDocuments.every(Boolean)) return 'result_evidence_ready_for_closure_cr';
  if (hasSupervisionReport || fncDocuments.length > 0) return 'result_evidence_in_progress';
  return 'awaiting_result_evidence';
}

const positiveId = z.number().int().positive().safe();
const revision = z.number().int().min(0).safe();
const expectedDocumentVersionId = positiveId.nullable();
const reference = z.string().trim().min(1).max(100).nullable().optional()
  .transform(value => value === undefined ? undefined : value);
const description = z.string().trim().min(1).max(4000);

const supervisionSchema = z.object({
  uploadAssetId: positiveId,
  expectedRevision: revision,
  expectedDocumentVersionId,
}).strict();

const createFncSchema = z.object({
  clientCreationId: z.string().uuid(),
  businessReference: reference,
  description,
  uploadAssetId: positiveId.optional(),
  expectedRevision: revision,
}).strict();

const updateFncSchema = z.object({
  businessReference: reference,
  description,
  expectedRevision: revision,
}).strict();

const fncDocumentSchema = supervisionSchema;

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new Error('RESULT_EVIDENCE_INPUT_INVALID');
  return parsed.data;
}

export type SupervisionInput = z.infer<typeof supervisionSchema>;
export type CreateFncInput = z.infer<typeof createFncSchema>;
export type UpdateFncInput = z.infer<typeof updateFncSchema>;
export type FncDocumentInput = z.infer<typeof fncDocumentSchema>;

export const parseSupervisionInput = (input: unknown): SupervisionInput => parse(supervisionSchema, input);
export const parseCreateFncInput = (input: unknown): CreateFncInput => parse(createFncSchema, input);
export const parseUpdateFncInput = (input: unknown): UpdateFncInput => parse(updateFncSchema, input);
export const parseFncDocumentInput = (input: unknown): FncDocumentInput => parse(fncDocumentSchema, input);

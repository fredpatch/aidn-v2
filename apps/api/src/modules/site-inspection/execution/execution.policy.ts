import { z } from 'zod';
import { isDossierClosed } from '../../requests/dossier-open.js';
export interface InspectionExecutionFacts {
  dossierStatus: string; phaseCode: string; phaseStatus: string; hasM7: boolean; paymentValidated: boolean;
  member: boolean; currentPlanCount: number; hasPlanHistory: boolean; planConfirmedByOwner: boolean;
  documentValid: boolean; exactVisit: boolean; visitStatus?: string; packageExists: boolean;
}
export function decideInspectionExecution(f: InspectionExecutionFacts): string | null {
  if (isDossierClosed(f.dossierStatus)) return 'DOSSIER_CLOSED';
  if (f.phaseCode !== 'M6') return 'PHASE_NOT_FOUND';
  if (f.phaseStatus !== 'open') return 'PHASE_ALREADY_CLOSED';
  if (f.hasM7) return 'AUDIT_PLAN_PHASE_PASSED';
  if (!f.member) return 'INSPECTION_TEAM_MEMBERSHIP_REQUIRED';
  if (!f.paymentValidated) return 'SITE_VISIT_PAYMENT_NOT_VALIDATED';
  if (f.currentPlanCount !== 1) return f.hasPlanHistory ? 'AUDIT_PLAN_INTEGRITY_CONFLICT' : 'AUDIT_PLAN_REQUIRED';
  if (!f.planConfirmedByOwner) return 'AUDIT_PLAN_CONFIRMATION_REQUIRED';
  if (!f.documentValid) return 'AUDIT_PLAN_EVIDENCE_REQUIRED';
  if (!f.exactVisit) return 'AUDIT_PLAN_VISIT_INTEGRITY_CONFLICT';
  if (f.packageExists) return 'INSPECTION_EXECUTION_CONFLICT';
  if (f.visitStatus !== 'scheduled') return 'MEETING_NOT_SCHEDULED';
  return null;
}
const inputSchema = z.object({ expectedPlanId: z.number().int().positive().safe(), expectedDocumentVersionId: z.number().int().positive().safe(), performedAt: z.string().datetime({ offset: true }).optional() }).strict();
export type InspectionExecutionInput = z.infer<typeof inputSchema>;
export function parseInspectionExecutionInput(input: unknown): InspectionExecutionInput {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new Error('INSPECTION_EXECUTION_INPUT_INVALID');
  return parsed.data;
}
export function resolvePerformedAt(input: string | undefined, now: Date): Date {
  if (input === undefined) return new Date(now);
  if (!z.string().datetime({ offset: true }).safeParse(input).success) throw new Error('INSPECTION_PERFORMED_AT_INVALID');
  const date = new Date(input);
  if (!Number.isFinite(date.getTime()) || date.getTime() > now.getTime()) throw new Error('INSPECTION_PERFORMED_AT_INVALID');
  return date;
}

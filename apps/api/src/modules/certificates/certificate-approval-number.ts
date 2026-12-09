/** ANO-05 - the certificate's agreement number.
 *
 *  For a dossier with a finalized team, dossier_teams.approval_number (validated
 *  at LEGAL-DECISION-1 finalization, immutable afterwards) is the authoritative
 *  number: the certificate view, PDF generation and printing use it, and a
 *  certificate write may not diverge from it. Legacy dossiers without a final
 *  team keep the manual certificates.approval_reference_number. A stored value
 *  that differs from the authoritative one is reported, never overwritten.
 *  organisations.original_approval_number is a different concept, never used. */
import { eq } from 'drizzle-orm';
import type { DbExecutor } from '../../shared/db/index.js';
import { dossierTeams } from '../../shared/db/schema.js';

export const APPROVAL_REFERENCE_MAX_LENGTH = 100;

export interface ApprovalNumberMismatch {
  storedApprovalReferenceNumber: string;
  authoritativeApprovalNumber: string;
}

export interface ApprovalNumberState {
  /** dossier_teams.approval_number, or null for a legacy dossier. */
  authoritativeApprovalNumber: string | null;
  /** What the certificate carries: the authoritative number when it exists. */
  effectiveApprovalNumber: string | null;
  /** A stored certificate value that differs from the authoritative one. */
  approvalNumberMismatch: ApprovalNumberMismatch | null;
}

export async function loadAuthoritativeApprovalNumber(executor: DbExecutor, requestId: number): Promise<string | null> {
  const [team] = await executor
    .select({ approvalNumber: dossierTeams.approvalNumber })
    .from(dossierTeams)
    .where(eq(dossierTeams.requestId, requestId));
  const value = team?.approvalNumber.trim();
  return value ? value : null;
}

export function resolveApprovalNumber(authoritative: string | null, stored: string | null): ApprovalNumberState {
  const storedValue = stored?.trim() ? stored.trim() : null;
  if (authoritative === null) {
    return { authoritativeApprovalNumber: null, effectiveApprovalNumber: storedValue, approvalNumberMismatch: null };
  }
  return {
    authoritativeApprovalNumber: authoritative,
    effectiveApprovalNumber: authoritative,
    approvalNumberMismatch: storedValue !== null && storedValue !== authoritative
      ? { storedApprovalReferenceNumber: stored as string, authoritativeApprovalNumber: authoritative }
      : null,
  };
}

/** The value to persist for a fields update, or undefined when the field is
 *  absent. Throws APPROVAL_REFERENCE_NUMBER_INVALID for a non-string, blank or
 *  over-long value, and APPROVAL_NUMBER_AUTHORITATIVE for a value that differs
 *  from the dossier's authoritative number. */
export function decideApprovalReferenceWrite(input: unknown, authoritative: string | null): string | undefined {
  if (input === undefined) return undefined;
  if (typeof input !== 'string') throw new Error('APPROVAL_REFERENCE_NUMBER_INVALID');
  const value = input.trim();
  if (!value || value.length > APPROVAL_REFERENCE_MAX_LENGTH) throw new Error('APPROVAL_REFERENCE_NUMBER_INVALID');
  if (authoritative !== null && value !== authoritative) throw new Error('APPROVAL_NUMBER_AUTHORITATIVE');
  return value;
}

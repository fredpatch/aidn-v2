/** INSPECTION-V2H-H1 - M7 certificate lifecycle, pure rules.
 *
 *  The order is unchanged from Sprint 6: in_preparation -> printed -> signed
 *  -> archived -> notified -> collected, one step at a time. A command whose
 *  target is the certificate's current status is an exact replay: it writes
 *  nothing and returns the current state. Every other move is refused. */

export const CERTIFICATE_LIFECYCLE = ['in_preparation', 'printed', 'signed', 'archived', 'notified', 'collected'] as const;
export type CertificateLifecycleStatus = (typeof CERTIFICATE_LIFECYCLE)[number];
export type CertificateTransitionTarget = Exclude<CertificateLifecycleStatus, 'in_preparation'>;

/** 'apply' = the next step; 'replay' = already there. Throws
 *  INVALID_STATUS_TRANSITION for a jump, a step back or an unknown status. */
export function decideCertificateTransition(current: string, target: CertificateTransitionTarget): 'apply' | 'replay' {
  if (current === target) return 'replay';
  const from = CERTIFICATE_LIFECYCLE.indexOf(current as CertificateLifecycleStatus);
  const to = CERTIFICATE_LIFECYCLE.indexOf(target);
  if (from < 0 || to !== from + 1) throw new Error('INVALID_STATUS_TRANSITION');
  return 'apply';
}

/** Content (fields, type) and the generated PDF are frozen once printed: the
 *  printed paper, then its signed scan, are the certificate. */
export function isCertificateContentEditable(status: string): boolean {
  return status === 'in_preparation';
}

/** A collected certificate is coherent in two shapes (ANO-09):
 *  - M7 still open (closedAt null) on a dossier not completed: handed over,
 *    the closure courrier is still to come;
 *  - M7 closed (closedAt set) and the dossier completed: the closure circuit
 *    ended it, or a historical dossier closed on the handover.
 *  Anything else is reported, never repaired. */
export function isCoherentCollection(facts: {
  certificateStatus: string;
  collectedAt: Date | null;
  phaseStatus: string | null;
  phaseClosedAt: Date | null;
  requestStatus: string;
}): boolean {
  if (facts.certificateStatus !== 'collected' || facts.collectedAt === null) return false;
  if (facts.phaseStatus === 'open') return facts.phaseClosedAt === null && facts.requestStatus !== 'completed';
  return facts.phaseStatus === 'closed' && facts.phaseClosedAt !== null && facts.requestStatus === 'completed';
}

/** The certificate fields a generated PDF is rendered from. Compared under
 *  the lock so a PDF rendered from a stale read is never committed. */
export function certificateRenderSnapshot(row: {
  status: string;
  certificateType: string;
  approvalReferenceNumber: string | null;
  expiresAt: Date | null;
  initialIssueDate: Date | null;
  currentIssueDate: Date | null;
  dgFullNameOverride: string | null;
  scopeDetails: unknown;
}): string {
  return JSON.stringify([
    row.status,
    row.certificateType,
    row.approvalReferenceNumber,
    row.expiresAt?.toISOString() ?? null,
    row.initialIssueDate?.toISOString() ?? null,
    row.currentIssueDate?.toISOString() ?? null,
    row.dgFullNameOverride,
    row.scopeDetails ?? null,
  ]);
}

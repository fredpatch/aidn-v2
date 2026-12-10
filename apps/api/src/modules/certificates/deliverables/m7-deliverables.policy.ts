/** INSPECTION-V2H-H2A - M7 « Approbation documentaire », pure rules.
 *
 *  Eight ANAC outgoing letters, returned to the applicant during M7. The four
 *  personnel letters follow Form 010 §7 (« Ces personnels doivent faire
 *  l'objet d'acceptation par l'ANAC »); the workshop's « Responsable SGS » is
 *  Form 010's « responsable SECURITE », one role. Letters are keyed by role or
 *  document, never by person. The Quality Manual pair shares one decision
 *  (integrated into the MPM or not); the capability list has its own. */
import { M7_DELIVERABLE_TYPES } from '../../../shared/db/schema.js';

export { M7_DELIVERABLE_TYPES };
export type M7DeliverableType = (typeof M7_DELIVERABLE_TYPES)[number];
export type M7Applicability = 'required' | 'not_applicable';

export const M7_DELIVERABLE_LABELS: Record<M7DeliverableType, string> = {
  responsible_manager_acceptance: 'Courrier d’acceptation du Dirigeant responsable',
  maintenance_manager_acceptance: 'Courrier d’acceptation du Responsable entretien',
  sms_manager_acceptance: 'Courrier d’acceptation du Responsable SGS',
  quality_manager_acceptance: 'Courrier d’acceptation du Responsable qualité',
  mpm_acceptance: 'Courrier d’acceptation du MPM',
  quality_manual_acceptance: 'Courrier d’acceptation du Manuel Qualité',
  quality_manual_approval: 'Courrier d’approbation du Manuel Qualité',
  capability_list_approval: 'Courrier d’approbation de la liste des capacités',
};

export const ALWAYS_REQUIRED_DELIVERABLES: readonly M7DeliverableType[] = [
  'responsible_manager_acceptance',
  'maintenance_manager_acceptance',
  'sms_manager_acceptance',
  'quality_manager_acceptance',
  'mpm_acceptance',
];

/** One business question per subject: « intégré au MPM ? ». */
export const M7_APPLICABILITY_SUBJECTS = {
  quality_manual: ['quality_manual_acceptance', 'quality_manual_approval'],
  capability_list: ['capability_list_approval'],
} as const satisfies Record<string, readonly M7DeliverableType[]>;
export type M7ApplicabilitySubject = keyof typeof M7_APPLICABILITY_SUBJECTS;

export const M7_APPLICABILITY_REASON_MAX_LENGTH = 1000;

export function isM7DeliverableType(value: unknown): value is M7DeliverableType {
  return typeof value === 'string' && (M7_DELIVERABLE_TYPES as readonly string[]).includes(value);
}

export function isM7ApplicabilitySubject(value: unknown): value is M7ApplicabilitySubject {
  return typeof value === 'string' && Object.hasOwn(M7_APPLICABILITY_SUBJECTS, value);
}

/** Initial applicability: required for the five unconditional letters, a
 *  pending decision (null) for the conditional ones. */
export function initialApplicability(type: M7DeliverableType): M7Applicability | null {
  return ALWAYS_REQUIRED_DELIVERABLES.includes(type) ? 'required' : null;
}

/** Body of the applicability command: integrated into the MPM -> not
 *  applicable, with a trimmed reason; separate -> required, no reason. */
export function parseApplicabilityInput(body: unknown): { integratedInMpm: boolean; reason: string | null } {
  const raw = (body ?? {}) as { integratedInMpm?: unknown; reason?: unknown };
  if (typeof raw.integratedInMpm !== 'boolean') throw new Error('M7_APPLICABILITY_INVALID');
  if (!raw.integratedInMpm) return { integratedInMpm: false, reason: null };
  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : '';
  if (!reason) throw new Error('M7_APPLICABILITY_REASON_REQUIRED');
  if (reason.length > M7_APPLICABILITY_REASON_MAX_LENGTH) throw new Error('M7_APPLICABILITY_REASON_TOO_LONG');
  return { integratedInMpm: true, reason };
}

export interface DeliverableFacts {
  deliverableType: M7DeliverableType;
  applicability: M7Applicability | null;
  applicabilityReason: string | null;
  hasDocument: boolean;
  finalized: boolean;
}

/** The workflow is mutable only on an open dossier whose M7 is open and has
 *  no closure courrier yet (H2B deposits it; H2A only reads the fact). */
export interface M7MutabilityFacts {
  dossierOpen: boolean;
  phaseOpen: boolean;
  closureCircuitActive: boolean;
}

export function mutabilityBlocker(facts: M7MutabilityFacts): string | null {
  if (!facts.dossierOpen) return 'DOSSIER_CLOSED';
  if (!facts.phaseOpen) return 'M7_PHASE_NOT_OPEN';
  if (facts.closureCircuitActive) return 'M7_DELIVERABLES_FROZEN';
  return null;
}

/** 'replay' = the rows already carry this decision. */
export function decideApplicability(
  rows: readonly DeliverableFacts[],
  decision: { integratedInMpm: boolean; reason: string | null }
): 'apply' | 'replay' {
  const target: M7Applicability = decision.integratedInMpm ? 'not_applicable' : 'required';
  if (rows.some((row) => row.finalized)) throw new Error('M7_DELIVERABLE_FINALIZED');
  if (rows.every((row) => row.applicability === target && row.applicabilityReason === decision.reason)) return 'replay';
  return 'apply';
}

export function decideUpload(row: DeliverableFacts): void {
  if (row.finalized) throw new Error('M7_DELIVERABLE_FINALIZED');
  if (row.applicability === null) throw new Error('M7_DELIVERABLE_APPLICABILITY_PENDING');
  if (row.applicability === 'not_applicable') throw new Error('M7_DELIVERABLE_NOT_APPLICABLE');
}

/** 'replay' = already finalized (validated and returned). */
export function decideFinalize(row: DeliverableFacts, currentFileValid: boolean): 'apply' | 'replay' {
  if (row.finalized) return 'replay';
  if (row.applicability === null) throw new Error('M7_DELIVERABLE_APPLICABILITY_PENDING');
  if (row.applicability === 'not_applicable') throw new Error('M7_DELIVERABLE_NOT_APPLICABLE');
  if (!row.hasDocument) throw new Error('M7_DELIVERABLE_DOCUMENT_REQUIRED');
  if (!currentFileValid) throw new Error('M7_DELIVERABLE_FILE_INVALID');
  return 'apply';
}

// ── Readiness: invitation, then closure courrier ────────────────────────────
//
// ANO-09 - the validated order is: certificate archived + documentary
// approval finalized -> invitation -> physical handover -> closure courrier
// -> DG circuit -> signed return, which closes M7 and completes the dossier.
// One pure rule (delivery readiness) gates the invitation; the closure
// courrier needs the same rule plus the recorded handover.

export type M7ReadinessBlockerCode =
  | 'M7_NOT_OPEN'
  | 'M7_PAYMENT_NOT_VALIDATED'
  | 'M7_CERTIFICATE_NOT_ARCHIVED'
  | 'M7_CERTIFICATE_SCAN_INVALID'
  | 'M7_CERTIFICATE_NOT_COLLECTED'
  | 'M7_DELIVERABLE_APPLICABILITY_PENDING'
  | 'M7_DELIVERABLE_NOT_FINALIZED'
  | 'M7_DELIVERABLE_FILE_INVALID';

export interface M7ReadinessBlocker {
  code: M7ReadinessBlockerCode;
  deliverableTypes?: M7DeliverableType[];
}

export interface M7ReadinessFacts {
  dossierOpen: boolean;
  phaseOpen: boolean;
  paymentValidated: boolean;
  certificateStatus: string | null;
  /** Recorded handover (closure readiness only). */
  certificateCollectedAt: Date | null;
  /** The signed scan is the certificate's current document and a valid PDF. */
  certificateScanValid: boolean;
  /** Every deliverable row; missing rows count as pending. */
  deliverables: ReadonlyArray<DeliverableFacts & { currentFileValid: boolean }>;
}

export const M7_READINESS_MESSAGES: Record<M7ReadinessBlockerCode, string> = {
  M7_NOT_OPEN: 'Le dossier et la phase de délivrance doivent être ouverts.',
  M7_PAYMENT_NOT_VALIDATED: 'Le paiement de délivrance doit être validé.',
  M7_CERTIFICATE_NOT_ARCHIVED: 'Le certificat signé doit être archivé.',
  M7_CERTIFICATE_SCAN_INVALID: 'Le scan du certificat signé est manquant ou illisible.',
  M7_CERTIFICATE_NOT_COLLECTED: 'Le certificat doit avoir été remis au postulant avant le dépôt du courrier de clôture.',
  M7_DELIVERABLE_APPLICABILITY_PENDING: 'L’applicabilité des courriers conditionnels doit être décidée.',
  M7_DELIVERABLE_NOT_FINALIZED: 'Chaque courrier requis doit être validé et retourné au postulant.',
  M7_DELIVERABLE_FILE_INVALID: 'Un courrier retourné est manquant ou illisible.',
};

/** The certificate lifecycle has reached « archived » (the signed scan is
 *  archived); the invitation and the handover come after it. */
const ARCHIVED_OR_LATER: readonly string[] = ['archived', 'notified', 'collected'];

export interface M7Readiness {
  ready: boolean;
  blockers: M7ReadinessBlocker[];
}

/** Pre-closure delivery readiness, the invitation gate: open M7 and dossier,
 *  payment validated, certificate archived (or later) with a valid signed
 *  scan, every required letter finalized and intact. No closure courrier is
 *  involved. */
export function m7DeliveryReadiness(facts: M7ReadinessFacts): M7Readiness {
  const blockers: M7ReadinessBlocker[] = [];
  if (!facts.dossierOpen || !facts.phaseOpen) blockers.push({ code: 'M7_NOT_OPEN' });
  if (!facts.paymentValidated) blockers.push({ code: 'M7_PAYMENT_NOT_VALIDATED' });
  if (!facts.certificateStatus || !ARCHIVED_OR_LATER.includes(facts.certificateStatus)) blockers.push({ code: 'M7_CERTIFICATE_NOT_ARCHIVED' });
  else if (!facts.certificateScanValid) blockers.push({ code: 'M7_CERTIFICATE_SCAN_INVALID' });

  const byType = new Map(facts.deliverables.map((row) => [row.deliverableType, row]));
  const pending: M7DeliverableType[] = [];
  const notFinalized: M7DeliverableType[] = [];
  const invalid: M7DeliverableType[] = [];
  for (const type of M7_DELIVERABLE_TYPES) {
    const row = byType.get(type);
    const applicability = row ? row.applicability : initialApplicability(type);
    if (applicability === null) { pending.push(type); continue; }
    if (applicability === 'not_applicable') continue;
    if (!row?.finalized) notFinalized.push(type);
    else if (!row.currentFileValid) invalid.push(type);
  }
  if (pending.length) blockers.push({ code: 'M7_DELIVERABLE_APPLICABILITY_PENDING', deliverableTypes: pending });
  if (notFinalized.length) blockers.push({ code: 'M7_DELIVERABLE_NOT_FINALIZED', deliverableTypes: notFinalized });
  if (invalid.length) blockers.push({ code: 'M7_DELIVERABLE_FILE_INVALID', deliverableTypes: invalid });
  return { ready: blockers.length === 0, blockers };
}

/** Ready for the M7 closure courrier: delivery readiness and the certificate
 *  physically handed over (status collected, collectedAt recorded). */
export function m7ClosureReadiness(facts: M7ReadinessFacts): M7Readiness {
  const blockers = [...m7DeliveryReadiness(facts).blockers];
  if (facts.certificateStatus !== 'collected' || !facts.certificateCollectedAt) blockers.push({ code: 'M7_CERTIFICATE_NOT_COLLECTED' });
  return { ready: blockers.length === 0, blockers };
}

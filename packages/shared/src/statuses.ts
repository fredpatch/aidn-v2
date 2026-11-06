/**
 * Status enums locked during the feasibility study
 * (see project/modules-feasibility.md and technical/cross-cutting-patterns.md).
 * Kept here so apps/api, apps/admin and apps/portal share one source of truth.
 */

/** Pattern "Circuit DG" (M1) - mirrors the DB enum dg_circuit_status. */
export const REQUEST_STATUSES = ['submitted', 'in_signature_circuit', 'signed', 'pending_review'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** Pattern "Reunion / Visite" (M3, M4, M6) */
export const MEETING_TYPES = ['orientation', 'preliminary', 'formal', 'site_visit'] as const;
export type MeetingType = (typeof MEETING_TYPES)[number];
export const MEETING_TYPE_LABELS: Record<MeetingType, string> = {
  orientation: 'Réunion d’orientation', preliminary: 'Réunion préliminaire', formal: 'Réunion formelle', site_visit: 'Visite sur site',
};
export const MEETING_STATUSES = [
  'scheduled',
  'held',
  'no_show',
  'rescheduled',
  'file_cancelled',
] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

/** SESSION1-MEET-1 - applicant confirmation of an M3/M4 meeting, kept apart
 *  from the lifecycle status above. M6 site visits are `not_required`. */
export const MEETING_CONFIRMATION_STATUSES = [
  'awaiting_applicant',
  'awaiting_dn',
  'confirmed',
  'not_required',
] as const;
export type MeetingConfirmationStatus = (typeof MEETING_CONFIRMATION_STATUSES)[number];

export const MEETING_CONFIRMATION_STATUS_LABELS: Record<MeetingConfirmationStatus, string> = {
  awaiting_applicant: 'En attente du postulant',
  awaiting_dn: 'Contre-proposition du postulant',
  confirmed: 'Confirmé',
  not_required: 'Sans confirmation',
};

/** SESSION1-MEET-1 - one row of meeting_negotiation_events per business step. */
export const MEETING_NEGOTIATION_EVENT_KINDS = [
  'dn_proposed',
  'applicant_confirmed',
  'applicant_alternate_proposed',
  'dn_alternate_accepted',
  'dn_alternate_refused',
  'dn_confirmed_on_behalf',
  'dn_rescheduled',
] as const;
export type MeetingNegotiationEventKind = (typeof MEETING_NEGOTIATION_EVENT_KINDS)[number];

export const MEETING_NEGOTIATION_EVENT_LABELS: Record<MeetingNegotiationEventKind, string> = {
  dn_proposed: 'Rendez-vous proposé par la DN',
  applicant_confirmed: 'Rendez-vous confirmé par le postulant',
  applicant_alternate_proposed: 'Nouvelle date proposée par le postulant',
  dn_alternate_accepted: 'Date proposée acceptée par la DN',
  dn_alternate_refused: 'Date proposée refusée par la DN',
  dn_confirmed_on_behalf: 'Confirmé par la DN au nom du postulant',
  dn_rescheduled: 'Rendez-vous replanifié par la DN',
};

/** M3/M4 - blank template forms DN makes available for applicants */
export const DOCUMENT_TEMPLATE_KEYS = [
  'preliminary_evaluation_declaration',
  'dn_air_r2_3_f_e_010',
  'dn_air_r2_3_f_e_011',
  'dn_air_r2_3_f_e_012',
] as const;
export type DocumentTemplateKey = (typeof DOCUMENT_TEMPLATE_KEYS)[number];

/** M5 - per-document evaluation verdict */
export const DOCUMENT_VERDICTS = ['validated', 'rejected', 'needs_correction'] as const;
export type DocumentVerdict = (typeof DOCUMENT_VERDICTS)[number];

/** M6 - R3 site inspection verdict, submitted in one action with a note */
export const INSPECTION_VERDICTS = [
  'compliant',
  'non_compliant',
  'compliant_with_reserves',
] as const;
export type InspectionVerdict = (typeof INSPECTION_VERDICTS)[number];

/** M7 - certificate lifecycle; the phase stays open through this entire cycle
 *  because time-to-deliver is the tracked KPI (see cross-cutting-patterns.md #3) */
export const CERTIFICATE_STATUSES = [
  'in_preparation',
  'printed',
  'signed',
  'archived',
  'notified',
  'collected',
] as const;
export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number];

/** M9 - payment proof lifecycle (M5/M6/M7), mirrors the DB enum payment_proof_status.
 *  Rejection can end in a terminal dossier rejection, which releases the
 *  "one active request" rule (M1). */
export const PAYMENT_PROOF_STATUSES = [
  'awaiting_invoice',
  'awaiting_proof',
  'pending_validation',
  'validated',
  'rejected',
] as const;
export type PaymentProofStatus = (typeof PAYMENT_PROOF_STATUSES)[number];

export const DOSSIER_TERMINAL_STATUSES = ['rejected'] as const;
export type DossierTerminalStatus = (typeof DOSSIER_TERMINAL_STATUSES)[number];

/** M13 - internal roles; multi-role per user is allowed */
export const INTERNAL_ROLES = [
  'reception',
  'assistant_dg',
  'assistant_dn',
  'assistant_dj',
  'dn_agent',
  'dn_supervisor',
  'r3_agent',
  's5_agent',
  'SU',
] as const;
export type InternalRole = (typeof INTERNAL_ROLES)[number];

/** Business (métier) role names, validated in DN Session 1. The technical keys
 *  r3_agent / s5_agent are kept for storage and routing only: they are shown
 *  as Agent CI / Agent Finance. Single source for admin, API and reports. */
export const INTERNAL_ROLE_LABELS: Record<InternalRole, string> = {
  reception: 'Réception',
  assistant_dg: 'Assistant DG',
  assistant_dn: 'Assistante DN',
  assistant_dj: 'Assistante DJ',
  dn_agent: 'Agent DN',
  dn_supervisor: 'Superviseur DN',
  r3_agent: 'Agent CI',
  s5_agent: 'Agent Finance',
  SU: 'Super Admin',
};

/** Functional area / service of each role. */
export const INTERNAL_ROLE_GROUP_LABELS: Record<InternalRole, string> = {
  reception: 'Réception',
  assistant_dg: 'Circuit DG',
  assistant_dn: 'DN',
  assistant_dj: 'Direction Juridique',
  dn_agent: 'DN',
  dn_supervisor: 'DN',
  r3_agent: 'Cellule Inspection',
  s5_agent: 'Finance',
  SU: 'Admin',
};

/** Label for a role key coming from the API; unknown keys fall back to the key. */
export function internalRoleLabel(role: string): string {
  return (INTERNAL_ROLE_LABELS as Record<string, string>)[role] ?? role;
}

export function internalRoleGroupLabel(role: string): string {
  return (INTERNAL_ROLE_GROUP_LABELS as Record<string, string>)[role] ?? role;
}

/** AUTH - default system parameter keys and fallback values, used when a row
 *  is missing from system_parameters (should not normally happen once seeded) */
export const DEFAULT_OTP_EXPIRATION_MINUTES = 15;
export const DEFAULT_LOCKOUT_MAX_ATTEMPTS = 5;
export const DEFAULT_LOCKOUT_DURATION_MINUTES = 30;
export const DEFAULT_DG_CIRCUIT_ALERT_DAYS = 3;

/** M13 - applicant contact ordering label; permissions are strictly equal
 *  across contacts of the same organisation - this is a contact-order label
 *  only, never an access-control tier */
export const APPLICANT_CONTACT_ORDER = ['primary', 'secondary', 'tertiary'] as const;
export type ApplicantContactOrder = (typeof APPLICANT_CONTACT_ORDER)[number];

/** M8 - accepted upload formats (deliberately not restricted to PDF/Word) */
export const ACCEPTED_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png',
  'image/jpeg',
] as const;

/** M8 - upload size limit, enforced by the API (multer limits.fileSize) and
 *  pre-checked by the portal. Multer refuses a file of exactly this size, so
 *  the largest accepted file is MAX_UPLOAD_BYTES - 1 (measured, Batch G). */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

import {
  pgTable,
  serial,
  varchar,
  text,
  boolean,
  timestamp,
  integer,
  uuid,
  pgEnum,
  jsonb,
  index,
  uniqueIndex,
  unique,
  primaryKey,
  check,
  foreignKey,
  date,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { FORMAL_DOCUMENT_SLOTS } from '../statuses.js';

// ── Enums ────────────────────────────────────────────────────────────────
// Kept aligned with packages/shared/src/statuses.ts - update both together.

export const internalRoleEnum = pgEnum('internal_role', [
  'reception',
  'assistant_dg',
  'assistant_dn',
  'assistant_dj',
  'dn_agent',
  'dn_supervisor',
  'r3_agent',
  's5_agent',
  'SU',
]);

export const requestTypeEnum = pgEnum('request_type', [
  'recognition',
  'issuance',
  'modification',
  'renewal',
]);

/** Pattern "Circuit DG" - shared by intake (M1) and the M4 official letter */
export const dgCircuitStatusEnum = pgEnum('dg_circuit_status', [
  'submitted',
  'in_signature_circuit',
  'signed',
  'pending_review',
]);

export const dgCircuitEntityTypeEnum = pgEnum('dg_circuit_entity_type', [
  'intake_request',
  'formal_request_letter',
  'pre_evaluation', // M3 - PRELIM-DG-CIRCUIT-1
  'dn_director_annotation', // M1 - SESSION1-M1-1: 2nd physical circuit, Assistante DN <-> Directeur DN
  'pre_evaluation_dn_annotation',
  'pre_evaluation_proposal',
  'formal_request_dn_annotation',
]);

/** Overall dossier status - includes terminal states not part of the DG circuit.
 *  "rejected" and "completed" are the only statuses that release the
 *  "one active request per organisation" rule (see requests table below). */
export const requestStatusEnum = pgEnum('request_status', [
  'submitted',
  'signed',
  'pending_review',
  'in_progress',
  'rejected',
  'completed',
  'cancelled',
]);

export const phaseCodeEnum = pgEnum('phase_code', [
  'M3', // Preliminary
  'M4', // Formal request
  'M5', // In-depth evaluation
  'M6', // Demonstration / inspection
  'M7', // Delivery
]);

export const phaseStatusEnum = pgEnum('phase_status', ['open', 'closed']);
export const legalDecisionStatusEnum = pgEnum('legal_decision_status', ['awaiting_decision', 'decision_uploaded']);
/** WORKFLOW-FOUNDATION-1A - the closure courrier of a phase (phase_closure_circuits). */
export const phaseClosureStatusEnum = pgEnum('phase_closure_status', [
  'submitted',
  'in_signature_circuit',
  'signed_returned',
  'cancelled',
]);

/** Pattern "Reunion / Visite" - shared by M3, M4, M6 */
export const meetingTypeEnum = pgEnum('meeting_type', ['preliminary', 'formal', 'site_visit', 'orientation']);
export const meetingStatusEnum = pgEnum('meeting_status', [
  'scheduled',
  'held',
  'no_show',
  'rescheduled',
  'file_cancelled',
]);

/** SESSION1-MEET-1 - applicant confirmation of an M3/M4 meeting, separate
 *  from the lifecycle status (meetings/meeting-confirmation.ts). */
export const meetingConfirmationStatusEnum = pgEnum('meeting_confirmation_status', [
  'awaiting_applicant',
  'awaiting_dn',
  'confirmed',
  'not_required',
]);
export const meetingNegotiationEventKindEnum = pgEnum('meeting_negotiation_event_kind', [
  'dn_proposed',
  'applicant_confirmed',
  'applicant_alternate_proposed',
  'dn_alternate_accepted',
  'dn_alternate_refused',
  'dn_confirmed_on_behalf',
  'dn_rescheduled',
]);

/** M4 - eleven supporting slots; the official formal letter is separate. */
export const formalDocumentSlotEnum = pgEnum('formal_document_slot', FORMAL_DOCUMENT_SLOTS);

export const documentSubmissionStatusEnum = pgEnum('document_submission_status', [
  'missing',
  'submitted',
]);

/** M5 - per-document evaluation verdict */
export const documentVerdictEnum = pgEnum('document_verdict', [
  'validated',
  'rejected',
  'needs_correction',
]);

/** M6 - R3 site inspection verdict, submitted in one action with a note */
export const inspectionVerdictEnum = pgEnum('inspection_verdict', [
  'compliant',
  'non_compliant',
  'compliant_with_reserves',
]);

/** M9 - payment proof lifecycle, reused by M5/M6/M7 */
export const paymentProofStatusEnum = pgEnum('payment_proof_status', [
  'awaiting_invoice',
  'awaiting_proof',
  'pending_validation',
  'validated',
  'rejected',
]);

export const paymentRejectionActionEnum = pgEnum('payment_rejection_action', [
  'request_new_proof',
  'reject_dossier',
]);

/** M7 - certificate lifecycle; the phase stays open through this entire cycle
 *  because time-to-deliver is the tracked KPI */
export const certificateTypeEnum = pgEnum('certificate_type', ['agreement', 'recognition']);
export const certificateStatusEnum = pgEnum('certificate_status', [
  'in_preparation',
  'printed',
  'signed',
  'archived',
  'notified',
  'collected',
]);

/** INSPECTION-V2H-H2A - M7 « Approbation documentaire »: the ANAC outgoing
 *  acceptance / approval letters returned to the applicant in M7. Keyed by
 *  role or document, never by person (one person in two roles = two letters). */
export const M7_DELIVERABLE_TYPES = [
  'responsible_manager_acceptance',
  'maintenance_manager_acceptance',
  'sms_manager_acceptance',
  'quality_manager_acceptance',
  'mpm_acceptance',
  'quality_manual_acceptance',
  'quality_manual_approval',
  'capability_list_approval',
] as const;
export const m7DeliverableTypeEnum = pgEnum('m7_deliverable_type', M7_DELIVERABLE_TYPES);
/** null on a conditional row = decision pending. */
export const m7DeliverableApplicabilityEnum = pgEnum('m7_deliverable_applicability', ['required', 'not_applicable']);

/** M8 - document version / trash pattern, reused across every upload point */
export const documentOwnerTypeEnum = pgEnum('document_owner_type', [
  'dg_circuit_document',
  'formal_request_document',
  'preliminary_evaluation_form',
  'payment_invoice',
  'payment_proof',
  'document_template',
  'meeting_report',
  'phase_closure_document',
  'certificate_document', // M7 - generated filled certificate (HTML-rendered PDF)
  'report', // M12 - generated analytics report (STORAGE-0A asset registration)
  'meeting_report_signed', // SESSION1-MEET-2 - applicant's signed return of a meeting CR
  'legal_decision', // LEGAL-DECISION-1 - staff-only official Decision
  'orientation_report_final',
  'dossier_team_proposal',
  'inspection_audit_plan',
  'inspection_supervision_report',
  'inspection_fnc',
  'inspection_fnc_pac',
  'inspection_closure_meeting_cr',
  'inspection_closure_meeting_cr_signed',
  // INSPECTION-V2F - FB-24 official M6 closure courrier and its DG-signed return.
  'inspection_m6_closure_courrier',
  'inspection_m6_closure_courrier_signed',
  // INSPECTION-V2H-H2A - M7 outgoing acceptance / approval letter (ownerId = m7_document_deliverables.id).
  'm7_document_deliverable',
]);

/** M3/M4 - blank template forms DN makes available for applicants to download
 *  and fill (distinct from formal_request_documents, which are the
 *  applicant's *filled-in* submissions). One active file per key at a time;
 *  history is versioned via document_versions like every other upload point.
 *  Extensible - add a value here whenever a new blank form needs hosting. */
export const documentTemplateKeyEnum = pgEnum('document_template_key', [
  'preliminary_evaluation_declaration', // M3
  'dn_air_r2_3_f_e_010', // M4 - demande d'agrement d'OMA
  'dn_air_r2_3_f_e_011', // M4 - etat de conformite
  'dn_air_r2_3_f_e_012', // M4 - acceptation du personnel d'encadrement
]);

/** M13 - applicant account request review flow (public registration) */
export const accountRequestStatusEnum = pgEnum('account_request_status', [
  'pending',
  'approved',
  'rejected',
]);

/** M13 - contact ordering label only; permissions are strictly equal across
 *  contacts of the same organisation, never an access-control tier */
export const applicantContactOrderEnum = pgEnum('applicant_contact_order', [
  'primary',
  'secondary',
  'tertiary',
]);

/** M11 - notification recipient/channel */
export const notificationRecipientTypeEnum = pgEnum('notification_recipient_type', [
  'applicant',
  'internal',
]);
export const notificationChannelEnum = pgEnum('notification_channel', ['in_app', 'email']);

/** M12 - report generation and AI-assisted analysis review */
export const reportFormatEnum = pgEnum('report_format', ['pdf', 'excel']);
export const reportTriggerEnum = pgEnum('report_trigger', ['monthly_auto', 'on_demand']);
export const aiAnalysisStatusEnum = pgEnum('ai_analysis_status', [
  'not_applicable',
  'unreviewed',
  'reviewed',
  'rejected',
]);
export const uploadSourceAppEnum = pgEnum('upload_source_app', [
  'admin',
  'portal',
  'api',
  'unknown',
]);

// ── M13 - Internal users & roles ────────────────────────────────────────────
/** Mirrors SICOT's login model: employee code as login identifier, OTP-based
 *  first login, bcrypt password thereafter, failed-attempt lockout. */
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  employeeCode: varchar('employee_code', { length: 20 }).notNull().unique(),
  fullName: varchar('full_name', { length: 200 }).notNull(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  // Nullable: unset until the user completes first login via OTP.
  passwordHash: varchar('password_hash', { length: 255 }),
  otpHash: varchar('otp_hash', { length: 255 }),
  otpExpiresAt: timestamp('otp_expires_at'),
  firstLogin: boolean('first_login').notNull().default(true),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until'),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

/** Mirrors SICOT's parametres table: admin-configurable values (OTP expiry,
 *  lockout policy, default alert thresholds) instead of hardcoded constants. */
export const parameterTypeEnum = pgEnum('parameter_type', ['integer', 'boolean', 'text']);

export const systemParameters = pgTable('system_parameters', {
  id: serial('id').primaryKey(),
  key: varchar('key', { length: 100 }).notNull().unique(),
  value: text('value').notNull(),
  type: parameterTypeEnum('type').notNull(),
  module: varchar('module', { length: 20 }).notNull(), // M1, M13, AUTH...
  description: text('description'),
  updatedBy: integer('updated_by').references(() => users.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

/** Join table so a user can hold more than one internal role at once */
export const userRoles = pgTable(
  'user_roles',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    role: internalRoleEnum('role').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('user_roles_user_role_idx').on(t.userId, t.role)]
);

// ── M13 - Organisations & applicant accounts ────────────────────────────────
export const organisations = pgTable(
  'organisations',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    normalizedName: varchar('normalized_name', { length: 255 }).notNull(),
    legalAddress: text('legal_address').notNull(),
    phone: varchar('phone', { length: 50 }),
    email: varchar('email', { length: 255 }),
    originalApprovalNumber: varchar('original_approval_number', { length: 100 }),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('organisations_normalized_name_idx').on(t.normalizedName)]
);

export const applicants = pgTable(
  'applicants',
  {
    id: serial('id').primaryKey(),
    organisationId: integer('organisation_id')
      .notNull()
      .references(() => organisations.id),
    fullName: varchar('full_name', { length: 200 }).notNull(),
    email: varchar('email', { length: 255 }).notNull().unique(),
    phone: varchar('phone', { length: 50 }),
    passwordHash: varchar('password_hash', { length: 255 }).notNull(),
    contactOrder: applicantContactOrderEnum('contact_order').notNull().default('primary'),
    active: boolean('active').notNull().default(true),
    /** ACCOUNT-V2 - credential/session version, carried by every applicant
     *  JWT: a password reset or change increments it, so every token issued
     *  before stops working (access and refresh). */
    authVersion: integer('auth_version').notNull().default(1),
    /** ACCOUNT-V2 - set by an admin reset (temporary password): the portal
     *  is limited to the password change until the applicant picks one. */
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('applicants_organisation_idx').on(t.organisationId)]
);

/** Public account request flow - see project/modules-feasibility.md M13.
 *  Anti-bot (honeypot + minimum elapsed time) is validated at submission time
 *  and is not persisted here. Partial unique index enforces "one active
 *  (pending) request per contact email" without blocking resubmission after
 *  a past request was approved or rejected. */
export const accountRequests = pgTable(
  'account_requests',
  {
    id: serial('id').primaryKey(),
    organisationNameInput: varchar('organisation_name_input', { length: 255 }).notNull(),
    legalAddress: text('legal_address').notNull(),
    requestedEmail: varchar('requested_email', { length: 255 }).notNull(),
    phone: varchar('phone', { length: 50 }),
    originalApprovalNumber: varchar('original_approval_number', { length: 100 }),
    contactFullName: varchar('contact_full_name', { length: 200 }).notNull(),
    contactEmail: varchar('contact_email', { length: 255 }).notNull(),
    contactPhone: varchar('contact_phone', { length: 50 }),
    passwordHash: varchar('password_hash', { length: 255 }).notNull(),
    matchedOrganisationId: integer('matched_organisation_id').references(() => organisations.id),
    status: accountRequestStatusEnum('status').notNull().default('pending'),
    rejectionReason: text('rejection_reason'),
    reviewedBy: integer('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at'),
    formStartedAt: timestamp('form_started_at').notNull(),
    submittedAt: timestamp('submitted_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('account_requests_pending_contact_email_idx')
      .on(t.contactEmail)
      .where(sql`${t.status} = 'pending'`),
  ]
);

// ── M1 - Requests (dossiers) ────────────────────────────────────────────────
/** "One active request per organisation" rule: enforced with a partial unique
 *  index on organisationId, active whenever status is NOT in ('rejected',
 *  'completed'). This is the DB-level backstop for the rule locked in M1 -
 *  application code must still check it before insert for a clean error
 *  message, but the constraint is what actually prevents the race. */
export const requests = pgTable(
  'requests',
  {
    id: serial('id').primaryKey(),
    reference: varchar('reference', { length: 30 }).notNull().unique(), // DEM-YYYY-MM-DD-ORGCODE-NN
    applicantId: integer('applicant_id')
      .notNull()
      .references(() => applicants.id),
    organisationId: integer('organisation_id')
      .notNull()
      .references(() => organisations.id),
    requestType: requestTypeEnum('request_type').notNull(),
    message: text('message'),
    status: requestStatusEnum('status').notNull().default('submitted'),
    rejectionReason: text('rejection_reason'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('requests_one_active_per_organisation_idx')
      .on(t.organisationId)
      .where(sql`${t.status} NOT IN ('rejected', 'completed', 'cancelled')`),
    index('requests_status_idx').on(t.status),
  ]
);

/** Pattern "Circuit DG" - reused for the intake request itself and, later,
 *  for the M4 official letter. requestId points at requests.id in both cases;
 *  entityType distinguishes which circuit instance this row represents. */
export const dgCircuitDocuments = pgTable(
  'dg_circuit_documents',
  {
    id: serial('id').primaryKey(),
    entityType: dgCircuitEntityTypeEnum('entity_type').notNull(),
    requestId: integer('request_id')
      .notNull()
      .references(() => requests.id),
    status: dgCircuitStatusEnum('status').notNull().default('submitted'),
    depositedAt: timestamp('deposited_at').notNull().defaultNow(),
    signatureSentAt: timestamp('signature_sent_at'),
    signedAt: timestamp('signed_at'),
    pendingReviewAt: timestamp('pending_review_at'),
    blockedAlertSentAt: timestamp('blocked_alert_sent_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('dg_circuit_documents_entity_idx').on(t.entityType, t.requestId),
    index('dg_circuit_documents_status_idx').on(t.status),
  ]
);

// ── M3-M7 - Phases ───────────────────────────────────────────────────────────
/** TEAM-FOUNDATION-1: proposal and final assignment deliberately have separate
 * storage. LEGAL-DECISION-1 will introduce finalization after legal evidence exists. */
export const dossierTeamProposals = pgTable('dossier_team_proposals', {
  id: serial('id').primaryKey(),
  requestId: integer('request_id').notNull().references(() => requests.id, { onDelete: 'cascade' }),
  proposedApprovalNumber: varchar('proposed_approval_number', { length: 100 }).notNull(),
  proposalDocumentUrl: text('proposal_document_url'),
  ciValidatedAt: timestamp('ci_validated_at'),
  ciValidatedBy: integer('ci_validated_by').references(() => users.id),
  proposedBy: integer('proposed_by').notNull().references(() => users.id),
  proposedAt: timestamp('proposed_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('dossier_team_proposals_request_idx').on(t.requestId),
  uniqueIndex('dossier_team_proposals_id_request_idx').on(t.id, t.requestId),
  check('dossier_team_proposals_number_nonempty', sql`length(btrim(${t.proposedApprovalNumber})) > 0`),
  check('dossier_team_proposals_ci_coherent', sql`(${t.ciValidatedAt} IS NULL) = (${t.ciValidatedBy} IS NULL)`),
]);

export const dossierTeamProposalMembers = pgTable('dossier_team_proposal_members', {
  id: serial('id').primaryKey(),
  proposalId: integer('proposal_id').notNull().references(() => dossierTeamProposals.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('dossier_team_proposal_members_proposal_user_idx').on(t.proposalId, t.userId),
  index('dossier_team_proposal_members_user_idx').on(t.userId),
]);

export const dossierTeams = pgTable('dossier_teams', {
  id: serial('id').primaryKey(),
  requestId: integer('request_id').notNull().references(() => requests.id, { onDelete: 'cascade' }),
  approvalNumber: varchar('approval_number', { length: 100 }).notNull(),
  finalizedBy: integer('finalized_by').notNull().references(() => users.id),
  finalizedAt: timestamp('finalized_at').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('dossier_teams_request_idx').on(t.requestId),
  // Numbering semantics are unvalidated: intentionally no global uniqueness.
  check('dossier_teams_number_nonempty', sql`length(btrim(${t.approvalNumber})) > 0`),
]);

export const dossierTeamMembers = pgTable('dossier_team_members', {
  id: serial('id').primaryKey(),
  teamId: integer('team_id').notNull().references(() => dossierTeams.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('dossier_team_members_team_user_idx').on(t.teamId, t.userId),
  index('dossier_team_members_user_idx').on(t.userId),
]);

/** Internal opening only; Preliminary V2 must first check CI and DG return.
 * The composite FK prevents attaching a Decision to another dossier's proposal. */
export const legalDecisionTasks = pgTable('legal_decision_tasks', {
  id: serial('id').primaryKey(),
  requestId: integer('request_id').notNull().references(() => requests.id, { onDelete: 'cascade' }),
  proposalId: integer('proposal_id').notNull(),
  sourceDgCircuitId: integer('source_dg_circuit_id').references(() => dgCircuitDocuments.id, { onDelete: 'set null' }),
  status: legalDecisionStatusEnum('status').notNull().default('awaiting_decision'),
  openedAt: timestamp('opened_at').notNull().defaultNow(),
  openedBy: integer('opened_by').notNull().references(() => users.id),
  decisionDocumentUrl: text('decision_document_url'),
  decisionUploadedAt: timestamp('decision_uploaded_at'),
  decisionUploadedBy: integer('decision_uploaded_by').references(() => users.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('legal_decision_tasks_request_idx').on(t.requestId),
  index('legal_decision_tasks_proposal_idx').on(t.proposalId),
  index('legal_decision_tasks_status_opened_idx').on(t.status, t.openedAt),
  foreignKey({ columns: [t.proposalId, t.requestId], foreignColumns: [dossierTeamProposals.id, dossierTeamProposals.requestId], name: 'legal_decision_tasks_proposal_request_fk' }).onDelete('cascade'),
  check('legal_decision_tasks_upload_consistent', sql`(
    ${t.status} = 'awaiting_decision' AND ${t.decisionDocumentUrl} IS NULL AND ${t.decisionUploadedAt} IS NULL AND ${t.decisionUploadedBy} IS NULL
  ) OR (
    ${t.status} = 'decision_uploaded' AND ${t.decisionDocumentUrl} IS NOT NULL AND length(btrim(${t.decisionDocumentUrl})) > 0
    AND ${t.decisionUploadedAt} IS NOT NULL AND ${t.decisionUploadedBy} IS NOT NULL
  )`),
]);

export const phases = pgTable(
  'phases',
  {
    id: serial('id').primaryKey(),
    requestId: integer('request_id')
      .notNull()
      .references(() => requests.id),
    phaseCode: phaseCodeEnum('phase_code').notNull(),
    status: phaseStatusEnum('status').notNull().default('open'),
    openedAt: timestamp('opened_at').notNull().defaultNow(),
    closedAt: timestamp('closed_at'),
    closureDocumentUrl: text('closure_document_url'),
    closureNote: text('closure_note'),
  },
  (t) => [
    uniqueIndex('phases_request_phase_idx').on(t.requestId, t.phaseCode),
    index('phases_status_idx').on(t.status),
    // Target of phase_closure_circuits' (phase_id, request_id) foreign key.
    uniqueIndex('phases_id_request_idx').on(t.id, t.requestId),
    uniqueIndex('phases_id_code_idx').on(t.id, t.phaseCode),
  ]
);

export const inspectionExternalTracking = pgTable('inspection_external_tracking', {
  phaseId: integer('phase_id').primaryKey(),
  phaseCode: phaseCodeEnum('phase_code').notNull().default('M6'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  externalReference: text('external_reference'),
  externalCompletedOn: date('external_completed_on'),
  confirmedAt: timestamp('confirmed_at'),
  confirmedByUserId: integer('confirmed_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  confirmationNote: text('confirmation_note'),
}, t => [
  foreignKey({ name: 'inspection_external_tracking_phase_fk', columns: [t.phaseId, t.phaseCode], foreignColumns: [phases.id, phases.phaseCode] }).onDelete('restrict'),
  check('inspection_external_tracking_m6_chk', sql`${t.phaseCode} = 'M6'`),
  check('inspection_external_tracking_confirmation_pair_chk', sql`(${t.confirmedAt} IS NULL) = (${t.confirmedByUserId} IS NULL)`),
  check('inspection_external_tracking_unconfirmed_chk', sql`${t.confirmedAt} IS NOT NULL OR (${t.externalReference} IS NULL AND ${t.externalCompletedOn} IS NULL AND ${t.confirmationNote} IS NULL)`),
]);

/** WORKFLOW-FOUNDATION-1A - the mandatory closure courrier of a phase: a
 *  phase stays open until its courrier has gone through the DG signature
 *  circuit and the signed return is uploaded. At most one per phase; its
 *  request is the phase's own (composite foreign key). Business readiness is
 *  computed (phase-closure/phase-closure.policy.ts), never stored here. Both
 *  documents are versions of the phase_closure_document owner (id = phase). */
export const phaseClosureCircuits = pgTable(
  'phase_closure_circuits',
  {
    id: serial('id').primaryKey(),
    phaseId: integer('phase_id')
      .notNull()
      .references(() => phases.id),
    requestId: integer('request_id')
      .notNull()
      .references(() => requests.id),
    status: phaseClosureStatusEnum('status').notNull().default('submitted'),
    draftDocumentUrl: text('draft_document_url').notNull(),
    submittedAt: timestamp('submitted_at').notNull().defaultNow(),
    signatureSentAt: timestamp('signature_sent_at'),
    signedAt: timestamp('signed_at'),
    signedDocumentUrl: text('signed_document_url'),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('phase_closure_circuits_phase_idx').on(t.phaseId).where(sql`${t.status} <> 'cancelled'`),
    // INSPECTION-V2F - target of inspection_m6_closures' (circuit, phase) foreign key.
    uniqueIndex('phase_closure_circuits_id_phase_idx').on(t.id, t.phaseId),
    index('phase_closure_circuits_request_idx').on(t.requestId),
    index('phase_closure_circuits_status_idx').on(t.status),
    foreignKey({
      name: 'phase_closure_circuits_phase_request_fk',
      columns: [t.phaseId, t.requestId],
      foreignColumns: [phases.id, phases.requestId],
    }),
    check(
      'phase_closure_circuits_status_coherent_chk',
      sql`(${t.status} = 'cancelled' OR (${t.signatureSentAt} IS NOT NULL) = (${t.status} IN ('in_signature_circuit', 'signed_returned')))
        AND (${t.signedAt} IS NOT NULL) = (${t.status} = 'signed_returned')
        AND (${t.signedDocumentUrl} IS NOT NULL) = (${t.status} = 'signed_returned')`
    ),
  ]
);

/** Pattern "Reunion / Visite" - M3 preliminary meeting, M4 formal meeting,
 *  M6 site visit. Hard-conflict rule (M10): the same DN agent cannot hold two
 *  active planned meetings at the exact same scheduledAt - enforced with a
 *  partial unique index on scheduled rows. Held/no-show/cancelled/rescheduled
 *  meetings remain historical records and no longer occupy the agenda. */
export const meetings = pgTable(
  'meetings',
  {
    id: serial('id').primaryKey(),
    phaseId: integer('phase_id')
      .notNull()
      .references(() => phases.id),
    meetingType: meetingTypeEnum('meeting_type').notNull(),
    dnAgentId: integer('dn_agent_id')
      .notNull()
      .references(() => users.id),
    scheduledAt: timestamp('scheduled_at').notNull(),
    location: text('location'), // used for site_visit, null otherwise
    status: meetingStatusEnum('status').notNull().default('scheduled'),
    ticketDocumentUrl: text('ticket_document_url'),
    // Optional compte-rendu, attachable only once the meeting is "held" -
    // never required, DN sends it if/when they want to.
    crDocumentUrl: text('cr_document_url'),
    crUploadedAt: timestamp('cr_uploaded_at'),
    // SESSION1-MEET-2 - the applicant's signed return of that CR (current file;
    // history in document_versions, owner type meeting_report_signed). The DN
    // CR above can no longer be replaced once this is set.
    signedCrDocumentUrl: text('signed_cr_document_url'),
    signedCrUploadedAt: timestamp('signed_cr_uploaded_at'),
    finalCrDocumentUrl: text('final_cr_document_url'),
    finalCrUploadedAt: timestamp('final_cr_uploaded_at'),
    finalCrUploadedBy: integer('final_cr_uploaded_by').references(() => users.id),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    // SESSION1-MEET-1 - no DB default on purpose: every insert states it
    // (initialConfirmationStatus / accepted alternate), see migration 0009.
    confirmationStatus: meetingConfirmationStatusEnum('confirmation_status').notNull(),
    /** Pending applicant counter-proposal - set only while awaiting_dn. */
    alternateScheduledAt: timestamp('alternate_scheduled_at'),
    alternateRemark: text('alternate_remark'),
    /** Set only while confirmed. Legacy rows: created_at (technical proxy). */
    confirmedAt: timestamp('confirmed_at'),
  },
  (t) => [
    // Every scheduled row reserves the agent's slot, confirmed or not.
    uniqueIndex('meetings_dn_agent_slot_idx')
      .on(t.dnAgentId, t.scheduledAt)
      .where(sql`${t.status} = 'scheduled'`),
    index('meetings_phase_idx').on(t.phaseId),
    unique('meetings_id_phase_key').on(t.id, t.phaseId),
    check(
      'meetings_alternate_coherent_chk',
      sql`(${t.confirmationStatus} = 'awaiting_dn') = (${t.alternateScheduledAt} IS NOT NULL AND ${t.alternateRemark} IS NOT NULL) AND (${t.alternateScheduledAt} IS NULL) = (${t.alternateRemark} IS NULL)`
    ),
    check('meetings_confirmed_at_chk', sql`(${t.confirmationStatus} = 'confirmed') = (${t.confirmedAt} IS NOT NULL)`),
    check(
      'meetings_type_confirmation_chk',
      sql`(${t.meetingType} = 'site_visit') = (${t.confirmationStatus} = 'not_required')`
    ),
    // SESSION1-MEET-2 - a signed copy has its date, answers an existing DN CR,
    // and only exists on M3/M4. The "held" rule stays in the service.
    check(
      'meetings_signed_cr_coherent_chk',
      sql`(${t.signedCrDocumentUrl} IS NULL) = (${t.signedCrUploadedAt} IS NULL) AND (${t.signedCrDocumentUrl} IS NULL OR ${t.crDocumentUrl} IS NOT NULL) AND (${t.signedCrDocumentUrl} IS NULL OR ${t.meetingType} IN ('orientation', 'preliminary', 'formal'))`
    ),
    check('meetings_final_cr_coherent', sql`(${t.finalCrDocumentUrl} IS NULL AND ${t.finalCrUploadedAt} IS NULL AND ${t.finalCrUploadedBy} IS NULL) OR (${t.meetingType} IN ('orientation', 'preliminary', 'formal') AND ${t.status} = 'held' AND ${t.finalCrDocumentUrl} IS NOT NULL AND ${t.finalCrUploadedAt} IS NOT NULL AND ${t.finalCrUploadedBy} IS NOT NULL AND (${t.meetingType} = 'orientation' OR (${t.crDocumentUrl} IS NOT NULL AND ${t.signedCrDocumentUrl} IS NOT NULL)))`),
  ]
);

/** SESSION1-MEET-1 - append-only history of an M3/M4 meeting negotiation
 *  (source of truth; the audit log only mirrors it). Written only through
 *  meetings/meeting-negotiation.events.ts. Exactly one actor per row. */
export const meetingNegotiationEvents = pgTable(
  'meeting_negotiation_events',
  {
    id: serial('id').primaryKey(),
    meetingId: integer('meeting_id')
      .notNull()
      .references(() => meetings.id),
    kind: meetingNegotiationEventKindEnum('kind').notNull(),
    slotAt: timestamp('slot_at'),
    remark: text('remark'),
    reason: text('reason'),
    resultingMeetingId: integer('resulting_meeting_id').references(() => meetings.id),
    actorUserId: integer('actor_user_id').references(() => users.id),
    actorApplicantId: integer('actor_applicant_id').references(() => applicants.id),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('meeting_negotiation_events_meeting_created_idx').on(t.meetingId, t.createdAt, t.id),
    check(
      'meeting_negotiation_events_one_actor_chk',
      sql`(${t.actorUserId} IS NULL) <> (${t.actorApplicantId} IS NULL)`
    ),
    check(
      'meeting_negotiation_events_payload_chk',
      sql`CASE ${t.kind}
        WHEN 'dn_proposed' THEN ${t.actorUserId} IS NOT NULL AND ${t.slotAt} IS NOT NULL
        WHEN 'applicant_confirmed' THEN ${t.actorApplicantId} IS NOT NULL
        WHEN 'applicant_alternate_proposed' THEN ${t.actorApplicantId} IS NOT NULL AND ${t.slotAt} IS NOT NULL AND btrim(coalesce(${t.remark}, '')) <> ''
        WHEN 'dn_alternate_accepted' THEN ${t.actorUserId} IS NOT NULL AND ${t.slotAt} IS NOT NULL AND ${t.resultingMeetingId} IS NOT NULL
        WHEN 'dn_alternate_refused' THEN ${t.actorUserId} IS NOT NULL AND ${t.slotAt} IS NOT NULL AND btrim(coalesce(${t.reason}, '')) <> ''
        WHEN 'dn_confirmed_on_behalf' THEN ${t.actorUserId} IS NOT NULL AND btrim(coalesce(${t.remark}, '')) <> ''
        WHEN 'dn_rescheduled' THEN ${t.actorUserId} IS NOT NULL AND ${t.slotAt} IS NOT NULL AND ${t.resultingMeetingId} IS NOT NULL
        ELSE false
      END`
    ),
  ]
);

/** M3/M4 - one active blank template per key. DN (dn_agent/dn_supervisor) or
 *  SU can upload/replace; replacing goes through the M8 version/trash
 *  pattern (document_versions, ownerType='document_template') so history
 *  is preserved the same way as every other document. */
export const documentTemplates = pgTable('document_templates', {
  id: serial('id').primaryKey(),
  key: documentTemplateKeyEnum('key').notNull().unique(),
  label: text('label').notNull(),
  fileUrl: text('file_url'),
  mimeType: varchar('mime_type', { length: 100 }),
  uploadedBy: integer('uploaded_by').references(() => users.id),
  uploadedAt: timestamp('uploaded_at'),
  active: boolean('active').notNull().default(true),
});

// ── M3 - Preliminary evaluation declaration ─────────────────────────────────
export const preliminaryEvaluationForms = pgTable('preliminary_evaluation_forms', {
  id: serial('id').primaryKey(),
  phaseId: integer('phase_id')
    .notNull()
    .references(() => phases.id),
  templateId: integer('template_id').references(() => documentTemplates.id),
  madeAvailableAt: timestamp('made_available_at'),
  returnDeadline: timestamp('return_deadline'), // set dynamically by DN
  submittedFileUrl: text('submitted_file_url'),
  submittedAt: timestamp('submitted_at'),
});

// ── M4 - Formal request documents (10 named items, letter tracked separately
//    via dg_circuit_documents) ────────────────────────────────────────────
export const formalRequestDocuments = pgTable(
  'formal_request_documents',
  {
    id: serial('id').primaryKey(),
    phaseId: integer('phase_id')
      .notNull()
      .references(() => phases.id),
    slot: formalDocumentSlotEnum('slot').notNull(),
    status: documentSubmissionStatusEnum('status').notNull().default('missing'),
    fileUrl: text('file_url'),
    submittedAt: timestamp('submitted_at'),
  },
  (t) => [uniqueIndex('formal_request_documents_phase_slot_idx').on(t.phaseId, t.slot)]
);

// ── M5 - Per-document evaluation (reuses the M4 uploaded files) ────────────
export const documentEvaluations = pgTable(
  'document_evaluations',
  {
    id: serial('id').primaryKey(),
    formalRequestDocumentId: integer('formal_request_document_id')
      .notNull()
      .references(() => formalRequestDocuments.id),
    verdict: documentVerdictEnum('verdict'),
    evaluatedBy: integer('evaluated_by').references(() => users.id),
    evaluatedAt: timestamp('evaluated_at'),
    correctionDeadline: timestamp('correction_deadline'), // dynamic, creates urgency
    resubmittedFileUrl: text('resubmitted_file_url'),
    resubmittedAt: timestamp('resubmitted_at'),
  },
  (t) => [index('document_evaluations_request_document_idx').on(t.formalRequestDocumentId)]
);

// ── M6 - Site inspection (R3 avis, verdict + note in one submission) ───────
export const siteInspections = pgTable('site_inspections', {
  id: serial('id').primaryKey(),
  phaseId: integer('phase_id')
    .notNull()
    .references(() => phases.id),
  meetingId: integer('meeting_id')
    .notNull()
    .references(() => meetings.id),
  r3AgentId: integer('r3_agent_id')
    .notNull()
    .references(() => users.id),
  verdict: inspectionVerdictEnum('verdict').notNull(),
  note: text('note').notNull(),
  submittedAt: timestamp('submitted_at').notNull().defaultNow(),
});

// ── M9 - Payments (reused by M5, M6, M7) ────────────────────────────────────
export const payments = pgTable(
  'payments',
  {
    id: serial('id').primaryKey(),
    phaseId: integer('phase_id')
      .notNull()
      .references(() => phases.id),
    invoiceFileUrl: text('invoice_file_url'),
    invoiceUploadedAt: timestamp('invoice_uploaded_at'),
    proofFileUrl: text('proof_file_url'),
    proofUploadedAt: timestamp('proof_uploaded_at'),
    status: paymentProofStatusEnum('status').notNull().default('awaiting_invoice'),
    validatedBy: integer('validated_by').references(() => users.id),
    validatedAt: timestamp('validated_at'),
    rejectionAction: paymentRejectionActionEnum('rejection_action'),
    rejectionReason: text('rejection_reason'),
  },
  (t) => [uniqueIndex('payments_phase_idx').on(t.phaseId)]
);

// ── M7 - Certificates ────────────────────────────────────────────────────────
export const certificates = pgTable(
  'certificates',
  {
    id: serial('id').primaryKey(),
    requestId: integer('request_id')
      .notNull()
      .references(() => requests.id),
    reference: varchar('reference', { length: 30 }).notNull().unique(), // CERT-YYYY-XXXX
    certificateType: certificateTypeEnum('certificate_type').notNull(),
    typeOverriddenBy: integer('type_overridden_by').references(() => users.id),
    status: certificateStatusEnum('status').notNull().default('in_preparation'),
    // createdAt is the point zero of the time-to-deliver KPI: set at payment validation.
    createdAt: timestamp('created_at').notNull().defaultNow(),
    printedAt: timestamp('printed_at'),
    signedAt: timestamp('signed_at'),
    signedFileUrl: text('signed_file_url'),
    archivedAt: timestamp('archived_at'),
    notifiedAt: timestamp('notified_at'), // time-to-collect KPI starts here
    collectedAt: timestamp('collected_at'), // time-to-collect KPI ends here
    // ── Fields DN enters before generating the filled certificate document.
    // None of this is derived/computed - the approval numbering scheme and
    // validity-period rule aren't defined yet, so DN handles them manually
    // until a real generation pattern is confirmed (see project decisions).
    // Delivery V2 must reconcile this legacy certificate field with the dossier
    // source of truth: dossier_teams.approval_number. No derivation/migration yet.
    approvalReferenceNumber: varchar('approval_reference_number', { length: 100 }),
    expiresAt: timestamp('expires_at'),
    initialIssueDate: timestamp('initial_issue_date'),
    currentIssueDate: timestamp('current_issue_date'),
    // DN override of the default DG name (system_parameters key
    // certificate_dg_full_name) - null means "use the default".
    dgFullNameOverride: text('dg_full_name_override'),
    // "Classe(s) et Qualification(s)" table on the certificate. Fixed shape,
    // NOT a variable-length list - the template always shows exactly these 4
    // categories (locked with Fred: DN doesn't add/remove rows, only fills
    // qualification/limitations text per category, "Nil" when not applicable).
    // Each category has a French qualification, an English translation, and
    // a limitations string - the Class column itself is static template text,
    // not stored here.
    scopeDetails: jsonb('scope_details').$type<{
      aeronefs: { qualification: string; qualificationEn: string; limitations: string };
      moteurs: { qualification: string; qualificationEn: string; limitations: string };
      composants: { qualification: string; qualificationEn: string; limitations: string };
      specialisee: { qualification: string; qualificationEn: string; limitations: string };
    }>(),
  },
  (t) => [
    // K8b - one certificate per request, guaranteed by the database (the
    // app already checks it in validatePayment, serialised by the payment
    // lock since K5). Run db:check:certificates before migration 0004.
    uniqueIndex('certificates_request_id_idx').on(t.requestId),
  ]
);

/** INSPECTION-V2H-H2A - one row per M7 phase and deliverable type (eight
 *  rows, created with M7, or on first DN access for an M7 opened earlier).
 *  The letter itself is a document_versions row of owner
 *  m7_document_deliverable (ownerId = this id); current_document_version_id
 *  pins the version under review / returned. Finalized = validated by the DN
 *  and returned to the applicant, in one step, then frozen. */
export const m7DocumentDeliverables = pgTable('m7_document_deliverables', {
  id: serial('id').primaryKey(),
  phaseId: integer('phase_id').notNull(),
  requestId: integer('request_id').notNull(),
  deliverableType: m7DeliverableTypeEnum('deliverable_type').notNull(),
  applicability: m7DeliverableApplicabilityEnum('applicability'),
  applicabilityReason: text('applicability_reason'),
  applicabilityDecidedByUserId: integer('applicability_decided_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  applicabilityDecidedAt: timestamp('applicability_decided_at'),
  currentDocumentVersionId: integer('current_document_version_id').references(() => documentVersions.id, { onDelete: 'restrict' }),
  finalizedByUserId: integer('finalized_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  finalizedAt: timestamp('finalized_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, t => [
  foreignKey({
    name: 'm7_document_deliverables_phase_request_fk',
    columns: [t.phaseId, t.requestId],
    foreignColumns: [phases.id, phases.requestId],
  }).onDelete('restrict'),
  uniqueIndex('m7_document_deliverables_phase_type_idx').on(t.phaseId, t.deliverableType),
  index('m7_document_deliverables_request_idx').on(t.requestId),
  // The four managers and the MPM are always required.
  check('m7_document_deliverables_always_required_chk', sql`${t.deliverableType} NOT IN ('responsible_manager_acceptance', 'maintenance_manager_acceptance', 'sms_manager_acceptance', 'quality_manager_acceptance', 'mpm_acceptance') OR ${t.applicability} = 'required'`),
  // A reason exists exactly for a not-applicable decision, which always names its author.
  check('m7_document_deliverables_reason_chk', sql`(
    (${t.applicability} IS DISTINCT FROM 'not_applicable' AND ${t.applicabilityReason} IS NULL)
    OR (${t.applicability} = 'not_applicable' AND ${t.applicabilityReason} IS NOT NULL
      AND ${t.applicabilityReason} = btrim(${t.applicabilityReason}) AND ${t.applicabilityReason} ~ '[^[:space:]]'
      AND char_length(${t.applicabilityReason}) <= 1000
      AND ${t.applicabilityDecidedByUserId} IS NOT NULL AND ${t.applicabilityDecidedAt} IS NOT NULL)
  )`),
  check('m7_document_deliverables_decision_pair_chk', sql`(${t.applicabilityDecidedByUserId} IS NULL) = (${t.applicabilityDecidedAt} IS NULL)`),
  // Finalized = validated and returned: a required letter with its document.
  check('m7_document_deliverables_finalized_chk', sql`(
    (${t.finalizedAt} IS NULL AND ${t.finalizedByUserId} IS NULL)
    OR (${t.finalizedAt} IS NOT NULL AND ${t.finalizedByUserId} IS NOT NULL
      AND ${t.applicability} = 'required' AND ${t.currentDocumentVersionId} IS NOT NULL)
  )`),
]);

// ── M8 - Document versions & trash (reused across every upload point) ──────
export const documentVersions = pgTable(
  'document_versions',
  {
    id: serial('id').primaryKey(),
    ownerType: documentOwnerTypeEnum('owner_type').notNull(),
    ownerId: integer('owner_id').notNull(),
    fileUrl: text('file_url').notNull(),
    mimeType: varchar('mime_type', { length: 100 }).notNull(),
    uploadedBy: integer('uploaded_by').references(() => users.id),
    uploadedAt: timestamp('uploaded_at').notNull().defaultNow(),
    isCurrent: boolean('is_current').notNull().default(true),
    trashedAt: timestamp('trashed_at'),
  },
  (t) => [
    index('document_versions_owner_idx').on(t.ownerType, t.ownerId),
    index('document_versions_trashed_idx').on(t.trashedAt),
    // VERSION-CURRENT-DISCIPLINE - authoritative DB guarantee: at most one
    // current row per (owner_type, owner_id), for every owner type, no
    // exceptions. Application code (trashCurrentVersions) is expected to
    // already maintain this; this index is the backstop that makes it a
    // fact reads can rely on instead of a convention that can silently
    // regress.
    uniqueIndex('document_versions_one_current_per_owner')
      .on(t.ownerType, t.ownerId)
      .where(sql`${t.isCurrent} = true`),
  ]
);

/** M6: one immutable transmitted audit-plan version; response and supersession
 * are separate so replacing a plan preserves its original response evidence. */
export const inspectionAuditPlans = pgTable(
  'inspection_audit_plans',
  {
    id: serial('id').primaryKey(),
    phaseId: integer('phase_id').notNull().references(() => phases.id),
    versionNumber: integer('version_number').notNull(),
    documentVersionId: integer('document_version_id').notNull().references(() => documentVersions.id),
    plannedStartAt: timestamp('planned_start_at').notNull(),
    plannedEndAt: timestamp('planned_end_at'),
    location: text('location').notNull(),
    scope: text('scope').notNull(),
    assignedInspectorId: integer('assigned_inspector_id').notNull().references(() => users.id),
    uploadedBy: integer('uploaded_by').notNull().references(() => users.id),
    uploadedAt: timestamp('uploaded_at').notNull().defaultNow(),
    applicantStatus: text('applicant_status')
      .$type<'pending_response' | 'confirmed' | 'revision_requested'>()
      .notNull().default('pending_response'),
    applicantComment: text('applicant_comment'),
    respondedByApplicantId: integer('responded_by_applicant_id').references(() => applicants.id),
    respondedAt: timestamp('responded_at'),
    supersededAt: timestamp('superseded_at'),
    siteVisitId: integer('site_visit_id').references(() => meetings.id),
  },
  (t) => [
    uniqueIndex('inspection_audit_plans_phase_version_idx').on(t.phaseId, t.versionNumber),
    unique('inspection_audit_plans_context_key').on(t.id, t.phaseId, t.siteVisitId),
    uniqueIndex('inspection_audit_plans_one_active_phase_idx').on(t.phaseId)
      .where(sql`${t.supersededAt} IS NULL`),
    uniqueIndex('inspection_audit_plans_document_version_idx').on(t.documentVersionId),
    uniqueIndex('inspection_audit_plans_site_visit_idx').on(t.siteVisitId)
      .where(sql`${t.siteVisitId} IS NOT NULL`),
    check('inspection_audit_plans_version_positive_chk', sql`${t.versionNumber} > 0`),
    check('inspection_audit_plans_period_chk', sql`${t.plannedEndAt} IS NULL OR ${t.plannedEndAt} > ${t.plannedStartAt}`),
    check('inspection_audit_plans_location_chk', sql`${t.location} ~ '[^[:space:]]' AND char_length(${t.location}) <= 500`),
    check('inspection_audit_plans_scope_chk', sql`${t.scope} ~ '[^[:space:]]' AND char_length(${t.scope}) <= 4000`),
    check('inspection_audit_plans_status_chk', sql`${t.applicantStatus} IN ('pending_response', 'confirmed', 'revision_requested')`),
    check('inspection_audit_plans_response_shape_chk', sql`(
      (${t.applicantStatus} = 'pending_response'
        AND ${t.applicantComment} IS NULL AND ${t.respondedByApplicantId} IS NULL
        AND ${t.respondedAt} IS NULL AND ${t.siteVisitId} IS NULL)
      OR (${t.applicantStatus} = 'confirmed'
        AND ${t.applicantComment} IS NULL AND ${t.respondedByApplicantId} IS NOT NULL
        AND ${t.respondedAt} IS NOT NULL AND ${t.siteVisitId} IS NOT NULL)
      OR (${t.applicantStatus} = 'revision_requested'
        AND ${t.applicantComment} IS NOT NULL AND ${t.applicantComment} ~ '[^[:space:]]'
        AND char_length(${t.applicantComment}) <= 2000
        AND ${t.respondedByApplicantId} IS NOT NULL AND ${t.respondedAt} IS NOT NULL
        AND ${t.siteVisitId} IS NULL)
    )`),
  ]
);

// ── M11 - Notifications ─────────────────────────────────────────────────────
/** D1: one genuine performed inspection; no result documents or completeness commands yet. */
export const inspectionResultPackages = pgTable('inspection_result_packages', {
  id: serial('id').primaryKey(),
  phaseId: integer('phase_id').notNull().references(() => phases.id),
  auditPlanId: integer('audit_plan_id').notNull(),
  siteVisitId: integer('site_visit_id').notNull(),
  performedAt: timestamp('performed_at').notNull(),
  revision: integer('revision').notNull().default(0),
  createdByUserId: integer('created_by_user_id').notNull().references(() => users.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  completedAt: timestamp('completed_at'),
  closurePreparedDocumentVersionId: integer('closure_prepared_document_version_id')
    .references(() => documentVersions.id, { onDelete: 'restrict' }),
  closureSignedDocumentVersionId: integer('closure_signed_document_version_id')
    .references(() => documentVersions.id, { onDelete: 'restrict' }),
}, t => [
  uniqueIndex('inspection_result_packages_phase_idx').on(t.phaseId),
  // INSPECTION-V2F - target of inspection_m6_closures' (package, phase) foreign key.
  uniqueIndex('inspection_result_packages_id_phase_idx').on(t.id, t.phaseId),
  uniqueIndex('inspection_result_packages_plan_idx').on(t.auditPlanId),
  uniqueIndex('inspection_result_packages_visit_idx').on(t.siteVisitId),
  foreignKey({ name: 'inspection_result_packages_plan_context_fk', columns: [t.auditPlanId, t.phaseId, t.siteVisitId],
    foreignColumns: [inspectionAuditPlans.id, inspectionAuditPlans.phaseId, inspectionAuditPlans.siteVisitId] }),
  foreignKey({ name: 'inspection_result_packages_visit_context_fk', columns: [t.siteVisitId, t.phaseId],
    foreignColumns: [meetings.id, meetings.phaseId] }),
  check('inspection_result_packages_revision_chk', sql`${t.revision} >= 0`),
  uniqueIndex('inspection_result_packages_closure_prepared_document_idx').on(t.closurePreparedDocumentVersionId),
  uniqueIndex('inspection_result_packages_closure_signed_document_idx').on(t.closureSignedDocumentVersionId),
  check('inspection_result_packages_closure_documents_chk', sql`(
    ${t.closureSignedDocumentVersionId} IS NULL
    OR (${t.closurePreparedDocumentVersionId} IS NOT NULL
      AND ${t.closureSignedDocumentVersionId} <> ${t.closurePreparedDocumentVersionId})
  )`),
]);

/** D2: one stable finding identity per individual FNC form. */
export const inspectionFncs = pgTable('inspection_fncs', {
  id: serial('id').primaryKey(),
  resultPackageId: integer('result_package_id').notNull()
    .references(() => inspectionResultPackages.id, { onDelete: 'restrict' }),
  clientCreationId: uuid('client_creation_id').notNull(),
  businessReference: varchar('business_reference', { length: 100 }),
  description: text('description').notNull(),
  documentVersionId: integer('document_version_id').references(() => documentVersions.id, { onDelete: 'restrict' }),
  createdByUserId: integer('created_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, t => [
  unique('inspection_fncs_package_creation_key').on(t.resultPackageId, t.clientCreationId),
  uniqueIndex('inspection_fncs_document_version_idx').on(t.documentVersionId),
  index('inspection_fncs_package_idx').on(t.resultPackageId),
  check('inspection_fncs_business_reference_chk', sql`${t.businessReference} IS NULL OR (${t.businessReference} = btrim(${t.businessReference}) AND ${t.businessReference} ~ '[^[:space:]]' AND char_length(${t.businessReference}) <= 100)`),
  check('inspection_fncs_description_chk', sql`${t.description} = btrim(${t.description}) AND ${t.description} ~ '[^[:space:]]' AND char_length(${t.description}) <= 4000`),
]);

/** V2E E1: one immutable applicant PAC PDF submission in one FNC-owned chain. */
export const inspectionFncPacSubmissions = pgTable('inspection_fnc_pac_submissions', {
  id: serial('id').primaryKey(),
  fncId: integer('fnc_id').notNull().references(() => inspectionFncs.id, { onDelete: 'restrict' }),
  revisionNumber: integer('revision_number').notNull(),
  clientSubmissionId: uuid('client_submission_id').notNull(),
  documentVersionId: integer('document_version_id').notNull()
    .references(() => documentVersions.id, { onDelete: 'restrict' }),
  submittedByApplicantId: integer('submitted_by_applicant_id').notNull()
    .references(() => applicants.id, { onDelete: 'restrict' }),
  submittedAt: timestamp('submitted_at').notNull().defaultNow(),
  reviewDecision: text('review_decision').$type<'accepted' | 'revision_requested'>(),
  reviewReason: text('review_reason'),
  reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  reviewedAt: timestamp('reviewed_at'),
}, t => [
  unique('inspection_fnc_pac_submissions_fnc_revision_key').on(t.fncId, t.revisionNumber),
  unique('inspection_fnc_pac_submissions_fnc_client_key').on(t.fncId, t.clientSubmissionId),
  uniqueIndex('inspection_fnc_pac_submissions_document_version_idx').on(t.documentVersionId),
  index('inspection_fnc_pac_submissions_fnc_idx').on(t.fncId),
  check('inspection_fnc_pac_submissions_revision_positive_chk', sql`${t.revisionNumber} > 0`),
  check('inspection_fnc_pac_submissions_review_shape_chk', sql`(
    (${t.reviewDecision} IS NULL AND ${t.reviewReason} IS NULL AND ${t.reviewedByUserId} IS NULL AND ${t.reviewedAt} IS NULL)
    OR (${t.reviewDecision} = 'accepted' AND ${t.reviewReason} IS NULL
      AND ${t.reviewedByUserId} IS NOT NULL AND ${t.reviewedAt} IS NOT NULL)
    OR (${t.reviewDecision} = 'revision_requested'
      AND ${t.reviewReason} IS NOT NULL
      AND ${t.reviewReason} = btrim(${t.reviewReason}) AND ${t.reviewReason} ~ '[^[:space:]]'
      AND char_length(${t.reviewReason}) <= 2000
      AND ${t.reviewedByUserId} IS NOT NULL AND ${t.reviewedAt} IS NOT NULL)
  )`),
]);

/** INSPECTION-V2F - FB-24 trusted managed M6 closure attempts. A row is only
 *  ever written by the FB-24 deposit command, together with its DG circuit
 *  (phase_closure_circuits, the shared courrier state carrier). Generic or
 *  historical circuits never have a row, so they can never become trusted.
 *  Completion (signed return, M6 close) belongs to F2. */
export const inspectionM6Closures = pgTable('inspection_m6_closures', {
  id: serial('id').primaryKey(),
  phaseId: integer('phase_id').notNull(),
  requestId: integer('request_id').notNull(),
  resultPackageId: integer('result_package_id').notNull()
    .references(() => inspectionResultPackages.id, { onDelete: 'restrict' }),
  closureCircuitId: integer('closure_circuit_id').notNull()
    .references(() => phaseClosureCircuits.id, { onDelete: 'restrict' }),
  officialDocumentVersionId: integer('official_document_version_id').notNull()
    .references(() => documentVersions.id, { onDelete: 'restrict' }),
  signedDocumentVersionId: integer('signed_document_version_id')
    .references(() => documentVersions.id, { onDelete: 'restrict' }),
  startedByUserId: integer('started_by_user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  startedAt: timestamp('started_at').notNull().defaultNow(),
  completedByUserId: integer('completed_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  completedAt: timestamp('completed_at'),
  cancelledByUserId: integer('cancelled_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  cancelledAt: timestamp('cancelled_at'),
  cancelReason: text('cancel_reason'),
}, t => [
  foreignKey({
    name: 'inspection_m6_closures_phase_request_fk',
    columns: [t.phaseId, t.requestId],
    foreignColumns: [phases.id, phases.requestId],
  }).onDelete('restrict'),
  // The attempt, its DG circuit and its result package belong to the same M6 phase.
  foreignKey({
    name: 'inspection_m6_closures_circuit_phase_fk',
    columns: [t.closureCircuitId, t.phaseId],
    foreignColumns: [phaseClosureCircuits.id, phaseClosureCircuits.phaseId],
  }).onDelete('restrict'),
  foreignKey({
    name: 'inspection_m6_closures_package_phase_fk',
    columns: [t.resultPackageId, t.phaseId],
    foreignColumns: [inspectionResultPackages.id, inspectionResultPackages.phaseId],
  }).onDelete('restrict'),
  unique('inspection_m6_closures_circuit_key').on(t.closureCircuitId),
  uniqueIndex('inspection_m6_closures_official_document_idx').on(t.officialDocumentVersionId),
  uniqueIndex('inspection_m6_closures_active_phase_idx').on(t.phaseId).where(sql`${t.cancelledAt} IS NULL`),
  index('inspection_m6_closures_phase_idx').on(t.phaseId),
  check('inspection_m6_closures_completion_chk', sql`(
    (${t.signedDocumentVersionId} IS NULL AND ${t.completedByUserId} IS NULL AND ${t.completedAt} IS NULL)
    OR (${t.signedDocumentVersionId} IS NOT NULL AND ${t.completedByUserId} IS NOT NULL AND ${t.completedAt} IS NOT NULL)
  )`),
  check('inspection_m6_closures_cancellation_chk', sql`(
    (${t.cancelledAt} IS NULL AND ${t.cancelledByUserId} IS NULL AND ${t.cancelReason} IS NULL)
    OR (${t.cancelledAt} IS NOT NULL AND ${t.cancelledByUserId} IS NOT NULL AND ${t.cancelReason} IS NOT NULL
      AND ${t.cancelReason} = btrim(${t.cancelReason}) AND ${t.cancelReason} ~ '[^[:space:]]'
      AND char_length(${t.cancelReason}) <= 2000)
  )`),
  check('inspection_m6_closures_not_completed_and_cancelled_chk', sql`NOT (${t.completedAt} IS NOT NULL AND ${t.cancelledAt} IS NOT NULL)`),
  check('inspection_m6_closures_signed_distinct_chk', sql`${t.signedDocumentVersionId} IS NULL OR ${t.signedDocumentVersionId} <> ${t.officialDocumentVersionId}`),
]);

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    recipientType: notificationRecipientTypeEnum('recipient_type').notNull(),
    applicantId: integer('applicant_id').references(() => applicants.id),
    userId: integer('user_id').references(() => users.id),
    channel: notificationChannelEnum('channel').notNull(),
    eventType: varchar('event_type', { length: 100 }).notNull(), // e.g. CERTIFICATE_READY
    message: text('message').notNull(),
    requestId: integer('request_id').references(() => requests.id),
    readAt: timestamp('read_at'),
    emailSentAt: timestamp('email_sent_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('notifications_applicant_idx').on(t.applicantId),
    index('notifications_user_idx').on(t.userId),
    index('notifications_created_at_idx').on(t.createdAt),
  ]
);

// ── M12 - Reports & AI analysis ──────────────────────────────────────────────
export const reports = pgTable('reports', {
  id: serial('id').primaryKey(),
  reportKey: varchar('report_key', { length: 50 }).notNull().default('processing_delay'),
  periodStart: timestamp('period_start').notNull(),
  periodEnd: timestamp('period_end').notNull(),
  format: reportFormatEnum('format').notNull(),
  trigger: reportTriggerEnum('trigger').notNull(),
  fileUrl: text('file_url'),
  filters: jsonb('filters').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  summary: jsonb('summary').$type<Record<string, unknown>>(),
  generatedBy: integer('generated_by').references(() => users.id), // null = system
  aiAnalysisText: text('ai_analysis_text'),
  aiAnalysisStatus: aiAnalysisStatusEnum('ai_analysis_status').notNull().default('not_applicable'),
  aiAnalysisEditedText: text('ai_analysis_edited_text'), // DN can edit before validating
  reviewedBy: integer('reviewed_by').references(() => users.id),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// ── Upload ingestion metadata (cross-module) ───────────────────────────────
export const uploadAssets = pgTable(
  'upload_assets',
  {
    id: serial('id').primaryKey(),
    fileUrl: text('file_url').notNull(),
    storageKey: text('storage_key').notNull(),
    originalName: text('original_name').notNull(),
    mimeType: varchar('mime_type', { length: 100 }).notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id),
    uploadedByApplicantId: integer('uploaded_by_applicant_id').references(() => applicants.id),
    uploadedFromApp: uploadSourceAppEnum('uploaded_from_app').notNull().default('unknown'),
    uploadedFromOrigin: text('uploaded_from_origin'),
    uploadedFromIp: varchar('uploaded_from_ip', { length: 45 }),
    uploadedUserAgent: text('uploaded_user_agent'),
    moduleHint: varchar('module_hint', { length: 20 }),
    linkedOwnerType: documentOwnerTypeEnum('linked_owner_type'),
    linkedOwnerId: integer('linked_owner_id'),
    linkedAt: timestamp('linked_at'),
    orphanedAt: timestamp('orphaned_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('upload_assets_created_idx').on(t.createdAt),
    index('upload_assets_linked_idx').on(t.linkedOwnerType, t.linkedOwnerId),
    index('upload_assets_user_idx').on(t.uploadedByUserId),
    index('upload_assets_applicant_idx').on(t.uploadedByApplicantId),
  ]
);

// ── M13 - Audit log ──────────────────────────────────────────────────────────
/** D3b - when each internal user last opened a dossier in the Demandes
 *  reading pane (« non lues » per agent). Deleted with its request or user. */
export const requestViews = pgTable(
  'request_views',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    requestId: integer('request_id')
      .notNull()
      .references(() => requests.id, { onDelete: 'cascade' }),
    lastViewedAt: timestamp('last_viewed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.requestId] })]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id),
    /** SESSION1-MEET-1 - applicant actor (portal action); never both with userId. */
    applicantId: integer('applicant_id').references(() => applicants.id),
    action: varchar('action', { length: 100 }).notNull(), // SCREAMING_SNAKE_CASE
    module: varchar('module', { length: 20 }).notNull(), // M1, M3..M13
    entityId: integer('entity_id'),
    /** D3a - dossier the event belongs to (modules/auth/audit-request.ts);
     *  null for non-dossier events and history that could not be linked.
     *  Plain integer, no foreign key: `TRUNCATE requests ... CASCADE` (dev
     *  reset) must not wipe the whole audit trail, and an audit row outlives
     *  its dossier. */
    requestId: integer('request_id'),
    details: jsonb('details'),
    ip: varchar('ip', { length: 45 }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('audit_logs_user_idx').on(t.userId),
    index('audit_logs_module_idx').on(t.module),
    index('audit_logs_created_at_idx').on(t.createdAt),
    index('audit_logs_request_created_idx').on(t.requestId, t.createdAt),
    index('audit_logs_applicant_idx').on(t.applicantId),
    check('audit_logs_single_actor_chk', sql`NOT (${t.userId} IS NOT NULL AND ${t.applicantId} IS NOT NULL)`),
  ]
);

// ── Relations (minimal, for the query builder's `with` API) ────────────────
export const usersRelations = relations(users, ({ many }) => ({
  roles: many(userRoles),
}));

export const organisationsRelations = relations(organisations, ({ many }) => ({
  applicants: many(applicants),
  requests: many(requests),
}));

export const applicantsRelations = relations(applicants, ({ one, many }) => ({
  organisation: one(organisations, {
    fields: [applicants.organisationId],
    references: [organisations.id],
  }),
  requests: many(requests),
}));

export const requestsRelations = relations(requests, ({ one, many }) => ({
  applicant: one(applicants, { fields: [requests.applicantId], references: [applicants.id] }),
  organisation: one(organisations, {
    fields: [requests.organisationId],
    references: [organisations.id],
  }),
  phases: many(phases),
  certificates: many(certificates),
}));

export const phasesRelations = relations(phases, ({ one, many }) => ({
  request: one(requests, { fields: [phases.requestId], references: [requests.id] }),
  meetings: many(meetings),
  payments: many(payments),
}));

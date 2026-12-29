/** SESSION1-UX-1 - pure policy: from the rows, every action expected from the
 *  applicant, already ordered. No I/O, no French wording (the portal owns it). */
import {
  APPLICANT_ACTION_PRIORITY,
  URGENCY_WINDOW_HOURS,
  canApplicantResubmit,
  expectsCertificateCollection,
  expectsDocumentCorrection,
  expectsFormalDocuments,
  expectsFormalLetter,
  expectsPacSubmission,
  expectsPaymentProof,
  expectsPreliminaryDeclaration,
  missingFormalDocumentCount,
  type ApplicantAction,
  type ApplicantActionKey,
  type ApplicantActionPhase,
} from '@aidn/shared';
import {
  canApplicantRespond,
  canApplicantSubmitSignedReport,
  requiresApplicantConfirmation,
} from '../meetings/meeting-confirmation.js';
import { isDossierClosed } from '../requests/dossier-open.js';
import type { ApplicantActionRows } from './applicant-actions.rows.js';
import { resolveFormalMeetingAuthority } from '../formal-request/formal-meeting-authority.js';

export const ACTION_ANCHORS = {
  meeting: (meetingId: number) => `rendez-vous-${meetingId}`,
  signedReport: (meetingId: number) => `compte-rendu-${meetingId}`,
  declaration: 'declaration',
  letter: 'lettre',
  pieces: 'pieces',
  payment: (phaseCode: string) => `paiement-${phaseCode}`,
  corrections: 'corrections',
  collection: 'retrait',
  auditPlan: 'plan-audit',
  pac: 'pac',
  closureCrSignature: 'cr-cloture-m6',
} as const;

type Phase = ApplicantActionRows['phases'][number];

function action(
  key: ApplicantActionKey,
  phase: Phase,
  subjectId: number,
  anchor: string,
  now: Date,
  extra: { dueAt?: Date | null; count?: number; variant?: 'after_rejection' } = {}
): ApplicantAction {
  const due = extra.dueAt ?? null;
  return {
    id: `${key}:${phase.requestId}:${subjectId}`,
    key,
    requestId: phase.requestId,
    requestReference: phase.requestReference,
    phaseCode: phase.phaseCode as ApplicantActionPhase,
    priority: APPLICANT_ACTION_PRIORITY[key],
    urgent: due !== null && due.getTime() <= now.getTime() + URGENCY_WINDOW_HOURS * 3_600_000,
    anchor,
    dueAt: due ? due.toISOString() : null,
    ...(extra.count !== undefined ? { count: extra.count } : {}),
    ...(extra.variant ? { variant: extra.variant } : {}),
  };
}

export function buildApplicantActions(rows: ApplicantActionRows, now: Date): ApplicantAction[] {
  // The cockpit loads closed dossiers too (includeClosedDossiers): they never carry an action.
  const openPhases = rows.phases.filter((p) => !isDossierClosed(p.requestStatus) && !p.externalM6);
  const phaseById = new Map(openPhases.map((p) => [p.id, p]));
  const phaseOf = (requestId: number, code: string) =>
    openPhases.find((p) => p.requestId === requestId && p.phaseCode === code);
  const out: ApplicantAction[] = [];
  for (const plan of rows.inspectionPlans ?? []) {
    const phase = phaseById.get(plan.phaseId);
    if (!phase || phase.phaseCode !== 'M6' || phase.status !== 'open' || !plan.evidenceValid || plan.applicantStatus !== 'pending_response') continue;
    if (rows.phases.some(p => p.requestId === phase.requestId && p.phaseCode === 'M7')) continue;
    const payment = rows.payments.find(p => p.phaseId === phase.id);
    if (payment && (payment.status !== 'awaiting_invoice' || payment.invoiceFileUrl !== null)) continue;
    if (rows.meetings.some(meeting => meeting.phaseId === phase.id && meeting.meetingType === 'site_visit' && meeting.status !== 'rescheduled')) continue;
    out.push({ ...action('respond_inspection_audit_plan', phase, plan.planId, ACTION_ANCHORS.auditPlan, now), planId: plan.planId, documentVersionId: plan.documentVersionId });
  }
  // ANO-14 - one aggregated action per open M6 whose completed result has FNCs
  // awaiting a PAC (none yet, or revision requested). Submitted (awaiting DN
  // review) and accepted PACs, zero FNC, closed M6/dossier and an existing M7
  // never produce one (PAC_PHASE_NOT_OPEN / PAC_M7_EXISTS / DOSSIER_CLOSED).
  for (const m6 of openPhases.filter(p => p.phaseCode === 'M6' && p.status === 'open')) {
    if (rows.phases.some(p => p.requestId === m6.requestId && p.phaseCode === 'M7')) continue;
    // ANO-16 - the prepared closure-meeting CR awaits the applicant's signed return.
    const pkg = (rows.inspectionPackages ?? []).find(row => row.phaseId === m6.id);
    if (pkg?.preparedCr && !pkg.signedCr && !pkg.completed) {
      out.push(action('inspection_closure_cr_signature', m6, pkg.packageId, ACTION_ANCHORS.closureCrSignature, now));
    }
    const due = (rows.pacFncs ?? []).filter(f => f.phaseId === m6.id && expectsPacSubmission(f.pacState)).length;
    if (due) out.push(action('inspection_pac_submission', m6, m6.id, ACTION_ANCHORS.pac, now, { count: due }));
  }
  const frozenFormalIds = new Set((rows.closures ?? []).filter(c => ['submitted', 'in_signature_circuit'].includes(c.status)).map(c => c.phaseId));
  const formalAuthorityIds = new Map(openPhases.filter(p => p.phaseCode === 'M4').map(p => {
    const authority = resolveFormalMeetingAuthority(rows.meetings.filter(m => m.phaseId === p.id && m.meetingType === 'formal'), rows.formalMeetingAuthorities?.find(d => d.phaseId === p.id));
    return [p.id, authority.blockerCode ? null : authority.meeting?.id ?? null];
  }));

  for (const meeting of rows.meetings) {
    const phase = phaseById.get(meeting.phaseId);
    if (!phase || (phase.phaseCode === 'M3' && phase.status !== 'open') || !requiresApplicantConfirmation(meeting.meetingType)) continue;
    if (phase.phaseCode === 'M4' && (phase.status !== 'open' || frozenFormalIds.has(phase.id) || formalAuthorityIds.get(phase.id) !== meeting.id)) continue;
    if (canApplicantRespond(meeting)) {
      out.push(action('meeting_confirmation', phase, meeting.id, ACTION_ANCHORS.meeting(meeting.id), now, { dueAt: meeting.scheduledAt }));
    }
    // Only open dossiers reach this point, hence dossierClosed = false.
    if (canApplicantSubmitSignedReport(meeting, phase.phaseCode === 'M3' && phase.status === 'closed')) {
      out.push(action('signed_meeting_report', phase, meeting.id, ACTION_ANCHORS.signedReport(meeting.id), now));
    }
  }
  for (const form of rows.forms) {
    const phase = phaseById.get(form.phaseId);
    if (phase && expectsPreliminaryDeclaration(form, phase)) {
      out.push(action('preliminary_declaration', phase, form.id, ACTION_ANCHORS.declaration, now, { dueAt: form.returnDeadline }));
    }
  }
  for (const phase of openPhases.filter((p) => p.phaseCode === 'M4')) {
    if (phase.status !== 'open' || frozenFormalIds.has(phase.id)) continue;
    const letter =
      rows.circuits.find((c) => c.requestId === phase.requestId && c.entityType === 'formal_request_letter') ?? null;
    if (expectsFormalLetter(phase, letter)) out.push(action('formal_letter', phase, phase.id, ACTION_ANCHORS.letter, now));
    const docs = rows.formalDocuments.filter((d) => d.phaseId === phase.id);
    if (expectsFormalDocuments(phase, docs)) {
      out.push(action('formal_missing_documents', phase, phase.id, ACTION_ANCHORS.pieces, now, { count: missingFormalDocumentCount(docs) }));
    }
  }
  for (const payment of rows.payments) {
    const phase = phaseById.get(payment.phaseId);
    if (phase && expectsPaymentProof(payment)) {
      out.push(
        action('payment_proof', phase, payment.id, ACTION_ANCHORS.payment(phase.phaseCode), now,
          payment.rejectionReason ? { variant: 'after_rejection' } : {})
      );
    }
  }
  for (const m5 of openPhases.filter((p) => p.phaseCode === 'M5')) {
    if (m5.status !== 'open') continue;
    const m4 = phaseOf(m5.requestId, 'M4');
    const missing = m4?.status === 'closed' ? rows.formalDocuments.filter(d => d.phaseId === m4.id && d.status === 'missing').length : 0;
    if (missing) out.push(action('formal_missing_documents', m5, m5.id, ACTION_ANCHORS.corrections, now, { count: missing }));
    const evaluations = rows.evaluations.filter((e) => e.requestId === m5.requestId);
    if (!expectsDocumentCorrection(m5, evaluations)) continue;
    const toCorrect = evaluations.filter(canApplicantResubmit); // same rule as the resubmit route
    const deadlines = toCorrect.map((e) => e.correctionDeadline).filter((d): d is Date => d !== null);
    const earliest = deadlines.length ? new Date(Math.min(...deadlines.map((d) => d.getTime()))) : null;
    out.push(action('document_correction', m5, m5.id, ACTION_ANCHORS.corrections, now, { dueAt: earliest, count: toCorrect.length }));
  }
  for (const certificate of rows.certificates) {
    const m7 = phaseOf(certificate.requestId, 'M7');
    if (m7 && expectsCertificateCollection(certificate)) {
      out.push(action('certificate_collection', m7, certificate.id, ACTION_ANCHORS.collection, now));
    }
  }
  return orderApplicantActions(out);
}

const time = (iso: string | null) => (iso === null ? Number.POSITIVE_INFINITY : Date.parse(iso));

/** Urgent first (by dueAt, then base priority), then non-urgent (base priority,
 *  then dueAt, nulls last), then requestReference, then id. */
export function orderApplicantActions(actions: ApplicantAction[]): ApplicantAction[] {
  const cmp = (x: number, y: number) => (x === y ? 0 : x < y ? -1 : 1); // Infinity-safe
  return [...actions].sort((a, b) => {
    if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
    const primary = a.urgent
      ? cmp(time(a.dueAt), time(b.dueAt)) || a.priority - b.priority
      : a.priority - b.priority || cmp(time(a.dueAt), time(b.dueAt));
    return primary || a.requestReference.localeCompare(b.requestReference) || a.id.localeCompare(b.id);
  });
}

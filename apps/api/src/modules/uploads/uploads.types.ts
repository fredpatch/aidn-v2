export const UPLOAD_OWNER_TYPES = [
  'inspection_audit_plan',
  'inspection_supervision_report',
  'inspection_fnc',
  'inspection_fnc_pac',
  'inspection_closure_meeting_cr',
  'inspection_closure_meeting_cr_signed',
  'inspection_m6_closure_courrier',
  'inspection_m6_closure_courrier_signed',
  'dg_circuit_document',
  'formal_request_document',
  'preliminary_evaluation_form',
  'payment_invoice',
  'payment_proof',
  'document_template',
  'meeting_report',
  'meeting_report_signed',
  'phase_closure_document',
  'certificate_document',
  'report',
  'legal_decision',
  'orientation_report_final',
  'dossier_team_proposal',
  'm7_document_deliverable',
] as const;

export type UploadOwnerType = (typeof UPLOAD_OWNER_TYPES)[number];

export const INSPECTION_RESULT_EVIDENCE_OWNER_TYPES = [
  'inspection_supervision_report',
  'inspection_fnc',
  'inspection_closure_meeting_cr',
  'inspection_closure_meeting_cr_signed',
] as const;

export type InspectionResultEvidenceOwnerType = (typeof INSPECTION_RESULT_EVIDENCE_OWNER_TYPES)[number];

export function isInspectionResultEvidenceOwnerType(value: string | null | undefined): value is InspectionResultEvidenceOwnerType {
  return INSPECTION_RESULT_EVIDENCE_OWNER_TYPES.some(owner => owner === value);
}

export function isInspectionPacOwnerType(value: string | null | undefined): value is 'inspection_fnc_pac' {
  return value === 'inspection_fnc_pac';
}

/** INSPECTION-V2F - FB-24 closure courrier evidence, owned exclusively by the
 *  managed M6 closure workflow (ownerId = inspection_m6_closures.id). */
export const INSPECTION_M6_CLOSURE_OWNER_TYPES = [
  'inspection_m6_closure_courrier',
  'inspection_m6_closure_courrier_signed',
] as const;

export type InspectionM6ClosureOwnerType = (typeof INSPECTION_M6_CLOSURE_OWNER_TYPES)[number];

/** INSPECTION-V2H-H2A - M7 acceptance / approval letters, owned exclusively by
 *  the M7 deliverable commands (ownerId = m7_document_deliverables.id). */
export function isM7DeliverableOwnerType(value: string | null | undefined): value is 'm7_document_deliverable' {
  return value === 'm7_document_deliverable';
}

export function isInspectionM6ClosureOwnerType(value: string | null | undefined): value is InspectionM6ClosureOwnerType {
  return INSPECTION_M6_CLOSURE_OWNER_TYPES.some(owner => owner === value);
}

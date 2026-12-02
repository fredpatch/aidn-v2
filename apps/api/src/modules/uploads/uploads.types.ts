export const UPLOAD_OWNER_TYPES = [
  'inspection_audit_plan',
  'inspection_supervision_report',
  'inspection_fnc',
  'inspection_fnc_pac',
  'inspection_closure_meeting_cr',
  'inspection_closure_meeting_cr_signed',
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

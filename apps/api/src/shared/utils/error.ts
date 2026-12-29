import { Response } from 'express';
import { PAYMENT_REJECTION_REASON_MAX_LENGTH } from '@aidn/shared';
import { SeedingError } from '../../modules/seeding/seeding.types.js';
import { READINESS_BLOCKER_MESSAGES } from '../../modules/phase-closure/phase-closure.policy.js';

/** `code` overrides the code sent to the client (several internal codes
 *  can share one public response); the internal code is still logged. */
type ErrorMap = Record<string, { status: number; message: string; code?: string }>;
type PrefixHandler = { prefix: string; status: number; message: (id: string) => string };

/** K7 - refusals any workflow module can raise, mapped once for all of them. */
const COMMON_ERRORS: ErrorMap = {
  INSPECTION_TEAM_MEMBERSHIP_REQUIRED: { status: 403, message: 'Un membre actif de l’équipe finale du dossier est requis.' },
  INSPECTION_EXECUTION_INPUT_INVALID: { status: 400, message: 'Identifiez le plan et sa version, avec une date de réalisation facultative.' },
  INSPECTION_PERFORMED_AT_INVALID: { status: 400, message: 'La date de réalisation doit être une date ISO avec fuseau et ne peut pas être future.' },
  INSPECTION_EXECUTION_CONFLICT: { status: 409, message: 'La réalisation enregistrée ne correspond pas à cette demande. Actualisez le dossier.' },
  INSPECTION_LEGACY_VERDICT_NOT_ALLOWED: { status: 409, message: 'Le verdict historique est indisponible pour cette inspection gérée par un plan.' },
  INSPECTION_M6_CLOSURE_INPUT_INVALID: { status: 400, message: 'Joignez uniquement le PDF du courrier de clôture.' },
  INSPECTION_M6_CLOSURE_REASON_REQUIRED: { status: 400, message: 'Un motif (2000 caractères au plus) est obligatoire.' },
  INSPECTION_M6_CLOSURE_NOT_FOUND: { status: 404, message: 'Tentative de clôture M6 introuvable.' },
  INSPECTION_M6_CLOSURE_MANAGED_REQUIRED: { status: 409, message: 'Le courrier de clôture M6 concerne uniquement une inspection gérée par un plan.' },
  INSPECTION_M6_CLOSURE_PHASE_NOT_OPEN: { status: 409, message: 'La phase M6 doit être ouverte.' },
  INSPECTION_M6_CLOSURE_M7_EXISTS: { status: 409, message: 'La phase de délivrance existe déjà ; la clôture M6 reste en lecture seule.' },
  INSPECTION_M6_CLOSURE_NOT_READY: { status: 409, message: 'Le dossier de résultat complet et l’acceptation de tous les PAC requis sont nécessaires avant le courrier de clôture.' },
  INSPECTION_M6_CLOSURE_ATTEMPT_ACTIVE: { status: 409, message: 'Un courrier de clôture est déjà en cours. Annulez la tentative pour en déposer un autre.' },
  INSPECTION_M6_CLOSURE_LEGACY_CIRCUIT_ACTIVE: { status: 409, message: 'Un ancien circuit de clôture est encore ouvert et doit d’abord être annulé.' },
  INSPECTION_M6_CLOSURE_DOCUMENT_CONFLICT: { status: 409, message: 'Ce fichier est déjà utilisé ailleurs.' },
  INSPECTION_M6_CLOSURE_ALREADY_CANCELLED: { status: 409, message: 'Cette tentative a déjà été annulée.' },
  INSPECTION_M6_CLOSURE_COMPLETED: { status: 409, message: 'Le courrier signé est déjà enregistré ; la tentative ne peut plus être annulée.' },
  INSPECTION_M6_CLOSURE_CIRCUIT_INCOHERENT: { status: 409, message: 'Le circuit de cette tentative nécessite une vérification.' },
  INSPECTION_M6_CLOSURE_BUSINESS_OWNED: { status: 409, message: 'Ce courrier de clôture est géré exclusivement par le workflow de clôture M6.' },
  INSPECTION_M6_LEGACY_CIRCUIT_NOT_FOUND: { status: 404, message: 'Ancien circuit de clôture M6 introuvable.' },
  INSPECTION_M6_LEGACY_CIRCUIT_TRUSTED: { status: 409, message: 'Ce circuit appartient à une tentative de clôture M6 ; utilisez son annulation.' },
  INSPECTION_M6_LEGACY_CIRCUIT_NOT_ACTIVE: { status: 409, message: 'Seul un ancien circuit non signé peut être annulé.' },
  INSPECTION_M6_CLOSURE_SIGNATURE_ROLE_REQUIRED: { status: 403, message: 'Seuls la Réception, l’Assistant(e) DG ou un SU conduisent le circuit de signature DG.' },
  // INSPECTION-V2G - FB-25 Cellule Inspection read-only oversight, re-read from the database.
  INSPECTION_OVERSIGHT_FORBIDDEN: { status: 403, message: 'Le pilotage des inspections est réservé à la Cellule Inspection.' },
  // ANO-07 - the Cellule Inspection is read-only, legacy visits included.
  INSPECTION_OVERSIGHT_READ_ONLY: { status: 403, message: 'La Cellule Inspection dispose d’un accès en lecture seule : seul un membre de l’équipe finale du dossier peut enregistrer cette action.' },
  INSPECTION_M6_CLOSURE_STALE: { status: 409, message: 'Ce courrier de clôture n’est plus la tentative en cours. Actualisez la tâche.' },
  INSPECTION_M6_CLOSURE_ALREADY_COMPLETED: { status: 409, message: 'Le retour signé de ce courrier est déjà enregistré ; la phase M6 est clôturée.' },
  INSPECTION_M6_CLOSURE_ALREADY_IN_SIGNATURE: { status: 409, message: 'Ce courrier est déjà en circuit de signature DG.' },
  INSPECTION_M6_CLOSURE_NOT_IN_SIGNATURE: { status: 409, message: 'Le courrier doit d’abord être envoyé au circuit de signature DG.' },
  INSPECTION_M6_CLOSURE_OFFICIAL_DOCUMENT_INVALID: { status: 409, message: 'Le courrier de clôture déposé est indisponible ou invalide et nécessite une vérification.' },
  INSPECTION_M6_SIGNED_RETURN_INPUT_INVALID: { status: 400, message: 'Joignez uniquement le PDF signé et la version du courrier officiel attendue.' },
  INSPECTION_M6_SIGNED_RETURN_FILE_INVALID: { status: 400, message: 'Le retour signé doit être un PDF valide et non vide.' },
  INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED: { status: 409, message: 'Cette inspection gérée ne peut pas être clôturée par le courrier de clôture générique.' },
  INSPECTION_M7_TRUSTED_M6_CLOSURE_REQUIRED: { status: 409, message: 'La délivrance exige une clôture M6 issue du circuit de clôture de l’inspection gérée.' },
  AUDIT_PLAN_NOT_FOUND: { status: 404, message: 'Plan introuvable.' },
  AUDIT_PLAN_RESPONSE_INPUT_INVALID: { status: 400, message: 'La réponse doit identifier uniquement le document du plan et, pour une révision, son motif.' },
  AUDIT_PLAN_REVISION_REASON_REQUIRED: { status: 400, message: 'Un motif de révision est obligatoire.' },
  AUDIT_PLAN_REVISION_REASON_TOO_LONG: { status: 400, message: 'Le motif ne doit pas dépasser 2000 caractères.' },
  AUDIT_PLAN_ALREADY_RESPONDED: { status: 409, message: 'Une réponse a déjà été enregistrée. Un nouveau plan doit être transmis pour recueillir une autre réponse.' },
  AUDIT_PLAN_REQUIRED: { status: 409, message: 'Un plan d’audit courant est requis avant la facturation.' },
  AUDIT_PLAN_CONFIRMATION_REQUIRED: { status: 409, message: 'Le postulant doit confirmer le plan courant avant la facturation.' },
  AUDIT_PLAN_RESPONSE_INTEGRITY_CONFLICT: { status: 409, message: 'La réponse au plan nécessite une vérification.' },
  AUDIT_PLAN_VISIT_INTEGRITY_CONFLICT: { status: 409, message: 'La visite liée au plan est incompatible avec cette action et a été conservée.' },
  AUDIT_PLAN_FINANCIAL_STATE_CONFLICT: { status: 409, message: 'Les preuves financières nécessitent une vérification avant une nouvelle émission.' },
  MEETING_SLOT_CONFLICT: { status: 409, message: 'Cet inspecteur a déjà une réunion à ce créneau. La DN doit revoir le plan.' },
  AUDIT_PLAN_INPUT_INVALID: { status: 400, message: 'Renseignez un PDF, les dates, le lieu, le périmètre et un inspecteur valides.' },
  AUDIT_PLAN_INSPECTOR_INVALID: { status: 400, message: 'Sélectionnez un membre actif de l’équipe finale comme référent du créneau.' },
  AUDIT_PLAN_UPLOAD_FORBIDDEN: { status: 403, message: 'Seule la DN peut transmettre un plan d’audit validé.' },
  AUDIT_PLAN_STALE: { status: 409, message: 'Le plan courant a changé. Actualisez le dossier.' },
  AUDIT_PLAN_PHASE_PASSED: { status: 409, message: 'La phase suivante est déjà ouverte. Le plan reste en lecture seule.' },
  AUDIT_PLAN_FROZEN_INVOICED: { status: 409, message: 'La facturation est engagée. Le plan ne peut plus être remplacé.' },
  AUDIT_PLAN_LEGACY_VISIT_CONFLICT: { status: 409, message: 'Une visite antérieure doit être examinée par la DN. Elle a été conservée.' },
  AUDIT_PLAN_MANAGED_SCHEDULE: { status: 409, message: 'Le planning est géré par le plan d’audit transmis.' },
  AUDIT_PLAN_INTEGRITY_CONFLICT: { status: 409, message: 'Les versions du plan nécessitent une vérification par la DN.' },
  AUDIT_PLAN_EVIDENCE_REQUIRED: { status: 409, message: 'Le document du plan d’audit est indisponible ou incohérent.' },
  MEETING_SIGNED_REPORT_REQUIRED: { status: 409, message: 'Le retour signé du compte rendu par le postulant est requis avant la finalisation.' },
  MEETING_REPORT_ALREADY_FINALIZED: { status: 409, message: 'Le compte rendu final est déjà enregistré et ne peut plus être modifié.' },
  PRELIMINARY_FINAL_REPORT_REQUIRED: { status: 409, message: 'Le compte rendu final de la réunion préliminaire doit être finalisé après le retour signé du postulant.' },
  FORMAL_MEETING_ACTIVE_EXISTS: { status: 409, message: 'Une réunion formelle est déjà en cours. Terminez ou replanifiez cette tentative.' },
  FORMAL_MEETING_RECOVERY_REQUIRED: { status: 409, message: 'Plusieurs tentatives de réunion formelle nécessitent une réconciliation explicite.' },
  FORMAL_MEETING_NOT_AUTHORITATIVE: { status: 409, message: 'Cette tentative de réunion formelle a été remplacée. Cette action n’est plus disponible.' },
  FORMAL_MEETING_RECOVERY_REASON_REQUIRED: { status: 400, message: 'Le motif de réconciliation de la réunion formelle est requis.' },
  FORMAL_MEETING_REQUIRED: { status: 409, message: 'Une réunion formelle doit être planifiée.' },
  FORMAL_MEETING_NOT_HELD: { status: 409, message: 'La réunion formelle de référence doit avoir été tenue avant la clôture.' },
  FORMAL_CLOSURE_IN_PROGRESS: { status: 409, message: 'Une tentative de clôture de la phase formelle est déjà en cours.' },
  FORMAL_WORKFLOW_FROZEN: { status: 409, message: 'La phase formelle est figée pendant le circuit de clôture. Annulez explicitement cette tentative pour reprendre le traitement.' },
  PHASE_CLOSURE_CANCEL_REASON_REQUIRED: { status: 400, message: 'Le motif d’annulation de la clôture est requis.' },
  PHASE_CLOSURE_CANCELLATION_NOT_ALLOWED: { status: 409, message: 'Cette tentative de clôture ne peut plus être annulée.' },
  PHASE_CLOSURE_CANCELLED: { status: 409, message: 'Cette tentative de clôture a été annulée. Utilisez la tentative courante.' },
  // INSPECTION-V2H-H2B
  M7_CLOSURE_FILE_INVALID: { status: 409, message: 'Le courrier de clôture de délivrance doit être un PDF lisible, et le courrier déposé doit être intact.' },
  M5_SUPPORTING_EVIDENCE_REQUIRED: { status: 409, message: 'Un document courant, déposé et accessible est requis pour rendre un avis.' },
  M5_NOT_OPEN: { status: 409, message: 'La phase d’évaluation approfondie doit être ouverte pour cette action.' },
  SUPPORTING_DOCUMENT_ALREADY_SUBMITTED: { status: 409, message: 'Ce document a déjà été déposé. Utilisez la demande de correction si nécessaire.' },
  FORMAL_PHASE_NOT_OPEN: { status: 409, message: 'La phase de demande formelle est clôturée. Cette action n’est plus disponible.' },
  FORMAL_GATE_DOCUMENT_REQUIRED: { status: 409, message: 'Le formulaire DN-AIR-R2-3-F-E-010 obligatoire doit être déposé avec son document courant.' },
  FORMAL_DN_RETURN_REQUIRED: { status: 409, message: 'Le retour annoté du Directeur DN est requis avant la planification de la réunion formelle.' },
  FORMAL_GATE_RETURN_REQUIRED: { status: 409, message: 'Le retour signé du formulaire DN-AIR-R2-3-F-E-010 est requis.' },
  FORMAL_GATE_SOURCE_REQUIRED: { status: 409, message: 'Le document courant du circuit doit correspondre au formulaire DN-AIR-R2-3-F-E-010 déposé.' },
  FORMAL_RETURN_EVIDENCE_REQUIRED: { status: 409, message: 'Le retour signé du formulaire DN-AIR-R2-3-F-E-010 doit être enregistré avec son document.' },
  FORMAL_LETTER_RETURN_WORKFLOW_REQUIRED: { status: 410, message: 'Cette action est retirée. Utilisez le circuit courrier et le dépôt du retour signé.' },
  PRELIMINARY_NOT_OPEN: { status: 409, message: 'La phase préliminaire doit être ouverte.' },
  ORIENTATION_NOT_HELD: {status:409,message:'La réunion d’orientation doit être tenue.'},
  ORIENTATION_FINAL_REPORT_REQUIRED: {status:409,message:'Le CR final d’orientation signé par les deux parties est requis.'},
  ORIENTATION_REPORT_ALREADY_FINALIZED: {status:409,message:'Le CR final d’orientation est déjà enregistré et ne peut plus être remplacé.'},
  PRE_EVALUATION_DN_RETURN_REQUIRED: {status:409,message:'Le retour DG puis l’annotation du Directeur DN sur la pré-évaluation sont requis.'},
  TEAM_PROPOSAL_REQUIRED: {status:409,message:'Une proposition d’équipe et de numéro complète est requise.'},
  PROPOSAL_DOCUMENT_REQUIRED: {status:409,message:'Le formulaire de pré-évaluation complété par la DN est requis.'},
  CI_VALIDATION_REQUIRED: {status:409,message:'La validation après consultation CI est requise.'},
  CI_ALREADY_VALIDATED: {status:409,message:'La validation après consultation CI est déjà enregistrée.'},
  SECOND_DG_ALREADY_EXISTS: {status:409,message:'Le second circuit DG existe déjà.'},
  SECOND_DG_RETURN_REQUIRED: {status:409,message:'Le retour du second circuit DG est requis.'},
  FINAL_TEAM_REQUIRED: {status:409,message:'La Decision juridique et l’équipe définitive sont requises avant la réunion préliminaire.'},
  PRELIMINARY_MEETING_NOT_HELD: {status:409,message:'La réunion préliminaire doit avoir été tenue.'},
  WRONG_MEETING_PHASE: {status:400,message:'Ce type de réunion ne correspond pas à la phase.'},
  M3_MEETING_ALREADY_EXISTS: {status:409,message:'Une réunion de ce type existe déjà. Reprogrammez la réunion en cours si nécessaire.'},
  EXTERNAL_INSPECTION_MUTATION_FORBIDDEN: { status: 409, message: 'Les opérations d’inspection sont gérées dans l’application externe.' },
  EXTERNAL_CLOSURE_FORBIDDEN: { status: 403, message: 'Vous ne pouvez pas effectuer cette action.' },
  EXTERNAL_CLOSURE_FILE_INVALID: { status: 400, message: 'Le courrier PDF est invalide.' },
  EXTERNAL_CLOSURE_PROVENANCE_INVALID: { status: 409, message: 'La provenance de la clôture externe est invalide.' },
  EXTERNAL_COMPLETION_FORBIDDEN: { status: 403, message: 'Vous ne pouvez pas confirmer ou révoquer ce traitement.' },
  EXTERNAL_COMPLETION_INPUT_INVALID: { status: 400, message: 'Les données de confirmation ou de révocation sont invalides.' },
  EXTERNAL_COMPLETION_DATE_INVALID: { status: 400, message: 'La date déclarée doit être comprise entre l’ouverture de la phase et la confirmation.' },
  EXTERNAL_COMPLETION_MODE_REQUIRED: { status: 409, message: 'Cette phase ne relève pas du traitement externe.' },
  EXTERNAL_COMPLETION_M7_EXISTS: { status: 409, message: 'La phase de délivrance est déjà ouverte.' },
  EXTERNAL_COMPLETION_CONFLICT: { status: 409, message: 'Une confirmation existe déjà.' },
  EXTERNAL_COMPLETION_NOT_CONFIRMED: { status: 409, message: 'Aucune confirmation active.' },
  EXTERNAL_COMPLETION_STALE: { status: 409, message: 'La confirmation a changé. Actualisez les données.' },
  EXTERNAL_COMPLETION_COURRIER_DEPOSITED: { status: 409, message: 'Un courrier de clôture a déjà été déposé.' },
  DOSSIER_CLOSED: {
    status: 409,
    message: 'Ce dossier est clos (rejeté, annulé ou terminé) : il reste consultable, mais aucune action n\'est possible.',
  },
  // K8 - payment rejection body (modules/payments/payment-rejection-input.ts).
  REJECTION_ACTION_INVALID: {
    status: 400,
    message: "Action de rejet invalide : « request_new_proof » ou « reject_dossier » attendu.",
  },
  REJECTION_REASON_REQUIRED: { status: 400, message: 'Un motif de rejet est requis.' },
  REJECTION_REASON_TOO_LONG: {
    status: 400,
    message: `Le motif de rejet ne doit pas dépasser ${PAYMENT_REJECTION_REASON_MAX_LENGTH} caractères.`,
  },
};

/** Factory: service-layer error code (a thrown Error's .message) -> HTTP response.
 *  Services throw plain SCREAMING_SNAKE_CASE error codes; controllers never
 *  need to know HTTP status codes, only this mapping does. */
function createErrorHandler(
  errorMap: ErrorMap,
  logPrefix: string,
  prefixHandlers: PrefixHandler[] = []
) {
  return (res: Response, error: unknown): void => {
    const message = error instanceof Error ? error.message : 'UNKNOWN_ERROR';

    for (const { prefix, status, message: buildMessage } of prefixHandlers) {
      if (message.startsWith(prefix)) {
        const id = message.split(':')[1];
        res.status(status).json({ message: buildMessage(id), code: prefix });
        return;
      }
    }

    const mapped = errorMap[message] ?? COMMON_ERRORS[message];
    if (mapped) {
      if (mapped.code && mapped.code !== message) console.warn(logPrefix, 'refused:', message);
      res.status(mapped.status).json({ message: mapped.message, code: mapped.code ?? message });
      return;
    }

    console.error(logPrefix, error);
    res.status(500).json({ message: 'Erreur interne du serveur.' });
  };
}

export const handleDossierTeamError = createErrorHandler({
  TEAM_PROPOSAL_FROZEN: { status: 409, message: 'La proposition transmise à la Direction Juridique ne peut plus être modifiée.' },
  REQUEST_NOT_FOUND: { status: 404, message: 'Dossier introuvable.' },
  PRELIMINARY_NOT_OPEN: { status: 409, message: 'La phase préliminaire doit être ouverte pour modifier la proposition.' },
  INVALID_TEAM_PROPOSAL: { status: 400, message: 'Sélectionnez au moins un membre distinct et renseignez un numéro d’agrément proposé de 1 à 100 caractères.' },
  TEAM_MEMBER_INELIGIBLE: { status: 400, message: 'Chaque membre doit être un utilisateur DN actif (agent ou superviseur).' },
}, '[dossier-teams]');

const LEGAL_DECISION_ERRORS: ErrorMap = {
  REQUEST_NOT_FOUND: { status: 404, message: 'Dossier introuvable.' },
  TEAM_PROPOSAL_NOT_FOUND: { status: 404, message: 'Proposition d’équipe introuvable pour ce dossier.' },
  LEGAL_TASK_NOT_FOUND: { status: 404, message: 'Tâche juridique introuvable.' },
  LEGAL_TASK_ALREADY_EXISTS: { status: 409, message: 'Une tâche juridique existe déjà pour ce dossier.' },
  PRELIMINARY_NOT_OPEN: { status: 409, message: 'La phase préliminaire doit être ouverte.' },
  DOSSIER_TEAM_ALREADY_FINALIZED: { status: 409, message: 'L’équipe du dossier est déjà finalisée.' },
  LEGAL_DECISION_ALREADY_UPLOADED: { status: 409, message: 'La Decision officielle a déjà été téléversée.' },
  LEGAL_DECISION_REQUIRED: { status: 409, message: 'Une Decision juridique disponible est requise pour finaliser l’équipe.' },
  INVALID_TEAM_PROPOSAL: { status: 400, message: 'Sélectionnez des membres distincts et renseignez un numéro d’agrément validé de 1 à 100 caractères.' },
  TEAM_MEMBER_INELIGIBLE: { status: 400, message: 'Chaque membre doit être un utilisateur DN actif (agent ou superviseur).' },
};

/** STORAGE-0B - attachment refusals, shared by every workflow handler.
 *  Not found / not owned / invalid source are one public response, so an
 *  applicant cannot probe whether someone else's upload exists. */
const UNAVAILABLE_UPLOAD = {
  status: 400,
  message: 'Fichier introuvable. Merci de le téléverser à nouveau.',
  code: 'UPLOAD_ASSET_UNAVAILABLE',
};
const EXPIRED_UPLOAD_MESSAGE = 'Ce fichier a expiré. Merci de le téléverser à nouveau.';

const UPLOAD_ATTACH_ERRORS: ErrorMap = {
  UPLOAD_ASSET_REQUIRED: { status: 400, message: 'Merci de joindre un fichier.' },
  UPLOAD_ASSET_ID_INVALID: { status: 400, message: 'Fichier joint invalide. Merci de le téléverser à nouveau.' },
  UPLOAD_ASSET_NOT_FOUND: UNAVAILABLE_UPLOAD,
  UPLOAD_ASSET_NOT_OWNED: UNAVAILABLE_UPLOAD,
  UPLOAD_ASSET_INVALID_SOURCE: UNAVAILABLE_UPLOAD,
  UPLOAD_ASSET_INVALID_OWNER: { status: 400, message: 'Type de fichier non accepté pour ce document.' },
  UPLOAD_ASSET_ALREADY_LINKED: {
    status: 409,
    message: 'Ce fichier est déjà joint à un autre document. Merci de le téléverser à nouveau.',
  },
  UPLOAD_ASSET_ORPHANED: { status: 409, message: EXPIRED_UPLOAD_MESSAGE },
  UPLOAD_FILE_MISSING: { status: 409, message: EXPIRED_UPLOAD_MESSAGE },
};

export const handleLegalDecisionError = createErrorHandler({ ...LEGAL_DECISION_ERRORS, ...UPLOAD_ATTACH_ERRORS }, '[legal-decisions]');
export const handlePreliminaryWorkflowError = createErrorHandler({ ...LEGAL_DECISION_ERRORS, ...UPLOAD_ATTACH_ERRORS,
  MEETING_NOT_FOUND:{status:404,message:'Réunion introuvable.'}, TEAM_PROPOSAL_FROZEN:{status:409,message:'La proposition validée/transmise est figée.'},
}, '[preliminary-workflow]');

const AUTH_ERRORS: ErrorMap = {
  ACCOUNT_NOT_FOUND: { status: 401, message: 'Compte introuvable ou inactif.' },
  ACCOUNT_LOCKED: { status: 423, message: 'Compte temporairement bloque. Réessayez plus tard.' },
  ACCOUNT_INACTIVE: { status: 401, message: 'Compte inactif.' },
  OTP_REQUIRED: { status: 400, message: 'Code OTP requis.' },
  OTP_NOT_GENERATED: { status: 400, message: 'Aucun OTP généré pour ce compte.' },
  OTP_EXPIRED: { status: 400, message: 'Code OTP expire.' },
  OTP_INVALID: { status: 401, message: 'Code OTP invalide.' },
  PASSWORD_REQUIRED: { status: 400, message: 'Mot de passe requis.' },
  PASSWORD_NOT_SET: { status: 400, message: 'Mot de passe non défini.' },
  PASSWORD_INVALID: { status: 401, message: 'Mot de passe invalide.' },
  PASSWORDS_DO_NOT_MATCH: { status: 400, message: 'Les mots de passe ne correspondent pas.' },
  PASSWORD_TOO_SHORT: {
    status: 400,
    message: 'Le mot de passe doit contenir au moins 8 caractères.',
  },
  // ACCOUNT-V2 - applicant session version and password change.
  SESSION_REVOKED: { status: 401, message: 'Session expirée. Merci de vous reconnecter.' },
  INVALID_CURRENT_PASSWORD: { status: 400, message: 'Le mot de passe actuel est incorrect.' },
  PASSWORD_UNCHANGED: {
    status: 400,
    message: "Le nouveau mot de passe doit être différent de l'actuel.",
  },
};

/** /me, /refresh, /set-password...: the caller is already identified, the
 *  precise cause helps and reveals nothing. */
export const handleAuthError = createErrorHandler(AUTH_ERRORS, '[auth]');

/** AUTH-ENUMERATION-1 - one public answer for every credential failure at
 *  login (staff and applicant), so the response never tells whether an
 *  account exists, is active, or has a password / OTP set. The internal code
 *  is still logged. Intentionally distinct (see the commit report):
 *  ACCOUNT_LOCKED (lockout UX), OTP_REQUIRED (first-login account answered
 *  with a password), OTP_EXPIRED (only reached with the right code). */
const INVALID_CREDENTIALS = { status: 401, message: 'Identifiants invalides.', code: 'INVALID_CREDENTIALS' };
export const handleLoginError = createErrorHandler(
  {
    ...AUTH_ERRORS,
    ACCOUNT_NOT_FOUND: INVALID_CREDENTIALS,
    ACCOUNT_INACTIVE: INVALID_CREDENTIALS,
    PASSWORD_INVALID: INVALID_CREDENTIALS,
    PASSWORD_REQUIRED: INVALID_CREDENTIALS,
    PASSWORD_NOT_SET: INVALID_CREDENTIALS,
    OTP_INVALID: INVALID_CREDENTIALS,
    OTP_NOT_GENERATED: INVALID_CREDENTIALS,
  },
  '[auth/login]'
);

export const handleUsersError = createErrorHandler(
  {
    USER_NOT_FOUND: { status: 404, message: 'Utilisateur introuvable.' },
    EMPLOYEE_CODE_EXISTS: { status: 409, message: 'Ce matricule est déjà utilise.' },
    EMAIL_EXISTS: { status: 409, message: 'Cet email est déjà utilise.' },
    SU_CANNOT_BE_DEACTIVATED: {
      status: 403,
      message: 'Le Super Admin ne peut pas être désactivé.',
    },
    ROLES_REQUIRED: { status: 400, message: 'Sélectionnez au moins un rôle.' },
    INVALID_ROLE: { status: 400, message: 'Rôle invalide ou duplique.' },
    SU_ROLE_REQUIRES_SU: {
      status: 403,
      message: 'Seul un Super Admin peut attribuer ou retirer le rôle Super Admin.',
    },
    LAST_SU_ROLE_REQUIRED: {
      status: 409,
      message: 'Impossible de retirer le dernier rôle Super Admin.',
    },
    INVALID_EMPLOYEE_CODE: { status: 400, message: 'Matricule invalide.' },
    PERSONNEL_ANAC_UNAVAILABLE: {
      status: 503,
      message: "L'annuaire Personnel ANAC est momentanément indisponible.",
    },
    PERSONNEL_ANAC_AUTH_INVALID: {
      status: 502,
      message: "La configuration d'accès à l'annuaire Personnel ANAC est invalide.",
    },
    PERSONNEL_NOT_FOUND: {
      status: 404,
      message: "Ce matricule n'existe pas dans l'annuaire Personnel ANAC.",
    },
    PERSONNEL_ANAC_RATE_LIMITED: {
      status: 429,
      message: "L'annuaire Personnel ANAC limite temporairement les requêtes.",
    },
    PERSONNEL_ANAC_UNKNOWN_ERROR: {
      status: 502,
      message: "Erreur inattendue lors de l'appel à l'annuaire Personnel ANAC.",
    },
  },
  '[users]'
);

export const handlePersonnelAnacError = createErrorHandler(
  {
    PERSONNEL_SEARCH_TOO_SHORT: {
      status: 400,
      message: 'Saisissez au moins 2 caractères pour rechercher un agent ANAC.',
    },
    INVALID_EMPLOYEE_CODE: { status: 400, message: 'Matricule invalide.' },
    PERSONNEL_ANAC_UNAVAILABLE: {
      status: 503,
      message: "L'annuaire Personnel ANAC est momentanément indisponible.",
    },
    PERSONNEL_ANAC_AUTH_INVALID: {
      status: 502,
      message: "La configuration d'accès à l'annuaire Personnel ANAC est invalide.",
    },
    PERSONNEL_NOT_FOUND: { status: 404, message: 'Agent ANAC introuvable.' },
    PERSONNEL_ANAC_RATE_LIMITED: {
      status: 429,
      message: "L'annuaire Personnel ANAC limite temporairement les requêtes.",
    },
    PERSONNEL_ANAC_UNKNOWN_ERROR: {
      status: 502,
      message: "Erreur inattendue lors de l'appel à l'annuaire Personnel ANAC.",
    },
  },
  '[personnel-anac]'
);

export const handleAccountRequestsError = createErrorHandler(
  {
    ACCOUNT_REQUEST_REJECTED: {
      status: 400,
      message: 'Demande de compte invalide.',
    },
    ACCOUNT_REQUEST_TOO_FAST: {
      status: 400,
      message: 'Veuillez patienter quelques secondes avant de soumettre le formulaire.',
    },
    ACCOUNT_REQUEST_ALREADY_PENDING: {
      status: 409,
      message: 'Une demande de compte est déjà en attente pour cet email.',
    },
    ACCOUNT_REQUEST_NOT_FOUND: { status: 404, message: 'Demande de compte introuvable.' },
    ACCOUNT_REQUEST_ALREADY_REVIEWED: {
      status: 409,
      message: 'Cette demande de compte a déjà été traitée.',
    },
    APPLICANT_EMAIL_EXISTS: {
      status: 409,
      message: 'Un compte postulant existe déjà pour cet email.',
    },
    APPLICANT_NOT_FOUND: { status: 404, message: 'Compte postulant introuvable.' },
    // ACCOUNT-V2
    INVALID_ACCOUNT_REQUEST_STATUS: { status: 400, message: 'Statut de demande invalide.' },
    PASSWORD_RESET_NOT_ALLOWED: {
      status: 409,
      message: 'Ce compte est suspendu : réactivez-le avant de réinitialiser son mot de passe.',
    },
    INVALID_APPLICANT_EMAIL: { status: 400, message: 'Adresse email invalide.' },
    APPLICANT_NAME_REQUIRED: { status: 400, message: 'Le nom complet est requis.' },
    APPLICANT_NAME_TOO_LONG: {
      status: 400,
      message: 'Le nom complet ne doit pas dépasser 200 caractères.',
    },
    INVALID_APPLICANT_PHONE: { status: 400, message: 'Téléphone invalide.' },
    APPLICANT_PHONE_TOO_LONG: {
      status: 400,
      message: 'Le téléphone ne doit pas dépasser 50 caractères.',
    },
    INVALID_CONTACT_ORDER: { status: 400, message: 'Ordre de contact invalide.' },
    ORGANISATION_NOT_FOUND: { status: 404, message: 'Organisme introuvable.' },
    ORGANISATION_ALREADY_EXISTS: {
      status: 409,
      message: 'Un organisme existe déjà avec ce nom normalise. Selectionnez-le dans la revue.',
    },
    ORGANISATION_REVIEW_REQUIRED: {
      status: 400,
      message: 'Sélectionnez un organisme existant ou créez un nouvel organisme.',
    },
    REJECTION_REASON_REQUIRED: {
      status: 400,
      message: 'Le motif de rejet est obligatoire.',
    },
    PASSWORD_TOO_SHORT: {
      status: 400,
      message: 'Le mot de passe doit contenir au moins 8 caractères.',
    },
  },
  '[account-requests]'
);

export const handleRequestsError = createErrorHandler(
  {
    REQUEST_ALREADY_ACTIVE: {
      status: 409,
      message: 'Une demande est déjà active pour cet organisme.',
    },
    REQUEST_NOT_FOUND: { status: 404, message: 'Demande introuvable.' },
    REQUEST_NOT_CANCELLABLE: {
      status: 409,
      message: 'Cette demande ne peut plus être annulée (déjà signée ou au-dela).',
    },
    APPLICANT_NOT_FOUND: { status: 404, message: 'Postulant introuvable.' },
    DG_CIRCUIT_NOT_FOUND: { status: 404, message: 'Circuit DG introuvable pour cette demande.' },
    INVALID_CIRCUIT_TRANSITION: {
      status: 409,
      message: 'Transition de statut invalide pour ce circuit.',
    },
    COURRIER_TASK_INVALID: { status: 400, message: 'Identifiant de courrier invalide.' },
    COURRIER_TASK_NOT_FOUND: { status: 404, message: 'Courrier introuvable.' },
    ...UPLOAD_ATTACH_ERRORS,
  },
  '[requests]'
);

/** WORKFLOW-FOUNDATION-1A/1B - the closure courrier refusals, shared by its
 *  routes and the courrier queue (/courriers). Readiness keeps each phase's
 *  precise refusal, worded once in the readiness policy. */
const PHASE_CLOSURE_ERRORS: ErrorMap = {
  PHASE_CLOSURE_NOT_FOUND: { status: 404, message: 'Courrier de clôture introuvable.' },
  PHASE_CLOSURE_ALREADY_EXISTS: { status: 409, message: 'Un courrier de clôture existe déjà pour cette phase.' },
  INVALID_PHASE_CLOSURE_TRANSITION: {
    status: 409,
    message: "Cette étape n'est pas possible dans l'état actuel du courrier de clôture.",
  },
  PHASE_CLOSURE_WORKFLOW_REQUIRED: {
    status: 409,
    message:
      'La clôture directe est désactivée : la phase se clôture par son courrier de clôture (dépôt, circuit DG, retour signé).',
  },
  ...Object.fromEntries(
    Object.entries(READINESS_BLOCKER_MESSAGES).map(([code, message]) => [code, { status: 409, message }])
  ),
};

export const handlePhasesError = createErrorHandler(
  {
    REQUEST_NOT_FOUND: { status: 404, message: 'Demande introuvable.' },
    REQUEST_NOT_READY_FOR_PHASE: {
      status: 409,
      message: "La demande doit être en attente de traitement avant d'ouvrir cette phase.",
    },
    DN_ANNOTATION_REQUIRED: {
      status: 409,
      message: 'L’annotation du Directeur DN doit être retournée avant l’ouverture de la phase préliminaire.',
    },
    PHASE_ALREADY_OPEN: {
      status: 409,
      message: 'Cette phase est déjà ouverte pour cette demande.',
    },
    PHASE_NOT_FOUND: { status: 404, message: 'Phase introuvable.' },
    PHASE_ALREADY_CLOSED: { status: 409, message: 'Cette phase est déjà clôturée.' },
    MEETING_NOT_RESOLVED: {
      status: 409,
      message:
        "La réunion doit d'abord être résolue (tenue, absence, ou dossier annulé) avant de clôturer la phase.",
    },
    DECLARATION_NOT_SUBMITTED: {
      status: 409,
      message:
        "Le postulant doit d'abord retourner sa déclaration de pré-évaluation remplie avant de clôturer la phase.",
    },
    PRELIMINARY_DG_RETURN_REQUIRED: {
      status: 409,
      message:
        "La déclaration de pré-évaluation doit d'abord revenir signée/visée par la DG (circuit courrier) avant de clôturer la phase.",
    },
    ...UPLOAD_ATTACH_ERRORS,
  },
  '[phases]'
);

export const handleMeetingsError = createErrorHandler(
  {
    PHASE_NOT_FOUND: { status: 404, message: 'Phase introuvable.' },
    PHASE_NOT_OPEN: {
      status: 409,
      message: 'La phase doit être ouverte pour planifier une réunion.',
    },
    MEETING_SLOT_CONFLICT: {
      status: 409,
      message: 'Cet agent DN a déjà une réunion planifiée active exactement à ce créneau.',
    },
    FORMAL_LETTER_RETURN_REQUIRED: {
      status: 409,
      message:
        'La lettre de demande formelle doit revenir signée avant de planifier la réunion formelle.',
    },
    MEETING_NOT_FOUND: { status: 404, message: 'Réunion introuvable.' },
    MEETING_NOT_SCHEDULED: {
      status: 409,
      message: "Cette réunion n'est plus au statut planifié.",
    },
    MEETING_NOT_HELD: {
      status: 409,
      message: "Le compte-rendu ne peut être envoyé qu'une fois la réunion tenue.",
    },
    // SESSION1-MEET-1 - confirmation / counter-proposal.
    MEETING_INVALID_DATE: { status: 400, message: 'Date et heure invalides.' },
    RESCHEDULE_SAME_SLOT: {
      status: 400,
      message: 'La nouvelle date doit être différente du rendez-vous actuel.',
    },
    MEETING_NOT_CONFIRMED: {
      status: 409,
      message: "Ce rendez-vous n'est pas encore confirmé par le postulant.",
    },
    MEETING_STATUS_NOT_APPLICABLE_TO_SITE_VISIT: {
      status: 409,
      message: 'Les visites sur site sont gérées depuis le workflow Cellule Inspection.',
    },
    MEETING_NOT_AWAITING_CONFIRMATION: {
      status: 409,
      message: "Ce rendez-vous n'attend plus votre réponse.",
    },
    NO_PENDING_ALTERNATE: {
      status: 409,
      message: "Aucune contre-proposition du postulant n'est en attente pour ce rendez-vous.",
    },
    ALTERNATE_IN_PAST: { status: 400, message: 'La date proposée doit être dans le futur.' },
    ALTERNATE_REMARK_REQUIRED: { status: 400, message: 'Merci de préciser une remarque.' },
    REFUSAL_REASON_REQUIRED: { status: 400, message: 'Le motif du refus est obligatoire.' },
    CONFIRMATION_NOTE_REQUIRED: {
      status: 400,
      message: 'Merci de préciser comment la confirmation a été reçue.',
    },
    ALTERNATE_SAME_AS_CURRENT: {
      status: 400,
      message: 'La date proposée doit être différente du rendez-vous proposé par la DN.',
    },
    MEETING_INVITATION_NOT_CONFIRMED: {
      status: 409,
      message: "L'invitation sera disponible une fois le rendez-vous confirmé.",
    },
    // SESSION1-MEET-2 - compte rendu and its signed return.
    MEETING_REPORT_NOT_APPLICABLE: {
      status: 409,
      message: "Une visite sur site n'a pas de compte rendu de réunion.",
    },
    MEETING_REPORT_FROZEN_SIGNED: {
      status: 409,
      message:
        'Le compte rendu ne peut plus être remplacé car une version signée a déjà été retournée par le postulant.',
    },
    MEETING_SIGNED_REPORT_ALREADY_SUBMITTED: {
      status: 409,
      message:
        'Un compte rendu signé a déjà été transmis. Pour toute correction, contactez la Direction de la Navigabilité.',
    },
    MEETING_REPORT_MISSING: {
      status: 409,
      message: "Le compte rendu de la DN n'est pas encore disponible.",
    },
    ...UPLOAD_ATTACH_ERRORS,
  },
  '[meetings]'
);

export const handlePreliminaryEvaluationError = createErrorHandler(
  {
    PHASE_NOT_FOUND: { status: 404, message: 'Phase introuvable.' },
    WRONG_PHASE: { status: 400, message: 'Cette action ne concerne que la phase préliminaire.' },
    PHASE_NOT_OPEN: { status: 409, message: 'La phase doit être ouverte.' },
    TEMPLATE_NOT_CONFIGURED: {
      status: 409,
      message: "Le modèle de déclaration de pré-évaluation n'a pas encore été configuré par la DN.",
    },
    MEETING_NOT_HELD_YET: {
      status: 409,
      message:
        "La réunion préliminaire doit d'abord être marquée tenue avant de rendre la déclaration disponible.",
    },
    NOT_YET_AVAILABLE: {
      status: 409,
      message: "La déclaration n'a pas encore été mise à disposition par la DN.",
    },
    DECLARATION_ALREADY_SUBMITTED: {
      status: 409,
      message: 'La déclaration de pré-évaluation a déjà été soumise.',
    },
    ...UPLOAD_ATTACH_ERRORS,
  },
  '[preliminary-evaluation]'
);

export const handleDevToolsError = createErrorHandler(
  {
    STATUS_NOT_FOUND: { status: 404, message: 'Statut introuvable.' },
    DEV_RESET_DISABLED: { status: 403, message: 'Les outils de développement sont désactivés.' },
    DEV_RESET_PRODUCTION_GUARD: {
      status: 403,
      message:
        'Le nettoyage développement est bloque en production sans activation explicite serveur.',
    },
    INVALID_SESSION_DURATION: {
      status: 400,
      message: 'La durée de maintenance doit être comprise entre 15 et 480 minutes.',
    },
    MAINTENANCE_SESSION_REQUIRED: {
      status: 409,
      message: 'Démarrez une session de maintenance avant de nettoyer les données.',
    },
    INVALID_CONFIRMATION: {
      status: 400,
      message: 'Confirmation invalide. Tapez NETTOYER pour continuer.',
    },
    INVALID_SCOPE: { status: 400, message: 'Catégorie de nettoyage invalide.' },
    RESET_FAILED: { status: 500, message: 'La réinitialisation a échoué.' },
  },
  '[dev-tools]'
);

export const handleSystemParametersError = createErrorHandler(
  {
    PARAMETER_NOT_FOUND: { status: 404, message: 'Paramètre introuvable.' },
    INVALID_PARAMETER_VALUE: { status: 400, message: 'Valeur de paramètre invalide.' },
  },
  '[system-parameters]'
);

export const handleFormalRequestError = createErrorHandler(
  {
    REQUEST_NOT_FOUND: { status: 404, message: 'Demande introuvable.' },
    M3_NOT_CLOSED: {
      status: 409,
      message:
        "La phase préliminaire doit être clôturée avant d'ouvrir la phase de demande formelle.",
    },
    PHASE_ALREADY_OPEN: {
      status: 409,
      message: 'Cette phase est déjà ouverte pour cette demande.',
    },
    PHASE_NOT_FOUND: { status: 404, message: 'Phase introuvable.' },
    PHASE_NOT_OPEN: { status: 409, message: 'La phase doit être ouverte.' },
    PHASE_ALREADY_CLOSED: { status: 409, message: 'Cette phase est déjà clôturée.' },
    LETTER_ALREADY_SUBMITTED: {
      status: 409,
      message: 'La lettre de demande formelle a déjà été soumise.',
    },
    LETTER_NOT_FOUND: { status: 404, message: 'Lettre de demande formelle introuvable.' },
    LETTER_NOT_TRANSMITTED: {
      status: 409,
      message:
        "La lettre de demande formelle doit d'abord être transmise à la DN avant de clôturer.",
    },
    SLOT_NOT_FOUND: { status: 404, message: 'Créneau de document introuvable pour cette phase.' },
    DOCUMENT_ALREADY_SUBMITTED: {
      status: 409,
      message: 'Ce document a déjà été soumis. Il ne peut pas être remplacé.',
    },
    FORMAL_DOCUMENT_APPLICANT_ONLY: {
      status: 403,
      message: 'Les pièces du dossier formel doivent être déposées par le postulant.',
    },
    DOCUMENTS_INCOMPLETE: {
      status: 409,
      message: 'Les 11 documents doivent tous être soumis avant de clôturer la phase.',
    },
    MEETING_NOT_RESOLVED: {
      status: 409,
      message: "La réunion formelle doit d'abord être résolue avant de clôturer la phase.",
    },
    INVALID_CIRCUIT_TRANSITION: {
      status: 409,
      message: 'Transition de statut invalide pour ce circuit.',
    },
    ...PHASE_CLOSURE_ERRORS,
    ...UPLOAD_ATTACH_ERRORS,
  },
  '[formal-request]'
);

export const handleDnAnnotationError = createErrorHandler(
  {
    REQUEST_NOT_FOUND: { status: 404, message: 'Circuit Directeur DN introuvable.' },
    PHASE_NOT_FOUND: { status: 404, message: 'Circuit Directeur DN introuvable.' },
    DN_TASK_INVALID: { status: 400, message: 'Identifiant de tâche invalide.' },
    DN_TASK_NOT_FOUND: { status: 404, message: 'Circuit Directeur DN introuvable.' },
    INVALID_CIRCUIT_TRANSITION: {
      status: 409,
      message: 'Cette étape du circuit Directeur DN n’est pas possible dans l’état actuel.',
    },
    REQUEST_NOT_AWAITING_DN_ANNOTATION: {
      status: 409,
      message: 'Ce dossier n’attend pas l’annotation du Directeur DN.',
    },
    ...UPLOAD_ATTACH_ERRORS,
  },
  '[dn-annotation]'
);

export const handleDeepEvaluationError = createErrorHandler(
  {
    ...UPLOAD_ATTACH_ERRORS,
    REQUEST_NOT_FOUND: { status: 404, message: 'Demande introuvable.' },
    M4_NOT_CLOSED: {
      status: 409,
      message:
        "La phase de demande formelle doit être clôturée avant d'ouvrir l'évaluation approfondie.",
    },
    PHASE_ALREADY_OPEN: {
      status: 409,
      message: 'Cette phase est déjà ouverte pour cette demande.',
    },
    PHASE_NOT_FOUND: { status: 404, message: 'Phase introuvable.' },
    PHASE_ALREADY_CLOSED: {
      status: 409,
      message: 'Cette phase est déjà clôturée.',
    },
    PAYMENT_NOT_FOUND: { status: 404, message: 'Paiement introuvable.' },
    INVOICE_NOT_UPLOADED: {
      status: 409,
      message:
        "La facture doit d'abord être mise en ligne par Finance avant que le postulant puisse soumettre sa preuve.",
    },
    PAYMENT_ALREADY_VALIDATED: {
      status: 409,
      message: 'Ce paiement a déjà été validé.',
    },
    PAYMENT_REJECTED_IMMUTABLE: {
      status: 409,
      message: 'Ce dossier a été rejeté ; la facture ne peut plus être modifiée.',
    },
    PAYMENT_NOT_PENDING: {
      status: 409,
      message: "La preuve de paiement doit être au statut 'en attente de validation'.",
    },
    PAYMENT_NOT_VALIDATED: {
      status: 409,
      message: 'Le paiement doit être validé avant de clôturer la phase.',
    },
    EVALUATION_NOT_FOUND: { status: 404, message: 'Évaluation introuvable.' },
    RESUBMISSION_NOT_ALLOWED: {
      status: 409,
      message: "La re-soumission n'est possible que pour les documents rejetés ou à corriger.",
    },
    DOCUMENTS_NOT_ALL_VALIDATED: {
      status: 409,
      message: 'Tous les documents doivent être validés avant de clôturer la phase.',
    },
  },
  '[deep-evaluation]'
);

export const handleSiteInspectionError = createErrorHandler(
  {
    ...UPLOAD_ATTACH_ERRORS,
    PAC_SUBMISSION_INPUT_INVALID: { status: 400, message: 'Données de soumission PAC invalides.' },
    PAC_APPLICANT_INACTIVE: { status: 403, message: 'Le compte postulant ne peut pas soumettre de PAC.' },
    PAC_PHASE_NOT_OPEN: { status: 409, message: 'La phase M6 doit être ouverte pour soumettre un PAC.' },
    PAC_M7_EXISTS: { status: 409, message: 'Un PAC ne peut plus être soumis après l’ouverture de M7.' },
    PAC_RESULT_NOT_COMPLETED: { status: 409, message: 'Le résultat complet doit être publié avant le PAC.' },
    PAC_RESULT_INTEGRITY_BROKEN: { status: 409, message: 'Le résultat publié ne passe plus les contrôles d’intégrité.' },
    PAC_SUBMISSION_STALE: { status: 409, message: 'La soumission PAC a changé. Actualisez avant de réessayer.' },
    PAC_AWAITING_REVIEW: { status: 409, message: 'Le PAC actuel est en attente d’examen.' },
    PAC_ALREADY_ACCEPTED: { status: 409, message: 'Le PAC a déjà été accepté.' },
    PAC_SUBMISSION_REPLAY_CONFLICT: { status: 409, message: 'Cette clé PAC est déjà utilisée avec un autre fichier.' },
    PAC_DOCUMENT_INVALID: { status: 409, message: 'Le PDF du PAC ne peut pas être retenu.' },
    PAC_REVIEW_INPUT_INVALID: { status: 400, message: 'Les données d’examen du PAC sont invalides.' },
    PAC_REVIEW_TEAM_MEMBERSHIP_REQUIRED: { status: 403, message: 'Seule l’équipe dossier finale active peut examiner ce PAC.' },
    PAC_REVIEW_DOSSIER_CLOSED: { status: 409, message: 'Le dossier est fermé et le PAC ne peut plus être examiné.' },
    PAC_REVIEW_PHASE_NOT_OPEN: { status: 409, message: 'La phase M6 doit être ouverte pour examiner un PAC.' },
    PAC_REVIEW_M7_EXISTS: { status: 409, message: 'Un PAC ne peut plus être examiné après l’ouverture de M7.' },
    PAC_REVIEW_RESULT_NOT_COMPLETED: { status: 409, message: 'Le dossier de résultat complet est requis avant l’examen du PAC.' },
    PAC_REVIEW_RESULT_INTEGRITY_BROKEN: { status: 409, message: 'Le dossier de résultat ne passe plus les contrôles d’intégrité.' },
    PAC_REVIEW_SUBMISSION_NOT_FOUND: { status: 404, message: 'Soumission PAC introuvable.' },
    PAC_REVIEW_SUBMISSION_STALE: { status: 409, message: 'Cette soumission PAC n’est plus la version courante.' },
    PAC_REVIEW_DOCUMENT_INVALID: { status: 409, message: 'Le PDF courant du PAC ne passe plus les contrôles d’intégrité.' },
    PAC_REVIEW_ALREADY_REVIEWED: { status: 409, message: 'Cette soumission PAC a déjà été examinée.' },
    RESULT_EVIDENCE_INPUT_INVALID: { status: 400, message: 'Les données de preuve de résultat sont invalides.' },
    RESULT_EVIDENCE_PHASE_NOT_FOUND: { status: 404, message: 'Phase d’inspection introuvable.' },
    INSPECTION_FNC_NOT_FOUND: { status: 404, message: 'FNC introuvable.' },
    INSPECTION_TEAM_MEMBERSHIP_REQUIRED: { status: 403, message: 'Seule l’équipe dossier finale peut modifier ces preuves.' },
    RESULT_EVIDENCE_PHASE_NOT_OPEN: { status: 409, message: 'La phase M6 doit être ouverte.' },
    RESULT_EVIDENCE_PHASE_PASSED: { status: 409, message: 'Le dossier a déjà dépassé la phase M6.' },
    RESULT_EVIDENCE_MANAGED_INSPECTION_REQUIRED: { status: 409, message: 'Le plan d’inspection géré est requis.' },
    RESULT_EVIDENCE_PACKAGE_REQUIRED: { status: 409, message: 'Le paquet de résultats d’inspection est requis.' },
    RESULT_EVIDENCE_PACKAGE_INTEGRITY_CONFLICT: { status: 409, message: 'Le paquet de résultats ne correspond plus au plan ou à la visite courants.' },
    RESULT_EVIDENCE_VISIT_NOT_HELD: { status: 409, message: 'La visite doit être tenue avant la saisie des résultats.' },
    RESULT_EVIDENCE_PACKAGE_COMPLETED: { status: 409, message: 'Le paquet de résultats est déjà finalisé.' },
    RESULT_EVIDENCE_STALE: { status: 409, message: 'Les preuves ont changé. Actualisez le dossier avant de réessayer.' },
    RESULT_EVIDENCE_DOCUMENT_STALE: { status: 409, message: 'Le document a changé. Actualisez le dossier avant de réessayer.' },
    RESULT_EVIDENCE_CREATION_REPLAY_CONFLICT: { status: 409, message: 'Cette clé de création FNC est déjà utilisée avec un contenu différent.' },
    RESULT_EVIDENCE_DOCUMENT_INVALID: { status: 409, message: 'Le PDF de preuve ne peut pas être retenu comme preuve valide.' },
    RESULT_EVIDENCE_CLOSURE_CR_FROZEN: { status: 409, message: 'Le CR transmis est figé depuis l’enregistrement du retour signé.' },
    RESULT_EVIDENCE_CLOSURE_CR_FINAL: { status: 409, message: 'Le retour signé du CR de clôture est déjà final.' },
    RESULT_EVIDENCE_CLOSURE_PREPARED_REQUIRED: { status: 409, message: 'Le CR préparé transmis au postulant est requis.' },
    RESULT_EVIDENCE_APPLICANT_INACTIVE: { status: 403, message: 'Le compte postulant ne peut pas déposer le CR signé.' },
    RESULT_EVIDENCE_CLOSURE_CR_DISTINCT_REQUIRED: { status: 409, message: 'Le retour signé doit être un PDF distinct du CR transmis.' },
    REQUEST_NOT_FOUND: { status: 404, message: 'Demande introuvable.' },
    M5_NOT_CLOSED: {
      status: 409,
      message:
        "L'évaluation approfondie doit être clôturée avant d'ouvrir la démonstration/inspection.",
    },
    PHASE_ALREADY_OPEN: {
      status: 409,
      message: 'Cette phase est déjà ouverte pour cette demande.',
    },
    PHASE_NOT_FOUND: { status: 404, message: 'Phase introuvable.' },
    PHASE_ALREADY_CLOSED: {
      status: 409,
      message: 'Cette phase est déjà clôturée.',
    },
    PAYMENT_NOT_FOUND: { status: 404, message: 'Paiement introuvable.' },
    INVOICE_NOT_UPLOADED: {
      status: 409,
      message: "La facture doit d'abord être mise en ligne avant que le postulant puisse soumettre sa preuve.",
    },
    PAYMENT_ALREADY_VALIDATED: {
      status: 409,
      message: 'Ce paiement a déjà été validé.',
    },
    PAYMENT_REJECTED_IMMUTABLE: {
      status: 409,
      message: 'Ce dossier a été rejeté ; la facture ne peut plus être modifiée.',
    },
    PAYMENT_NOT_PENDING: {
      status: 409,
      message: "La preuve de paiement doit être au statut 'en attente de validation'.",
    },
    PAYMENT_NOT_VALIDATED: {
      status: 409,
      message: "Le paiement doit être validé avant de soumettre l'avis d’inspection.",
    },
    SITE_VISIT_NOT_SCHEDULED: {
      status: 409,
      message: "La visite sur site doit d'abord être planifiée.",
    },
    SITE_VISIT_NOT_ASSIGNED: {
      status: 403,
      message: "Cette visite sur site n'est pas assignée à cet agent CI.",
    },
    SITE_VISIT_NOT_HELD: {
      status: 409,
      message: "La visite sur site doit être marquée 'tenue' avant de soumettre l'avis d’inspection.",
    },
    MEETING_NOT_SCHEDULED: {
      status: 409,
      message: "Cette visite n'est plus au statut planifié.",
    },
    SITE_VISIT_PAYMENT_NOT_VALIDATED: {
      status: 409,
      message: "Le paiement doit être validé par Finance avant d'enregistrer la tenue de la visite.",
    },
    VERDICT_ALREADY_SUBMITTED: {
      status: 409,
      message: 'Un avis d’inspection a déjà été soumis pour cette phase.',
    },
  },
  '[site-inspection]'
);

export const handleCertificatesError = createErrorHandler(
  {
    ...UPLOAD_ATTACH_ERRORS,
    REQUEST_NOT_FOUND: { status: 404, message: 'Demande introuvable.' },
    M6_NOT_CLOSED: {
      status: 409,
      message: 'La démonstration/inspection doit être clôturée avant d\'ouvrir la délivrance.',
    },
    PHASE_ALREADY_OPEN: {
      status: 409,
      message: 'Cette phase est déjà ouverte pour cette demande.',
    },
    PHASE_NOT_FOUND: { status: 404, message: 'Phase introuvable.' },
    PAYMENT_NOT_FOUND: { status: 404, message: 'Paiement introuvable.' },
    INVOICE_NOT_UPLOADED: {
      status: 409,
      message: "La facture doit d'abord être mise en ligne avant que le postulant puisse soumettre sa preuve.",
    },
    PAYMENT_ALREADY_VALIDATED: {
      status: 409,
      message: 'Ce paiement a déjà été validé.',
    },
    PAYMENT_REJECTED_IMMUTABLE: {
      status: 409,
      message: 'Ce dossier a été rejeté ; la facture ne peut plus être modifiée.',
    },
    PAYMENT_NOT_PENDING: {
      status: 409,
      message: "La preuve de paiement doit être au statut 'en attente de validation'.",
    },
    CERTIFICATE_ALREADY_EXISTS: {
      status: 409,
      message: 'Un certificat existe déjà pour cette demande.',
    },
    CERTIFICATE_NOT_FOUND: { status: 404, message: 'Certificat introuvable.' },
    CERTIFICATE_NOT_EDITABLE: {
      status: 409,
      message: "Ce certificat ne peut plus être modifié (statut au-delà de 'en préparation').",
    },
    ORGANISATION_NOT_FOUND: { status: 404, message: 'Organisme introuvable.' },
    INVALID_STATUS_TRANSITION: {
      status: 409,
      message: 'Transition de statut invalide pour ce certificat.',
    },
    // INSPECTION-V2H-H1
    CERTIFICATE_GENERATION_FROZEN: {
      status: 409,
      message: 'Le certificat a été imprimé : son document ne peut plus être régénéré.',
    },
    CERTIFICATE_CHANGED_DURING_GENERATION: {
      status: 409,
      message: 'Le certificat a été modifié pendant la génération. Relancez la génération.',
    },
    // ANO-05 - agreement number
    APPROVAL_REFERENCE_NUMBER_INVALID: {
      status: 400,
      message: 'Le numéro de référence de l’agrément doit être un texte de 1 à 100 caractères.',
    },
    APPROVAL_NUMBER_AUTHORITATIVE: {
      status: 409,
      message: 'Ce dossier a un numéro d’agrément validé lors de la constitution finale de l’équipe : le certificat ne peut pas porter un autre numéro.',
    },
    APPROVAL_NUMBER_MISMATCH: {
      status: 409,
      message: 'Le numéro enregistré sur le certificat diffère du numéro d’agrément validé pour ce dossier. Alignez-le avant de générer ou d’imprimer le certificat.',
    },
    // INSPECTION-V2H-H2A - M7 « Approbation documentaire »
    M7_PHASE_NOT_FOUND: { status: 404, message: 'La phase de délivrance n’est pas ouverte pour ce dossier.' },
    M7_PHASE_NOT_OPEN: { status: 409, message: 'La phase de délivrance est close : les courriers ne peuvent plus être modifiés.' },
    M7_DELIVERABLES_NOT_AVAILABLE: { status: 409, message: 'Les courriers d’approbation documentaire ne sont pas disponibles pour ce dossier.' },
    M7_DELIVERABLES_FROZEN: { status: 409, message: 'Le courrier de clôture est engagé : les courriers d’approbation documentaire ne peuvent plus être modifiés.' },
    M7_DELIVERABLE_TYPE_INVALID: { status: 400, message: 'Type de courrier inconnu.' },
    M7_APPLICABILITY_SUBJECT_INVALID: { status: 400, message: 'Sujet d’applicabilité inconnu (manuel qualité ou liste des capacités).' },
    M7_APPLICABILITY_INVALID: { status: 400, message: 'Indiquez si le document est intégré au MPM (oui ou non).' },
    M7_APPLICABILITY_REASON_REQUIRED: { status: 400, message: 'Un motif est requis pour déclarer le courrier non applicable.' },
    M7_APPLICABILITY_REASON_TOO_LONG: { status: 400, message: 'Le motif ne doit pas dépasser 1000 caractères.' },
    M7_DELIVERABLE_APPLICABILITY_PENDING: { status: 409, message: 'L’applicabilité de ce courrier doit d’abord être décidée.' },
    M7_DELIVERABLE_NOT_APPLICABLE: { status: 409, message: 'Ce courrier est déclaré non applicable.' },
    M7_DELIVERABLE_FINALIZED: { status: 409, message: 'Ce courrier a été validé et retourné au postulant : il ne peut plus être modifié.' },
    M7_DELIVERABLE_DOCUMENT_REQUIRED: { status: 409, message: 'Déposez le PDF du courrier avant de le valider.' },
    M7_DELIVERABLE_FILE_INVALID: { status: 409, message: 'Le PDF du courrier est manquant ou illisible.' },
    M7_DELIVERABLE_DOCUMENT_CONFLICT: { status: 409, message: 'Ce fichier a déjà été utilisé pour une version antérieure de ce courrier.' },
    CERTIFICATE_COLLECTION_INCONSISTENT: {
      status: 409,
      message: 'L’état de remise de ce certificat est incohérent avec la phase ou le dossier. Contactez un administrateur.',
    },
  },
  '[certificates]'
);

export const handleDocumentTemplatesError = createErrorHandler(
  {
    ...UPLOAD_ATTACH_ERRORS,
  },
  '[document-templates]'
);

/** ROLE-ANALYTICS-1B - GET /api/analytics/roles/:domain. */
export const handleRoleAnalyticsError = createErrorHandler(
  {
    INVALID_ANALYTICS_DOMAIN: { status: 400, message: 'Domaine analytique inconnu.' },
    INVALID_ANALYTICS_SCOPE: { status: 400, message: 'Périmètre analytique invalide (mine ou service).' },
    ROLE_ANALYTICS_FORBIDDEN: { status: 403, message: 'Accès refusé pour ce rôle.' },
    INVALID_ANALYTICS_PERIOD: {
      status: 400,
      message: 'Période analytique invalide (dates AAAA-MM-JJ, début avant fin, 366 jours au plus).',
    },
    ROLE_ANALYTICS_NOT_IMPLEMENTED: { status: 501, message: 'Indicateurs non encore disponibles pour ce domaine.' },
  },
  '[role-analytics]'
);

/** POST /api/seeding/run. A SeedingError carries a descriptive message (it
 *  names the seed and step for the server log), not an error code, so it
 *  cannot go through createErrorHandler. Details stay in the log only. */
export function handleSeedingError(res: Response, error: unknown): void {
  if (error instanceof SeedingError && error.code === 'LOCK_TIMEOUT') {
    res.status(409).json({
      message: 'Une vérification des données de référence est déjà en cours. Réessayez dans un instant.',
      code: 'LOCK_TIMEOUT',
    });
    return;
  }

  console.error('[seeding]', error instanceof Error ? error.message : error);
  res.status(500).json({ message: 'Impossible de créer les éléments manquants.', code: 'SEED_FAILED' });
}

export const handlePhaseClosureError = createErrorHandler(
  {
    PHASE_NOT_FOUND: { status: 404, message: 'Phase introuvable.' },
    PHASE_ALREADY_CLOSED: { status: 409, message: 'Cette phase est déjà clôturée.' },
    ...PHASE_CLOSURE_ERRORS,
    ...UPLOAD_ATTACH_ERRORS,
  },
  '[phase-closure]'
);

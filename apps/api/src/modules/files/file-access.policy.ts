/** STORAGE-0A - who may open a stored file. One pure decision used by every
 *  file route (direct GET and grant issuance), mirroring the visibility the
 *  dossier screens already enforce - never wider. */

export type FileActor =
  | { kind: 'staff'; userId: number; roles: string[] }
  | { kind: 'applicant'; applicantId: number };

/** Where a file belongs, resolved from its upload asset (file-context.ts). */
export type FileContext =
  | { kind: 'unlinked'; uploadedByUserId: number | null; uploadedByApplicantId: number | null }
  | {
      kind: 'dossier';
      ownerType: string;
      requestId: number;
      applicantId: number;
      stage: string;
      /** WORKFLOW-FOUNDATION-1B - phase_closure_document of a phase whose
       *  closure courrier exists (deposited, in the DG circuit or returned). */
      closureCourrier?: boolean;
      /** Verified current signed closure asset of a closed M3 phase only. */
      applicantSignedClosure?: boolean;
      /** Exact trusted signed external M6 closure courrier. */
      applicantSignedExternalM6Closure?: boolean;
      externalM6Closure?: boolean;
      /** Exact current Form010 slot asset explicitly referenced by its DG circuit. */
      formalGateCircuitSource?: boolean;
      /** Exact pinned audit-plan document and asset; false for superseded plans. */
      currentAuditPlan?: boolean;
      /** Exact current D2 evidence document and asset. */
      currentResultEvidence?: boolean;
      /** Live final-team membership for the requesting staff user. */
      resultEvidenceMember?: boolean;
      /** The package has its immutable completion receipt. */
      resultEvidenceCompleted?: boolean;
      /** Exact M6 phase used for package-wide delivery integrity checks. */
      resultEvidencePhaseId?: number;
      /** Exact current prepared closure CR offered for external signature. */
      preparedClosureForSignature?: boolean;
      /** Exact current signed-return CR, authoritative after completion. */
      finalClosureCr?: boolean;
      /** INSPECTION-V2F - exact pinned FB-24 courrier document and asset. */
      currentM6ClosureCourrier?: boolean;
      /** The FB-24 attempt is unsigned, not cancelled, and its DG circuit is open. */
      m6ClosureAttemptActive?: boolean;
      /** The FB-24 attempt has its trusted completion (F2). */
      m6ClosureCompleted?: boolean;
      /** INSPECTION-V2G - live Cellule Inspection oversight authority, re-read
       *  from the database (active account + role), never from the token. */
      oversightReader?: boolean;
      /** INSPECTION-V2H-H2A - the asset is the M7 letter's current version. */
      currentM7Deliverable?: boolean;
      /** The M7 letter is validated and returned to the applicant. */
      m7DeliverableFinalized?: boolean;
    }
  | { kind: 'template'; active: boolean; isCurrent: boolean }
  | { kind: 'report' }
  | { kind: 'unresolvable' };

const DN = ['dn_agent', 'dn_supervisor'];

/** Staff roles per dossier stage = the roles allowed on that stage's
 *  existing bundle endpoints. */
const STAFF_ROLES_BY_STAGE: Record<string, readonly string[]> = {
  legal_decision: ['assistant_dj', 'assistant_dn', ...DN],
  team_proposal: ['assistant_dn', ...DN],
  preliminary_proposal_dg: ['reception','assistant_dg','assistant_dn','assistant_dj',...DN],
  dg_circuit: ['reception', 'assistant_dg', ...DN],
  // SESSION1-M1-1 - Directeur DN annotation: internal ANAC working document.
  // Not reception / assistant_dg, and never the applicant (see STAFF_ONLY_STAGES).
  dn_annotation: ['assistant_dn', ...DN],
  M3: DN,
  M4: DN,
  M5: [...DN, 's5_agent'],
  // INSPECTION-V2G - no r3_agent: the Cellule Inspection reads inspection
  // documents through explicit owner grants (oversightReader), never every
  // generic M6 file (invoices, payment proofs) of every dossier.
  M6: [...DN, 's5_agent'],
  M7: [...DN, 's5_agent'],
};

/** WORKFLOW-FOUNDATION-1B - Reception / Assistant DG print the closure
 *  courrier and scan its signed return (/courriers), so they open the closure
 *  documents of a phase that has a closure courrier - never the historical
 *  closure files of phases closed before it existed. */
const CLOSURE_COURRIER_ROLES = ['reception', 'assistant_dg'];

/** Never shown in the portal today, so applicants cannot open them either. */
const STAFF_ONLY_OWNER_TYPES = new Set(['phase_closure_document', 'certificate_document', 'legal_decision', 'dossier_team_proposal']);

/** Stages whose files an applicant can never open, whatever the owner type
 *  (the Directeur DN circuit shares owner type dg_circuit_document with the
 *  applicant-visible DG circuit). */
const STAFF_ONLY_STAGES = new Set(['dn_annotation', 'legal_decision','team_proposal','preliminary_proposal_dg']);

function hasRole(actor: FileActor, roles: readonly string[]): boolean {
  return actor.kind === 'staff' && actor.roles.some((role) => roles.includes(role));
}

export function canAccessFile(actor: FileActor, context: FileContext): boolean {
  if (hasRole(actor, ['SU'])) return true;

  switch (context.kind) {
    case 'unlinked':
      return actor.kind === 'staff'
        ? context.uploadedByUserId === actor.userId
        : context.uploadedByApplicantId === actor.applicantId;

    case 'dossier':
      if (context.ownerType === 'inspection_audit_plan') {
        if (actor.kind === 'applicant') return context.applicantId === actor.applicantId && context.currentAuditPlan === true;
        // Cellule Inspection (FB-25): the current plan only, read-only.
        return hasRole(actor, DN) || (context.oversightReader === true && context.currentAuditPlan === true);
      }
      if (context.ownerType === 'inspection_m6_closure_courrier' || context.ownerType === 'inspection_m6_closure_courrier_signed') {
        if (context.currentM6ClosureCourrier !== true) return false;
        const signed = context.ownerType === 'inspection_m6_closure_courrier_signed';
        // Model B: the unsigned courrier is internal, always. The owning applicant
        // reads only the DG-signed return, once the trusted closure holds.
        if (actor.kind === 'applicant') {
          return signed && context.applicantId === actor.applicantId && context.m6ClosureCompleted === true;
        }
        if (context.resultEvidenceMember === true || hasRole(actor, DN)) return true;
        // Reception / Assistant DG work the DG circuit, and the Cellule
        // Inspection follows it read-only (FB-25): the exact pinned official
        // courrier of an open attempt, then both courriers of the trusted closure.
        if (!hasRole(actor, CLOSURE_COURRIER_ROLES) && context.oversightReader !== true) return false;
        return context.m6ClosureCompleted === true || (!signed && context.m6ClosureAttemptActive === true);
      }
      if (context.ownerType === 'inspection_fnc_pac') {
        return actor.kind === 'applicant'
          ? context.applicantId === actor.applicantId
          : context.resultEvidenceMember === true || hasRole(actor, DN) || context.oversightReader === true;
      }
      if ([
        'inspection_supervision_report', 'inspection_fnc',
        'inspection_closure_meeting_cr', 'inspection_closure_meeting_cr_signed',
      ].includes(context.ownerType)) {
        if (context.currentResultEvidence !== true) return false;
        if (actor.kind === 'applicant') {
          if (context.applicantId !== actor.applicantId) return false;
          if (context.ownerType === 'inspection_closure_meeting_cr') {
            return context.preparedClosureForSignature === true && context.resultEvidenceCompleted !== true;
          }
          if (context.ownerType === 'inspection_closure_meeting_cr_signed') {
            return context.finalClosureCr === true && context.resultEvidenceCompleted === true;
          }
          return context.resultEvidenceCompleted === true;
        }
        if (context.resultEvidenceMember === true || hasRole(actor, DN)) return true;
        // Cellule Inspection (FB-25): current report and FNCs, and the final
        // signed CR once the result is completed; never the prepared CR.
        if (context.oversightReader !== true) return false;
        if (context.ownerType === 'inspection_closure_meeting_cr') return false;
        if (context.ownerType === 'inspection_closure_meeting_cr_signed') {
          return context.finalClosureCr === true && context.resultEvidenceCompleted === true;
        }
        return true;
      }
      // INSPECTION-V2H-H1 - the generated certificate and its signed scan are
      // DN work (SU passed above). Not Finance (its M7 work is the invoice and
      // the proof, which keep the stage rule), not the CI, not Reception /
      // Assistant DG, never an applicant (collection in person, Sprint 6).
      if (context.ownerType === 'certificate_document') return hasRole(actor, DN);
      // INSPECTION-V2H-H2A - M7 acceptance / approval letters: the current
      // version only; DN (SU passed above), and the owning applicant once the
      // letter is returned. No M7 stage fallback (Finance, CI, courrier roles).
      if (context.ownerType === 'm7_document_deliverable') {
        if (context.currentM7Deliverable !== true) return false;
        return actor.kind === 'applicant'
          ? context.applicantId === actor.applicantId && context.m7DeliverableFinalized === true
          : hasRole(actor, DN);
      }
      if (actor.kind === 'applicant') {
        if (context.ownerType === 'phase_closure_document') {
          // INSPECTION-V2H-H2B - also the DG-signed M7 closure courrier, never its draft.
          return context.applicantId === actor.applicantId && (
            ((context.stage === 'M3' || context.stage === 'M7') && context.applicantSignedClosure === true)
            || (context.stage === 'M6' && context.applicantSignedExternalM6Closure === true)
          );
        }
        return (
          context.applicantId === actor.applicantId &&
          !STAFF_ONLY_OWNER_TYPES.has(context.ownerType) &&
          !STAFF_ONLY_STAGES.has(context.stage)
        );
      }
      if (context.ownerType === 'phase_closure_document' && context.externalM6Closure) return hasRole(actor, [...DN, ...CLOSURE_COURRIER_ROLES]);
      if (
        context.ownerType === 'phase_closure_document' &&
        context.closureCourrier === true &&
        hasRole(actor, CLOSURE_COURRIER_ROLES)
      ) {
        return true;
      }
      // INSPECTION-V2H-H2B - the M7 closure courrier: DN (SU passed above) and,
      // through closureCourrier above, Reception / Assistant DG. Never the M7
      // stage fallback, which would add Finance.
      if (context.ownerType === 'phase_closure_document' && context.stage === 'M7') return hasRole(actor, DN);
      if (context.ownerType === 'formal_request_document' && context.stage === 'M4'
        && context.formalGateCircuitSource === true && hasRole(actor, CLOSURE_COURRIER_ROLES)) return true;
      return hasRole(actor, STAFF_ROLES_BY_STAGE[context.stage] ?? []);

    case 'template':
      return context.active && context.isCurrent ? true : hasRole(actor, DN);

    case 'report':
      return hasRole(actor, ['dn_supervisor']);

    case 'unresolvable':
      return false;
  }
}

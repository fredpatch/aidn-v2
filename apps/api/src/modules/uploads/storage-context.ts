/** STORAGE-1B - resolves the canonical dossier location for a linked
 *  upload_assets row, and computes its canonical storage key.
 *
 *  Every path segment here is either `requests.reference` (server-generated,
 *  never mutated after creation - see the invariant note next to its
 *  generation in requests.service.ts), one of the hardcoded French phase
 *  folder constants below, a controlled category/slot slug, or the opaque
 *  filename carried over unchanged from the staging key. Nothing here is
 *  ever derived from client input, an original filename, or `moduleHint`. */
import { eq } from 'drizzle-orm';
import { db, type DbExecutor } from '../../shared/db/index.js';
import {
  certificates,
  m7DocumentDeliverables,
  inspectionAuditPlans,
  inspectionFncs,
  inspectionFncPacSubmissions,
  inspectionM6Closures,
  inspectionResultPackages,
  legalDecisionTasks,
  dossierTeamProposals,
  dgCircuitDocuments,
  formalRequestDocuments,
  meetings,
  payments,
  phases,
  preliminaryEvaluationForms,
  requests,
} from '../../shared/db/schema.js';
import type { UploadOwnerType } from './uploads.types.js';
export type DgCircuitEntityType = (typeof dgCircuitDocuments.$inferSelect)['entityType'];

/** Hardcoded French dossier folder names - do NOT derive these from
 *  MODULE_CODES or any UI translation table (approved decision). */
export const PHASE_FOLDERS = {
  M1: 'M1-circuit-dg',
  M3: 'M3-phase-preliminaire',
  M4: 'M4-demande-formelle',
  M5: 'M5-evaluation-approfondie',
  M6: 'M6-demonstration-inspection',
  M7: 'M7-delivrance',
} as const;

export type PhaseFolderCode = keyof typeof PHASE_FOLDERS;

export interface StorageContext {
  requestReference: string;
  phaseFolder: string;
  /** Server-controlled slug, e.g. 'certificates' or 'formal-documents/<slot>'. */
  categorySlug: string;
}

/** Owner types this slice ever relocates. document_template, report and the
 *  generated certificate PDF (uploadedFromApp: 'api', never attachable here
 *  in the first place) are excluded on purpose. Exported as an array (not
 *  just the Set below) so callers outside this module - e.g. the health
 *  diagnostics query in uploads.service.ts - can filter SQL with it instead
 *  of duplicating the owner-type list. */
export const RELOCATABLE_OWNER_TYPES_LIST: readonly UploadOwnerType[] = [
  'inspection_audit_plan',
  'inspection_supervision_report',
  'inspection_fnc',
  'inspection_fnc_pac',
  'inspection_closure_meeting_cr',
  'inspection_closure_meeting_cr_signed',
  'inspection_m6_closure_courrier',
  'inspection_m6_closure_courrier_signed',
  'legal_decision',
  'orientation_report_final',
  'dossier_team_proposal',
  'dg_circuit_document',
  'formal_request_document',
  'preliminary_evaluation_form',
  'payment_invoice',
  'payment_proof',
  'meeting_report',
  'meeting_report_signed',
  'phase_closure_document',
  'certificate_document',
  'm7_document_deliverable',
];

const RELOCATABLE_OWNER_TYPES: ReadonlySet<UploadOwnerType> = new Set(RELOCATABLE_OWNER_TYPES_LIST);

export function isRelocatableOwnerType(ownerType: string): ownerType is UploadOwnerType {
  return RELOCATABLE_OWNER_TYPES.has(ownerType as UploadOwnerType);
}

/** Injectable lookups, one per owner type that needs a join - kept as plain
 *  functions so tests can supply fixtures without a database. */
export interface StorageContextDeps {
  inspectionAuditPlan: (id: number) => Promise<{ reference: string } | undefined>;
  inspectionResultPackage: (id: number) => Promise<{ reference: string } | undefined>;
  inspectionFnc: (id: number) => Promise<{ reference: string; fncId: number } | undefined>;
  inspectionFncPac: (id: number) => Promise<{ reference: string; fncId: number; submissionId: number } | undefined>;
  inspectionM6Closure: (id: number) => Promise<{ reference: string } | undefined>;
  dossierTeamProposal:(id:number)=>Promise<{reference:string}|undefined>;
  legalDecision: (id: number) => Promise<{ reference: string } | undefined>;
  dgCircuitDocument: (
    id: number
  ) => Promise<{ entityType: DgCircuitEntityType; reference: string } | undefined>;
  formalRequestDocument: (id: number) => Promise<{ slot: string; reference: string } | undefined>;
  preliminaryEvaluationForm: (id: number) => Promise<{ reference: string } | undefined>;
  payment: (id: number) => Promise<{ reference: string; phaseCode: PhaseFolderCode } | undefined>;
  meetingReport: (id: number) => Promise<{ reference: string; phaseCode: PhaseFolderCode } | undefined>;
  phaseClosure: (id: number) => Promise<{ reference: string; phaseCode: PhaseFolderCode } | undefined>;
  certificate: (id: number) => Promise<{ reference: string } | undefined>;
  m7Deliverable: (id: number) => Promise<{ reference: string; deliverableType: string } | undefined>;
}

export function defaultStorageContextDeps(executor: DbExecutor = db): StorageContextDeps {
  return {
    inspectionAuditPlan: async (id) => {
      const [row] = await executor.select({ reference: requests.reference }).from(inspectionAuditPlans)
        .innerJoin(phases, eq(phases.id, inspectionAuditPlans.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId)).where(eq(inspectionAuditPlans.id, id));
      return row;
    },
    inspectionResultPackage: async (id) => {
      const [row] = await executor.select({ reference: requests.reference }).from(inspectionResultPackages)
        .innerJoin(phases, eq(phases.id, inspectionResultPackages.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId)).where(eq(inspectionResultPackages.id, id));
      return row;
    },
    inspectionFnc: async (id) => {
      const [row] = await executor.select({ reference: requests.reference, fncId: inspectionFncs.id }).from(inspectionFncs)
        .innerJoin(inspectionResultPackages, eq(inspectionResultPackages.id, inspectionFncs.resultPackageId))
        .innerJoin(phases, eq(phases.id, inspectionResultPackages.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId)).where(eq(inspectionFncs.id, id));
      return row;
    },
    inspectionFncPac: async (id) => {
      const [row] = await executor.select({ reference: requests.reference, fncId: inspectionFncs.id, submissionId: inspectionFncPacSubmissions.id })
        .from(inspectionFncPacSubmissions)
        .innerJoin(inspectionFncs, eq(inspectionFncs.id, inspectionFncPacSubmissions.fncId))
        .innerJoin(inspectionResultPackages, eq(inspectionResultPackages.id, inspectionFncs.resultPackageId))
        .innerJoin(phases, eq(phases.id, inspectionResultPackages.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(eq(inspectionFncPacSubmissions.id, id));
      return row;
    },
    inspectionM6Closure: async (id) => {
      const [row] = await executor.select({ reference: requests.reference }).from(inspectionM6Closures)
        .innerJoin(requests, eq(requests.id, inspectionM6Closures.requestId)).where(eq(inspectionM6Closures.id, id));
      return row;
    },
    dossierTeamProposal:async(id)=>{const [row]=await executor.select({reference:requests.reference}).from(dossierTeamProposals).innerJoin(requests,eq(requests.id,dossierTeamProposals.requestId)).where(eq(dossierTeamProposals.id,id));return row;},
    legalDecision: async (id) => {
      const [row] = await executor.select({ reference: requests.reference }).from(legalDecisionTasks)
        .innerJoin(requests, eq(requests.id, legalDecisionTasks.requestId)).where(eq(legalDecisionTasks.id, id));
      return row;
    },
    dgCircuitDocument: async (id) => {
      const [row] = await executor
        .select({ entityType: dgCircuitDocuments.entityType, reference: requests.reference })
        .from(dgCircuitDocuments)
        .innerJoin(requests, eq(requests.id, dgCircuitDocuments.requestId))
        .where(eq(dgCircuitDocuments.id, id));
      return row;
    },
    formalRequestDocument: async (id) => {
      const [row] = await executor
        .select({ slot: formalRequestDocuments.slot, reference: requests.reference })
        .from(formalRequestDocuments)
        .innerJoin(phases, eq(phases.id, formalRequestDocuments.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(eq(formalRequestDocuments.id, id));
      return row;
    },
    preliminaryEvaluationForm: async (id) => {
      const [row] = await executor
        .select({ reference: requests.reference })
        .from(preliminaryEvaluationForms)
        .innerJoin(phases, eq(phases.id, preliminaryEvaluationForms.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(eq(preliminaryEvaluationForms.id, id));
      return row;
    },
    payment: async (id) => {
      const [row] = await executor
        .select({ reference: requests.reference, phaseCode: phases.phaseCode })
        .from(payments)
        .innerJoin(phases, eq(phases.id, payments.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(eq(payments.id, id));
      return row;
    },
    meetingReport: async (id) => {
      const [row] = await executor
        .select({ reference: requests.reference, phaseCode: phases.phaseCode })
        .from(meetings)
        .innerJoin(phases, eq(phases.id, meetings.phaseId))
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(eq(meetings.id, id));
      return row;
    },
    phaseClosure: async (id) => {
      const [row] = await executor
        .select({ reference: requests.reference, phaseCode: phases.phaseCode })
        .from(phases)
        .innerJoin(requests, eq(requests.id, phases.requestId))
        .where(eq(phases.id, id));
      return row;
    },
    certificate: async (id) => {
      const [row] = await executor
        .select({ reference: requests.reference })
        .from(certificates)
        .innerJoin(requests, eq(requests.id, certificates.requestId))
        .where(eq(certificates.id, id));
      return row;
    },
    m7Deliverable: async (id) => {
      const [row] = await executor
        .select({ reference: requests.reference, deliverableType: m7DocumentDeliverables.deliverableType })
        .from(m7DocumentDeliverables)
        .innerJoin(requests, eq(requests.id, m7DocumentDeliverables.requestId))
        .where(eq(m7DocumentDeliverables.id, id));
      return row;
    },
  };
}

/** Resolves {requestReference, phaseFolder, categorySlug} for a linked
 *  owner, or null when the owner type is excluded from relocation
 *  (document_template, report) or the row cannot be found (already deleted,
 *  bad id - relocation callers treat null as "do nothing, log it"). */
export async function resolveStorageContext(
  ownerType: UploadOwnerType,
  ownerId: number,
  deps: StorageContextDeps = defaultStorageContextDeps()
): Promise<StorageContext | null> {
  switch (ownerType) {
    case 'inspection_audit_plan': {
      const row = await deps.inspectionAuditPlan(ownerId);
      return row ? { requestReference: row.reference, phaseFolder: PHASE_FOLDERS.M6, categorySlug: 'audit-plans' } : null;
    }
    case 'inspection_supervision_report': {
      const row = await deps.inspectionResultPackage(ownerId);
      return row ? { requestReference: row.reference, phaseFolder: PHASE_FOLDERS.M6, categorySlug: 'supervision-reports' } : null;
    }
    case 'inspection_fnc': {
      const row = await deps.inspectionFnc(ownerId);
      return row ? { requestReference: row.reference, phaseFolder: PHASE_FOLDERS.M6, categorySlug: `fncs/${row.fncId}` } : null;
    }
    case 'inspection_fnc_pac': {
      const row = await deps.inspectionFncPac(ownerId);
      return row ? { requestReference: row.reference, phaseFolder: PHASE_FOLDERS.M6, categorySlug: `fncs/${row.fncId}/pac/${row.submissionId}` } : null;
    }
    case 'inspection_closure_meeting_cr':
    case 'inspection_closure_meeting_cr_signed': {
      const row = await deps.inspectionResultPackage(ownerId);
      return row ? {
        requestReference: row.reference,
        phaseFolder: PHASE_FOLDERS.M6,
        categorySlug: ownerType === 'inspection_closure_meeting_cr'
          ? 'closure-meeting-cr/prepared'
          : 'closure-meeting-cr/signed',
      } : null;
    }
    case 'inspection_m6_closure_courrier':
    case 'inspection_m6_closure_courrier_signed': {
      const row = await deps.inspectionM6Closure(ownerId);
      return row ? {
        requestReference: row.reference,
        phaseFolder: PHASE_FOLDERS.M6,
        categorySlug: ownerType === 'inspection_m6_closure_courrier'
          ? `closure-courrier/${ownerId}/official`
          : `closure-courrier/${ownerId}/signed`,
      } : null;
    }
    case 'dossier_team_proposal': {const row=await deps.dossierTeamProposal(ownerId);return row?{requestReference:row.reference,phaseFolder:PHASE_FOLDERS.M3,categorySlug:'team-proposals'}:null;}
    case 'orientation_report_final': {
      const row = await deps.meetingReport(ownerId);
      return row ? {
        requestReference: row.reference,
        phaseFolder: PHASE_FOLDERS[row.phaseCode],
        categorySlug: row.phaseCode === 'M4' ? 'meeting-final-reports' : 'orientation-final-reports',
      } : null;
    }
    case 'legal_decision': {
      const row = await deps.legalDecision(ownerId);
      return row ? { requestReference: row.reference, phaseFolder: PHASE_FOLDERS.M3, categorySlug: 'legal-decisions' } : null;
    }
    case 'document_template':
    case 'report':
      return null;

    case 'dg_circuit_document': {
      const row = await deps.dgCircuitDocument(ownerId);
      if (!row) return null;
      // SESSION1-M1-1 - explicit: the Directeur DN annotation is an M1 document, never the M4 fallback.
      if (row.entityType === 'dn_director_annotation' || row.entityType==='pre_evaluation_dn_annotation') {
        return { requestReference: row.reference, phaseFolder: row.entityType==='dn_director_annotation'?PHASE_FOLDERS.M1:PHASE_FOLDERS.M3, categorySlug: 'annotation-dn' };
      }
      const phase: PhaseFolderCode =
        row.entityType === 'intake_request' ? 'M1' : ['pre_evaluation','pre_evaluation_proposal'].includes(row.entityType) ? 'M3' : 'M4';
      return { requestReference: row.reference, phaseFolder: PHASE_FOLDERS[phase], categorySlug: 'circuit-dg' };
    }

    case 'formal_request_document': {
      const row = await deps.formalRequestDocument(ownerId);
      if (!row) return null;
      return {
        requestReference: row.reference,
        phaseFolder: PHASE_FOLDERS.M4,
        categorySlug: `formal-documents/${row.slot}`,
      };
    }

    case 'preliminary_evaluation_form': {
      const row = await deps.preliminaryEvaluationForm(ownerId);
      if (!row) return null;
      return { requestReference: row.reference, phaseFolder: PHASE_FOLDERS.M3, categorySlug: 'preliminary-evaluation' };
    }

    case 'payment_invoice':
    case 'payment_proof': {
      const row = await deps.payment(ownerId);
      if (!row) return null;
      const categorySlug = ownerType === 'payment_invoice' ? 'payment-invoices' : 'payment-proofs';
      return { requestReference: row.reference, phaseFolder: PHASE_FOLDERS[row.phaseCode], categorySlug };
    }

    case 'meeting_report': {
      const row = await deps.meetingReport(ownerId);
      if (!row) return null;
      return { requestReference: row.reference, phaseFolder: PHASE_FOLDERS[row.phaseCode], categorySlug: 'meeting-reports' };
    }

    // SESSION1-MEET-2 - same meeting (same deps lookup), its own folder next to
    // the DN's, so the two chains never share a path.
    case 'meeting_report_signed': {
      const row = await deps.meetingReport(ownerId);
      if (!row) return null;
      return {
        requestReference: row.reference,
        phaseFolder: PHASE_FOLDERS[row.phaseCode],
        categorySlug: 'meeting-reports-signed',
      };
    }

    case 'phase_closure_document': {
      const row = await deps.phaseClosure(ownerId);
      if (!row) return null;
      return { requestReference: row.reference, phaseFolder: PHASE_FOLDERS[row.phaseCode], categorySlug: 'phase-closure' };
    }

    case 'certificate_document': {
      const row = await deps.certificate(ownerId);
      if (!row) return null;
      return { requestReference: row.reference, phaseFolder: PHASE_FOLDERS.M7, categorySlug: 'certificates' };
    }

    case 'm7_document_deliverable': {
      const row = await deps.m7Deliverable(ownerId);
      if (!row) return null;
      return { requestReference: row.reference, phaseFolder: PHASE_FOLDERS.M7, categorySlug: `approbation-documentaire/${row.deliverableType}` };
    }

    default:
      return null;
  }
}

/** Pure - the canonical dossier storage key, reusing the staging key's UUID
 *  filename (and extension) unchanged. Never re-randomizes on move. */
export function computeDossierStorageKey(context: StorageContext, stagingStorageKey: string): string {
  const filename = stagingStorageKey.split('/').pop();
  if (!filename) throw new Error('STORAGE_KEY_INVALID');
  return [
    'dossiers',
    context.requestReference,
    context.phaseFolder,
    ...context.categorySlug.split('/'),
    filename,
  ].join('/');
}

import type { DbExecutor } from '../../../shared/db/index.js';
import { loadInspectionResultFacts, toInspectionResultEvidenceView } from '../result-evidence/result-evidence.facts.js';
import type { InspectionFncPacView, InspectionResultEvidenceView } from '../result-evidence/result-evidence.types.js';
import { loadPacViewsByFnc } from './pac.facts.js';
import { areAllRequiredPacsAccepted, toPacReadinessView, type PacReadinessFncFacts, type PacReadinessView } from './pac.readiness.policy.js';

/** Latest-submission facts from the batch PAC loader (which orders by
 *  revision and validates the owned PDF: pointer, owner, asset link, file,
 *  PDF content, not trashed/orphaned). */
function fncFacts(fncId: number, pac: InspectionFncPacView | undefined): PacReadinessFncFacts {
  const latest = pac?.currentSubmission ?? null;
  return { fncId, latest: latest ? { reviewDecision: latest.reviewDecision, evidenceValid: latest.file !== null } : null };
}

/** Dossier-level readiness of a completed D3 result whose FNCs already carry
 *  their PAC views. Null before completion: the aggregate only applies to the
 *  authoritative completed result. */
export function pacReadinessOfEvidence(view: InspectionResultEvidenceView, pacs?: ReadonlyMap<number, InspectionFncPacView>): PacReadinessView | null {
  if (!view.completedAt) return null;
  const pacFacts = view.fncs.map(fnc => fncFacts(fnc.id, pacs ? pacs.get(fnc.id) : fnc.pac));
  return toPacReadinessView({
    resultCompleted: true,
    resultIntegrityValid: view.completeness.complete,
    pacs: areAllRequiredPacsAccepted(pacFacts),
  });
}

/** One authoritative loader for guards: package, FNCs, PAC submissions and
 *  their evidence, evaluated on `executor` (inside the caller's transaction,
 *  after its locks). */
export async function loadM6ClosureWorkflowReadiness(executor: DbExecutor, phaseId: number): Promise<PacReadinessView | null> {
  const view = toInspectionResultEvidenceView(await loadInspectionResultFacts(executor, phaseId, { userId: 0 }));
  if (!view?.completedAt) return null;
  const pacs = await loadPacViewsByFnc(executor, view.fncs.map(fnc => fnc.id), false);
  return pacReadinessOfEvidence(view, pacs);
}

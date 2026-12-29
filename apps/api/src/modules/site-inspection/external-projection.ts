import { and, desc, eq } from 'drizzle-orm';
import { INSPECTION_ADMIN_URL_KEY, INSPECTION_PORTAL_URL_KEY } from '@aidn/shared';
import { getInspectionApplicationUrl } from '../system-parameters/system-parameters.service.js';
import type { DbExecutor } from '../../shared/db/index.js';
import { inspectionExternalTracking, inspectionM6Closures, phaseClosureCircuits, phases, requests } from '../../shared/db/schema.js';
import { isAssignedDossierTeamMember } from '../dossier-teams/dossier-team-membership.js';
import { toPhaseClosureView } from '../phase-closure/phase-closure.service.js';
import { isDossierClosed } from '../requests/dossier-open.js';
import { activeExternalConfirmation, canConfirmExternalCompletion, hasExternalDepositEvidence } from './external-completion.service.js';
import { assertExternalAttempt, assertExternalDraft, EXTERNAL_DEPOSIT_ROLES, EXTERNAL_DELIVERY_ROLES, EXTERNAL_SIGNATURE_ROLES, hasExternalRole, loadExternalReader, trustedExternalClosureDocument } from './external-closure.policy.js';
import type { ExternalTrackingView, SiteInspectionBundle } from './site-inspection.types.js';

async function validAttempt(check: () => Promise<number>): Promise<boolean> {
  try { await check(); return true; }
  catch (error) {
    if (error instanceof Error && error.message === 'EXTERNAL_CLOSURE_PROVENANCE_INVALID') return false;
    throw error;
  }
}

/** Single-dossier drill-down. List queries never call this disk-validating projection. */
export async function externalInspectionBundle(executor: DbExecutor, phase: typeof phases.$inferSelect, audience: string, viewerId?: number): Promise<SiteInspectionBundle> {
  const [tracking] = await executor.select().from(inspectionExternalTracking).where(eq(inspectionExternalTracking.phaseId, phase.id));
  if (!tracking) throw new Error('EXTERNAL_COMPLETION_MODE_REQUIRED');
  const confirmationId = await activeExternalConfirmation(executor, phase.id, phase.requestId);
  const circuits = await executor.select().from(phaseClosureCircuits).where(eq(phaseClosureCircuits.phaseId, phase.id)).orderBy(desc(phaseClosureCircuits.id));
  const specialized = await executor.select({ circuitId: inspectionM6Closures.closureCircuitId }).from(inspectionM6Closures).where(eq(inspectionM6Closures.phaseId, phase.id));
  const specializedIds = new Set(specialized.map(row => row.circuitId));
  const circuit = circuits.find(row => row.status !== 'cancelled');
  const history = circuits.filter(row => row.status === 'cancelled' && !specializedIds.has(row.id));
  const trusted = phase.status === 'closed' ? await trustedExternalClosureDocument(executor, phase) : null;
  const pendingStatus = circuit?.status === 'submitted' || circuit?.status === 'in_signature_circuit' ? circuit.status : null;
  const validCircuit = !!confirmationId && !!circuit && pendingStatus !== null && await validAttempt(() => assertExternalAttempt(executor, phase, circuit, confirmationId));
  const validDraft = validCircuit && !!circuit && !!confirmationId && await validAttempt(() => assertExternalDraft(executor, phase, circuit, confirmationId));
  const closureState: ExternalTrackingView['closureState'] = trusted ? 'closed'
    : phase.status === 'closed' || (circuit && !validDraft) ? 'anomaly'
    : validDraft && pendingStatus ? pendingStatus
    : history.length ? 'cancelled' : 'not_started';
  const externalTracking: ExternalTrackingView = {
    confirmedAt: confirmationId ? tracking.confirmedAt : null,
    closureState,
    officialClosureTrusted: !!trusted,
    signedCourrier: audience === 'applicant' && trusted ? { fileUrl: trusted.fileUrl, originalName: trusted.originalName, mimeType: trusted.mimeType, sizeBytes: trusted.sizeBytes } : null,
  };
  const bundle: SiteInspectionBundle = {
    managementMode: 'external',
    externalTracking,
    phase: { id: phase.id, status: phase.status, openedAt: phase.openedAt, closedAt: phase.closedAt },
    payment: null, siteVisit: null, inspection: null,
  };
  // M6-EXT-07A - the applicant gets its own application address, never the staff one.
  if (audience === 'applicant') externalTracking.applicationUrl = await getInspectionApplicationUrl(INSPECTION_PORTAL_URL_KEY);
  // Finance, oversight and applicant receive administrative monitoring only.
  if (audience !== 'dn' && audience !== 'courrier') return bundle;
  const reader = await loadExternalReader(executor, viewerId);
  const hasRole = (allowed: readonly string[]) => hasExternalRole(reader.active, reader.roles, allowed);
  if (!hasRole(EXTERNAL_DELIVERY_ROLES) && !hasRole(EXTERNAL_SIGNATURE_ROLES)) return bundle;
  externalTracking.applicationUrl = await getInspectionApplicationUrl(INSPECTION_ADMIN_URL_KEY);
  const assigned = !!viewerId && await isAssignedDossierTeamMember(executor, phase.requestId, viewerId);
  const confirmationAuthority = canConfirmExternalCompletion(reader.active, reader.roles, assigned);
  const [request] = await executor.select({ status: requests.status }).from(requests).where(eq(requests.id, phase.requestId));
  const [m7] = await executor.select({ id: phases.id }).from(phases).where(and(eq(phases.requestId, phase.requestId), eq(phases.phaseCode, 'M7')));
  const hasDeposit = await hasExternalDepositEvidence(executor, phase);
  const dossierOpen = !!request && !isDossierClosed(request.status);
  const phaseOpen = dossierOpen && phase.status === 'open' && !m7;
  const closureReady = phaseOpen && confirmationId !== null;
  const depositRole = hasRole(EXTERNAL_DEPOSIT_ROLES);
  const signatureRole = hasRole(EXTERNAL_SIGNATURE_ROLES);
  Object.assign(externalTracking, {
    signedCourrier: trusted ? { fileUrl: trusted.fileUrl, originalName: trusted.originalName, mimeType: trusted.mimeType, sizeBytes: trusted.sizeBytes } : null,
    confirmationId,
    externalReference: confirmationId ? tracking.externalReference : null,
    externalCompletedOn: confirmationId ? tracking.externalCompletedOn : null,
    ...(confirmationAuthority ? { confirmedByUserId: confirmationId ? tracking.confirmedByUserId : null, confirmationNote: confirmationId ? tracking.confirmationNote : null } : {}),
    hasHistoricalDeposit: hasDeposit,
    closure: circuit && (validDraft || trusted) ? toPhaseClosureView(circuit) : null,
    history: history.map(row => {
      const { id, phaseId, requestId, status, submittedAt, signatureSentAt, signedAt } = toPhaseClosureView(row);
      return { id, phaseId, requestId, status, submittedAt, signatureSentAt, signedAt };
    }),
  });
  bundle.capabilities = {
    canUploadPlan: false, canConfirmPlan: false, canRequestRevision: false, canSendInvoice: false,
    canMarkInspectionPerformed: false, canSubmitLegacyVerdict: false,
    canConfirmExternalCompletion: phaseOpen && confirmationAuthority && !hasDeposit && !tracking.confirmedAt,
    canRevokeExternalCompletion: closureReady && confirmationAuthority && !hasDeposit,
    canDeposit: closureReady && depositRole && !circuit,
    canSendToDg: closureReady && validDraft && signatureRole && circuit?.status === 'submitted',
    canRecordSignedReturn: closureReady && validDraft && signatureRole && circuit?.status === 'in_signature_circuit',
    canCancel: closureReady && validCircuit && depositRole,
    canOpenM7: dossierOpen && !m7 && !!trusted && hasRole(EXTERNAL_DELIVERY_ROLES),
  };
  return bundle;
}

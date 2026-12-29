import { and, eq, inArray, ne } from 'drizzle-orm';
import type { DbExecutor, DbTx } from '../../shared/db/index.js';
import { auditLogs, documentVersions, inspectionExternalTracking, inspectionM6Closures, phaseClosureCircuits, phases, requests, uploadAssets, userRoles, users } from '../../shared/db/schema.js';
import { fileAddress } from '@aidn/shared';
import { isDossierClosed } from '../requests/dossier-open.js';
import { assertValidM7ClosurePdf } from '../certificates/closure/m7-closure.trust.js';
import { validPinnedPdf } from './m6-closure/m6-closure.trust.js';
import { activeExternalConfirmation } from './external-completion.service.js';
import { resolveInspectionManagementMode } from './external-tracking.js';
import type { PreparedAttachment } from '../uploads/upload-attachment.js';

type Phase = typeof phases.$inferSelect;
type Circuit = typeof phaseClosureCircuits.$inferSelect;
type ClosurePhase = Pick<Phase, 'id' | 'requestId'>;

export const EXTERNAL_DEPOSIT_ROLES = ['dn_supervisor', 'SU'];
export const EXTERNAL_SIGNATURE_ROLES = ['reception', 'assistant_dg', 'SU'];
export const EXTERNAL_DELIVERY_ROLES = ['dn_agent', 'dn_supervisor', 'SU'];

export function hasExternalRole(active: boolean, roles: readonly string[], allowed: readonly string[]): boolean {
  return active && roles.some(role => allowed.includes(role));
}

export async function loadExternalReader(executor: DbExecutor, userId: number | undefined) {
  if (!userId) return { active: false, roles: [] as string[] };
  const [account] = await executor.select({ active: users.active }).from(users).where(eq(users.id, userId));
  const roles = account?.active ? await executor.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId)) : [];
  return { active: account?.active === true, roles: roles.map(row => row.role as string) };
}

export async function externalClosureBlocker(executor: DbExecutor, phase: ClosurePhase): Promise<string | null> {
  if (await resolveInspectionManagementMode(phase.id, executor) !== 'external') return 'EXTERNAL_COMPLETION_MODE_REQUIRED';
  const [request] = await executor.select().from(requests).where(eq(requests.id, phase.requestId));
  if (!request || isDossierClosed(request.status)) return 'DOSSIER_CLOSED';
  if (!(await activeExternalConfirmation(executor, phase.id, phase.requestId))) return 'EXTERNAL_COMPLETION_NOT_CONFIRMED';
  const [m7] = await executor.select({ id: phases.id }).from(phases).where(and(eq(phases.requestId, phase.requestId), eq(phases.phaseCode, 'M7')));
  return m7 ? 'EXTERNAL_COMPLETION_M7_EXISTS' : null;
}

/** The caller holds the dossier and M6 locks before authority and tracking. */
export async function lockExternalClosure(tx: DbTx, phase: Phase, actor: number, roles: string[], allowClosed = false): Promise<number> {
  await assertExternalActor(tx, actor, roles);
  await tx.select().from(inspectionExternalTracking).where(eq(inspectionExternalTracking.phaseId, phase.id)).for('update');
  if (!allowClosed && phase.status !== 'open') throw new Error('PHASE_ALREADY_CLOSED');
  const blocker = await externalClosureBlocker(tx, phase);
  // A closed phase can only reach a read-only exact return/cancellation replay.
  if (blocker && !(allowClosed && phase.status === 'closed' && blocker === 'EXTERNAL_COMPLETION_M7_EXISTS')) throw new Error(blocker);
  const confirmationId = await activeExternalConfirmation(tx, phase.id, phase.requestId);
  if (!confirmationId) throw new Error('EXTERNAL_COMPLETION_NOT_CONFIRMED');
  return confirmationId;
}

export async function assertExternalActor(tx: DbTx, actor: number, allowed: string[]): Promise<void> {
  const [user] = await tx.select().from(users).where(eq(users.id, actor)).for('share');
  const roles = await tx.select().from(userRoles).where(eq(userRoles.userId, actor));
  if (!hasExternalRole(user?.active === true, roles.map(row => row.role), allowed)) throw new Error('EXTERNAL_CLOSURE_FORBIDDEN');
}

export async function assertExternalClosurePdf(tx: DbTx, attachment: PreparedAttachment, actor: number): Promise<void> {
  if (attachment.actor.kind !== 'staff' || attachment.actor.userId !== actor) throw new Error('UPLOAD_ASSET_NOT_OWNED');
  const [asset] = await tx.select().from(uploadAssets).where(eq(uploadAssets.id, attachment.assetId)).for('update');
  if (!asset || attachment.fileUrl !== asset.fileUrl || attachment.mimeType !== asset.mimeType || attachment.uploadedByUserId !== actor || asset.uploadedByUserId !== actor) throw new Error('UPLOAD_ASSET_NOT_OWNED');
  try { await assertValidM7ClosurePdf(tx, attachment.assetId); }
  catch (error) {
    if (error instanceof Error && error.message === 'M7_CLOSURE_FILE_INVALID') throw new Error('EXTERNAL_CLOSURE_FILE_INVALID');
    throw error;
  }
}

async function currentDocument(executor: DbExecutor, phaseId: number, url: string | null, uploader: number) {
  if (!url) return null;
  const [found] = await executor.select({ document: documentVersions, asset: uploadAssets }).from(documentVersions)
    .innerJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl))
    .where(and(eq(documentVersions.ownerType, 'phase_closure_document'), eq(documentVersions.ownerId, phaseId), eq(documentVersions.isCurrent, true), eq(documentVersions.fileUrl, url)));
  return found && found.document.uploadedBy === uploader && found.asset.uploadedByUserId === uploader
    ? validPinnedPdf(found.document, found.asset, 'phase_closure_document', phaseId) : null;
}

async function circuitEvidence(executor: DbExecutor, phase: Phase, circuit: Circuit, confirmationId: number) {
  if (circuit.phaseId !== phase.id || circuit.requestId !== phase.requestId || circuit.status === 'cancelled') return null;
  const [specialized] = await executor.select({ id: inspectionM6Closures.id }).from(inspectionM6Closures).where(eq(inspectionM6Closures.closureCircuitId, circuit.id));
  if (specialized) return null;
  const rows = await executor.select().from(auditLogs).where(and(eq(auditLogs.requestId, phase.requestId), eq(auditLogs.module, 'M6'), inArray(auditLogs.action, ['PHASE_CLOSURE_CREATED', 'PHASE_CLOSURE_SENT_TO_DG', 'PHASE_CLOSURE_RETURNED', 'PHASE_CLOSED'])));
  const event = (action: string, entityId: number) => {
    const matches = rows.filter(row => row.action === action && row.entityId === entityId);
    if (matches.length !== 1) return null;
    const row = matches[0], details = row.details as Record<string, unknown>;
    return row.userId && details?.closureId === circuit.id && details.phaseId === phase.id && details.requestId === phase.requestId && details.phaseCode === 'M6' && details.confirmationId === confirmationId ? { row, details } : null;
  };
  const deposit = event('PHASE_CLOSURE_CREATED', circuit.id);
  if (!deposit || deposit.row.userId !== circuit.createdBy || deposit.row.id <= confirmationId || deposit.details.draftDocumentUrl !== circuit.draftDocumentUrl || deposit.details.submittedAt !== circuit.submittedAt.toISOString() || typeof deposit.details.draftDocumentVersionId !== 'number') return null;
  const sent = event('PHASE_CLOSURE_SENT_TO_DG', circuit.id);
  if (circuit.status === 'submitted' && rows.some(row => row.action === 'PHASE_CLOSURE_SENT_TO_DG' && row.entityId === circuit.id)) return null;
  if (circuit.status !== 'submitted' && (!sent || !circuit.signatureSentAt || circuit.signatureSentAt < circuit.submittedAt || sent.row.id <= deposit.row.id || sent.details.signatureSentAt !== circuit.signatureSentAt.toISOString() || sent.details.draftDocumentVersionId !== deposit.details.draftDocumentVersionId)) return null;
  if (circuit.status !== 'signed_returned' && rows.some(row => (row.action === 'PHASE_CLOSURE_RETURNED' && row.entityId === circuit.id) || (row.action === 'PHASE_CLOSED' && row.entityId === phase.id))) return null;
  return { deposit, sent, returned: event('PHASE_CLOSURE_RETURNED', circuit.id), closed: event('PHASE_CLOSED', phase.id) };
}

/** Cancellation needs a proven attempt even when the PDF itself is damaged. */
export async function assertExternalAttempt(executor: DbExecutor, phase: Phase, circuit: Circuit, confirmationId: number): Promise<number> {
  const evidence = await circuitEvidence(executor, phase, circuit, confirmationId);
  if (!evidence || evidence.returned || evidence.closed) throw new Error('EXTERNAL_CLOSURE_PROVENANCE_INVALID');
  return Number(evidence.deposit.details.draftDocumentVersionId);
}

export async function assertExternalDraft(executor: DbExecutor, phase: Phase, circuit: Circuit, confirmationId: number): Promise<number> {
  const version = await assertExternalAttempt(executor, phase, circuit, confirmationId);
  const draft = await currentDocument(executor, phase.id, circuit.draftDocumentUrl, circuit.createdBy);
  if (!draft || draft.documentVersionId !== version) throw new Error('EXTERNAL_CLOSURE_PROVENANCE_INVALID');
  return draft.documentVersionId;
}

/** One trusted document for both M7 authority and applicant file visibility. */
export async function trustedExternalClosureDocument(executor: DbExecutor, phase: Phase) {
  if (phase.status !== 'closed' || !phase.closedAt || phase.phaseCode !== 'M6' || await resolveInspectionManagementMode(phase.id, executor) !== 'external') return null;
  const confirmationId = await activeExternalConfirmation(executor, phase.id, phase.requestId);
  if (!confirmationId) return null;
  const [circuit] = await executor.select().from(phaseClosureCircuits).where(and(eq(phaseClosureCircuits.phaseId, phase.id), ne(phaseClosureCircuits.status, 'cancelled')));
  if (!circuit || circuit.status !== 'signed_returned' || !circuit.signedAt || !circuit.signatureSentAt || circuit.signedAt < circuit.signatureSentAt || circuit.signedAt.getTime() !== phase.closedAt.getTime() || circuit.signedDocumentUrl !== phase.closureDocumentUrl || circuit.signedDocumentUrl === circuit.draftDocumentUrl) return null;
  const evidence = await circuitEvidence(executor, phase, circuit, confirmationId);
  if (!evidence?.sent || !evidence.returned?.row.userId || !evidence.closed) return null;
  const signed = await currentDocument(executor, phase.id, circuit.signedDocumentUrl, evidence.returned.row.userId);
  if (!signed) return null;
  const { deposit, sent, returned, closed } = evidence;
  const [historical] = await executor.select({ draft: documentVersions, asset: uploadAssets }).from(documentVersions)
    .innerJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl)).where(eq(documentVersions.id, Number(deposit.details.draftDocumentVersionId)));
  if (!historical) return null;
  const { draft, asset } = historical;
  const valid = draft.ownerType === 'phase_closure_document' && draft.ownerId === phase.id && draft.fileUrl === circuit.draftDocumentUrl && !draft.isCurrent && !!draft.trashedAt &&
    asset.linkedOwnerType === 'phase_closure_document' && asset.linkedOwnerId === phase.id && asset.fileUrl === fileAddress(asset.id) && draft.mimeType === 'application/pdf' && asset.mimeType === 'application/pdf' &&
    draft.uploadedBy === circuit.createdBy && asset.uploadedByUserId === circuit.createdBy &&
    sent.row.id < returned.row.id && returned.row.id < closed.row.id && returned.row.userId === closed.row.userId &&
    [returned, closed].every(event => event.details.signedDocumentVersionId === signed.documentVersionId && event.details.draftDocumentVersionId === draft.id && event.details.signedDocumentUrl === circuit.signedDocumentUrl && event.details.closedAt === phase.closedAt!.toISOString());
  return valid ? signed : null;
}

export async function hasTrustedExternalClosure(executor: DbExecutor, phase: Phase): Promise<boolean> {
  return !!(await trustedExternalClosureDocument(executor, phase));
}

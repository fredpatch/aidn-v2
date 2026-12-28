import fs from 'node:fs/promises';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { assertInternalInspection } from '../external-tracking.js';
import { db, type DbExecutor } from '../../../shared/db/index.js';
import { documentVersions, inspectionAuditPlans, meetings, payments, phases, requests, uploadAssets, userRoles, users } from '../../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../../shared/uploads-root.js';
import { logAudit } from '../../auth/auth.service.js';
import { resolveStoragePath } from '../../files/file-delivery.js';
import { relocateDossierAssetAfterCommit } from '../../files/relocate-asset.js';
import { assertDossierOpen, isDossierClosed } from '../../requests/dossier-open.js';
import { claimUploadAsset, linkLockedAsset, prepareUploadAttachment, versionValues } from '../../uploads/upload-attachment.js';
import { validateFileContent } from '../../uploads/file-content-validation.js';
import { loadCurrentAuditPlan } from './audit-plan.facts.js';
import { lockAssignedDossierTeamMember } from '../../dossier-teams/dossier-team-membership.js';
import { verifyAuditPlanDocument as verifiedDocument } from './audit-plan.evidence.js';
import { loadInspectionInvoiceDecisions } from './audit-plan.invoice.js';
export { loadCurrentAuditPlan } from './audit-plan.facts.js';
import type { AuditPlanReadModel, AuditPlanView, UploadAuditPlanCommand } from './audit-plan.types.js';

type Plan = typeof inspectionAuditPlans.$inferSelect;
type Payment = typeof payments.$inferSelect;
const OWNER = 'inspection_audit_plan' as const;
const DN_ROLES = ['dn_agent', 'dn_supervisor', 'SU'] as const;

function positiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function parseAuditPlanCommand(phaseId: number, input: unknown): UploadAuditPlanCommand {
  const value = input as Partial<UploadAuditPlanCommand> | null;
  if (!value || !positiveId(phaseId) || !positiveId(value.uploadAssetId) || !positiveId(value.assignedInspectorId)
    || !(value.expectedCurrentPlanId === null || positiveId(value.expectedCurrentPlanId))
    || typeof value.location !== 'string' || !value.location.trim() || value.location.trim().length > 500
    || typeof value.scope !== 'string' || !value.scope.trim() || value.scope.trim().length > 4000) throw new Error('AUDIT_PLAN_INPUT_INVALID');
  const parseDate = (v: unknown): Date | null => typeof v === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(new Date(v).getTime()) ? new Date(v) : null;
  const start = parseDate(value.plannedStartAt), end = value.plannedEndAt === null ? null : parseDate(value.plannedEndAt);
  if (!start || (value.plannedEndAt !== null && !end) || (end && end <= start)) throw new Error('AUDIT_PLAN_INPUT_INVALID');
  return { phaseId, uploadAssetId: value.uploadAssetId, expectedCurrentPlanId: value.expectedCurrentPlanId,
    assignedInspectorId: value.assignedInspectorId, plannedStartAt: start.toISOString(), plannedEndAt: end?.toISOString() ?? null,
    location: value.location.trim(), scope: value.scope.trim() };
}

function frozen(payment: Payment): boolean {
  return payment.status !== 'awaiting_invoice' || !!(payment.invoiceFileUrl || payment.invoiceUploadedAt || payment.proofFileUrl
    || payment.proofUploadedAt || payment.validatedAt || payment.validatedBy || payment.rejectionAction || payment.rejectionReason);
}

async function assertUploader(executor: DbExecutor, userId: number): Promise<void> {
  const [actor] = await executor.select({ id: users.id }).from(users).innerJoin(userRoles, eq(userRoles.userId, users.id))
    .where(and(eq(users.id, userId), eq(users.active, true), inArray(userRoles.role, [...DN_ROLES]))).limit(1);
  if (!actor) throw new Error('AUDIT_PLAN_UPLOAD_FORBIDDEN');
}

export async function auditPlanView(executor: DbExecutor, plan: Plan): Promise<AuditPlanView> {
  const evidence = await verifiedDocument(executor, plan);
  return { planId: plan.id, versionNumber: plan.versionNumber, documentVersionId: plan.documentVersionId,
    documentAddress: evidence?.address ?? null, plannedStartAt: plan.plannedStartAt, plannedEndAt: plan.plannedEndAt,
    location: plan.location, scope: plan.scope, assignedInspectorId: plan.assignedInspectorId, uploadedBy: plan.uploadedBy,
    uploadedAt: plan.uploadedAt, applicantStatus: plan.applicantStatus, applicantComment: plan.applicantComment,
    respondedByApplicantId: plan.respondedByApplicantId, respondedAt: plan.respondedAt, supersededAt: plan.supersededAt, siteVisitId: plan.siteVisitId };
}

export async function loadAuditPlanReadModel(phaseId: number, includeHistory: boolean): Promise<AuditPlanReadModel> {
  const [context] = await db.select({ phase: phases, request: requests }).from(phases).innerJoin(requests, eq(requests.id, phases.requestId)).where(eq(phases.id, phaseId));
  if (!context || context.phase.phaseCode !== 'M6') throw new Error('PHASE_NOT_FOUND');
  const [payment] = await db.select().from(payments).where(eq(payments.phaseId, phaseId));
  const [next] = await db.select({ id: phases.id }).from(phases).where(and(eq(phases.requestId, context.phase.requestId), eq(phases.phaseCode, 'M7'))).limit(1);
  const current = await loadCurrentAuditPlan(db, phaseId);
  const currentAuditPlan = current ? await auditPlanView(db, current) : null;
  const readOnly = context.phase.status !== 'open' || isDossierClosed(context.request.status) || !!next;
  const financial = !!payment && frozen(payment);
  const allPlans = await db.select().from(inspectionAuditPlans).where(eq(inspectionAuditPlans.phaseId, phaseId));
  const visits = await db.select().from(meetings).where(and(eq(meetings.phaseId, phaseId), eq(meetings.meetingType, 'site_visit')));
  const known = new Set(allPlans.flatMap(plan => plan.siteVisitId ? [plan.siteVisitId] : []));
  const legacyVisit = visits.some(visit => !known.has(visit.id));
  const linked = current?.siteVisitId ? visits.find(visit => visit.id === current.siteVisitId) : null;
  const incompatibleVisit = !!current?.siteVisitId && (!linked || linked.status !== 'scheduled');
  const planningBlocker = current && !currentAuditPlan?.documentAddress ? 'AUDIT_PLAN_EVIDENCE_REQUIRED' : legacyVisit ? 'AUDIT_PLAN_LEGACY_VISIT_CONFLICT' : incompatibleVisit ? 'AUDIT_PLAN_VISIT_INTEGRITY_CONFLICT' : null;
  const invoice = (await loadInspectionInvoiceDecisions(db, [phaseId])).get(phaseId);
  const canRespond = !readOnly && !!payment && !financial && !!currentAuditPlan?.documentAddress && current?.applicantStatus === 'pending_response' && !visits.some(visit => visit.status !== 'rescheduled');
  const history = includeHistory ? await db.select().from(inspectionAuditPlans).where(and(eq(inspectionAuditPlans.phaseId, phaseId), sql`${inspectionAuditPlans.supersededAt} IS NOT NULL`)).orderBy(desc(inspectionAuditPlans.versionNumber)) : [];
  return { currentAuditPlan, ...(includeHistory ? { auditPlanHistory: await Promise.all(history.map(row => auditPlanView(db, row))) } : {}),
    planningStage: readOnly ? 'read_only' : financial && !current ? 'historical_continuation' : payment?.status === 'validated' ? 'payment_validated'
      : payment?.status === 'pending_validation' ? 'proof_pending_validation' : payment?.invoiceFileUrl ? 'awaiting_payment'
      : current?.applicantStatus === 'revision_requested' ? 'revision_requested' : invoice?.allowed ? 'invoice_available' : current ? 'awaiting_applicant_response' : 'plan_required',
    planningBlocker, capabilities: { canUploadPlan: includeHistory && !readOnly && !!payment && !financial && !legacyVisit && !incompatibleVisit,
      canConfirmPlan: !includeHistory && canRespond, canRequestRevision: !includeHistory && canRespond, canSendInvoice: invoice?.allowed ?? false } };
}

/** Transmission, supersession and exact linked-visit retirement commit together. */
export async function uploadAuditPlan(input: UploadAuditPlanCommand, actorUserId: number): Promise<AuditPlanView> {
  const command = parseAuditPlanCommand(input.phaseId, input);
  await assertUploader(db, actorUserId);
  const attachment = await prepareUploadAttachment(command.uploadAssetId, { kind: 'staff', userId: actorUserId }, { acceptedMimeTypes: ['application/pdf'] });
  const created = await db.transaction(async tx => {
    const [initialPhase] = await tx.select().from(phases).where(eq(phases.id, command.phaseId));
    if (!initialPhase || initialPhase.phaseCode !== 'M6') throw new Error('PHASE_NOT_FOUND');
    await assertInternalInspection(tx, command.phaseId);
    const [payment] = await tx.select().from(payments).where(eq(payments.phaseId, command.phaseId)).for('update');
    if (!payment) throw new Error('PAYMENT_NOT_FOUND');
    await tx.select({ id: requests.id }).from(requests).where(eq(requests.id, initialPhase.requestId)).for('share');
    await assertDossierOpen(tx, initialPhase.requestId);
    const [phase] = await tx.select().from(phases).where(eq(phases.id, command.phaseId)).for('update');
    if (phase.status !== 'open') throw new Error('PHASE_ALREADY_CLOSED');
    const [next] = await tx.select({ id: phases.id }).from(phases).where(and(eq(phases.requestId, phase.requestId), eq(phases.phaseCode, 'M7'))).limit(1);
    if (next) throw new Error('AUDIT_PLAN_PHASE_PASSED');
    if (frozen(payment)) throw new Error('AUDIT_PLAN_FROZEN_INVOICED');
    await assertUploader(tx, actorUserId);
    if (!(await lockAssignedDossierTeamMember(tx, phase.requestId, command.assignedInspectorId)))
      throw new Error('AUDIT_PLAN_INSPECTOR_INVALID');
    const all = await tx.select().from(inspectionAuditPlans).where(eq(inspectionAuditPlans.phaseId, phase.id)).orderBy(inspectionAuditPlans.id).for('update');
    const current = await loadCurrentAuditPlan(tx, phase.id);
    const visits = await tx.select().from(meetings).where(and(eq(meetings.phaseId, phase.id), eq(meetings.meetingType, 'site_visit'))).orderBy(meetings.id).for('update');
    const known = new Set(all.flatMap(plan => plan.siteVisitId ? [plan.siteVisitId] : []));
    if (visits.some(visit => !known.has(visit.id))) throw new Error('AUDIT_PLAN_LEGACY_VISIT_CONFLICT');
    const retire = current?.siteVisitId ? visits.find(visit => visit.id === current.siteVisitId) : null;
    if (current?.siteVisitId && (!retire || retire.status !== 'scheduled')) throw new Error('AUDIT_PLAN_VISIT_INTEGRITY_CONFLICT');
    const [asset] = await tx.select().from(uploadAssets).where(eq(uploadAssets.id, attachment.assetId)).for('update');
    if (current && asset?.linkedOwnerType === OWNER && asset.linkedOwnerId === current.id) {
      const same = current.plannedStartAt.getTime() === new Date(command.plannedStartAt).getTime()
        && (current.plannedEndAt?.getTime() ?? null) === (command.plannedEndAt ? new Date(command.plannedEndAt).getTime() : null)
        && current.location === command.location && current.scope === command.scope && current.assignedInspectorId === command.assignedInspectorId;
      const valid = await verifiedDocument(tx, current);
      if (same && valid?.assetId === attachment.assetId) return current;
      throw new Error('AUDIT_PLAN_STALE');
    }
    if ((current?.id ?? null) !== command.expectedCurrentPlanId) throw new Error('AUDIT_PLAN_STALE');
    const reserved = await tx.execute<{ id: number }>(sql`SELECT nextval(pg_get_serial_sequence('inspection_audit_plans','id'))::integer AS id`);
    const id = reserved.rows[0].id, target = { ownerType: OWNER, ownerId: id };
    await claimUploadAsset(tx, attachment, target, { acceptedMimeTypes: ['application/pdf'] });
    const filePath = asset && resolveStoragePath(UPLOADS_ROOT, asset.storageKey);
    if (!filePath || !asset) throw new Error('UPLOAD_FILE_MISSING');
    const stat = await fs.stat(filePath).catch(() => null);
    if (!stat?.isFile() || stat.size !== asset.sizeBytes || stat.size === 0) throw new Error('UPLOAD_FILE_MISSING');
    await validateFileContent({ filePath, originalName: asset.originalName, declaredMime: asset.mimeType });
    const [document] = await tx.insert(documentVersions).values(versionValues(attachment, OWNER, id)).returning();
    const now = new Date();
    if (retire) await tx.update(meetings).set({ status: 'rescheduled' }).where(eq(meetings.id, retire.id));
    if (current) await tx.update(inspectionAuditPlans).set({ supersededAt: now }).where(eq(inspectionAuditPlans.id, current.id));
    const [plan] = await tx.insert(inspectionAuditPlans).values({ id, phaseId: phase.id,
      versionNumber: Math.max(0, ...all.map(row => row.versionNumber)) + 1, documentVersionId: document.id,
      plannedStartAt: new Date(command.plannedStartAt), plannedEndAt: command.plannedEndAt ? new Date(command.plannedEndAt) : null,
      location: command.location, scope: command.scope, assignedInspectorId: command.assignedInspectorId, uploadedBy: actorUserId,
      uploadedAt: now, applicantStatus: 'pending_response' }).returning();
    await linkLockedAsset(tx, attachment.assetId, target);
    if (!(await verifiedDocument(tx, plan))) throw new Error('AUDIT_PLAN_EVIDENCE_REQUIRED');
    const previousEvidence = current ? await verifiedDocument(tx, current) : null;
    const details = { requestId: phase.requestId, phaseId: phase.id, planId: plan.id, versionNumber: plan.versionNumber,
      documentVersionId: document.id, uploadAssetId: attachment.assetId, actorUserId, previousPlanId: current?.id ?? null };
    if (current) await logAudit({ userId: actorUserId, requestId: phase.requestId, module: 'M6', action: 'AUDIT_PLAN_SUPERSEDED', entityId: current.id,
      details: { ...details, planId: current.id, versionNumber: current.versionNumber, documentVersionId: current.documentVersionId,
        uploadAssetId: previousEvidence?.assetId ?? null, replacementPlanId: plan.id, supersededAt: now.toISOString() } }, tx);
    await logAudit({ userId: actorUserId, requestId: phase.requestId, module: 'M6', action: 'AUDIT_PLAN_UPLOADED', entityId: plan.id, details }, tx);
    return plan;
  });
  await relocateDossierAssetAfterCommit(attachment.assetId, { ownerType: OWNER, ownerId: created.id });
  return auditPlanView(db, created);
}

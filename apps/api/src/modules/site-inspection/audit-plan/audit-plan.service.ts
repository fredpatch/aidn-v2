import fs from 'node:fs/promises';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { fileAddress } from '@aidn/shared';
import { db, type DbExecutor } from '../../../shared/db/index.js';
import { documentVersions, inspectionAuditPlans, meetings, payments, phases, requests, uploadAssets, userRoles, users } from '../../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../../shared/uploads-root.js';
import { logAudit } from '../../auth/auth.service.js';
import { resolveStoragePath } from '../../files/file-delivery.js';
import { relocateDossierAssetAfterCommit } from '../../files/relocate-asset.js';
import { assertDossierOpen, isDossierClosed } from '../../requests/dossier-open.js';
import { claimUploadAsset, linkLockedAsset, prepareUploadAttachment, versionValues } from '../../uploads/upload-attachment.js';
import { validateFileContent } from '../../uploads/file-content-validation.js';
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

/** Current authority is the explicit nonsuperseded row, never MAX/version/file fallback. */
export async function loadCurrentAuditPlan(executor: DbExecutor, phaseId: number): Promise<Plan | null> {
  const rows = await executor.select().from(inspectionAuditPlans)
    .where(and(eq(inspectionAuditPlans.phaseId, phaseId), isNull(inspectionAuditPlans.supersededAt)));
  if (rows.length > 1) throw new Error('AUDIT_PLAN_INTEGRITY_CONFLICT');
  if (rows[0]) return rows[0];
  const [history] = await executor.select({ id: inspectionAuditPlans.id }).from(inspectionAuditPlans)
    .where(eq(inspectionAuditPlans.phaseId, phaseId)).limit(1);
  if (history) throw new Error('AUDIT_PLAN_INTEGRITY_CONFLICT');
  return null;
}

async function verifiedDocument(executor: DbExecutor, plan: Plan): Promise<{ assetId: number; address: string } | null> {
  const [row] = await executor.select({ document: documentVersions, asset: uploadAssets }).from(documentVersions)
    .innerJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl))
    .where(and(eq(documentVersions.id, plan.documentVersionId), eq(documentVersions.ownerType, OWNER),
      eq(documentVersions.ownerId, plan.id), eq(documentVersions.isCurrent, true), isNull(documentVersions.trashedAt),
      eq(uploadAssets.linkedOwnerType, OWNER), eq(uploadAssets.linkedOwnerId, plan.id), isNull(uploadAssets.orphanedAt)));
  if (!row || row.asset.fileUrl !== fileAddress(row.asset.id) || row.asset.mimeType !== 'application/pdf' || row.document.mimeType !== 'application/pdf') return null;
  const filePath = resolveStoragePath(UPLOADS_ROOT, row.asset.storageKey);
  if (!filePath) return null;
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size !== row.asset.sizeBytes || stat.size === 0) return null;
    await validateFileContent({ filePath, originalName: row.asset.originalName, declaredMime: row.asset.mimeType });
  } catch { return null; }
  return { assetId: row.asset.id, address: row.asset.fileUrl };
}

async function view(executor: DbExecutor, plan: Plan): Promise<AuditPlanView> {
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
  const currentAuditPlan = current ? await view(db, current) : null;
  const readOnly = context.phase.status !== 'open' || isDossierClosed(context.request.status) || !!next;
  const financial = !!payment && frozen(payment);
  const [visit] = await db.select({ id: meetings.id }).from(meetings).where(and(eq(meetings.phaseId, phaseId), eq(meetings.meetingType, 'site_visit'))).limit(1);
  const planningBlocker = current && !currentAuditPlan?.documentAddress ? 'AUDIT_PLAN_EVIDENCE_REQUIRED' : visit ? 'AUDIT_PLAN_LEGACY_VISIT_CONFLICT' : null;
  const history = includeHistory ? await db.select().from(inspectionAuditPlans).where(and(eq(inspectionAuditPlans.phaseId, phaseId), sql`${inspectionAuditPlans.supersededAt} IS NOT NULL`)).orderBy(desc(inspectionAuditPlans.versionNumber)) : [];
  return { currentAuditPlan, ...(includeHistory ? { auditPlanHistory: await Promise.all(history.map(row => view(db, row))) } : {}),
    planningStage: readOnly ? 'read_only' : financial && !current ? 'historical_continuation' : current ? 'awaiting_applicant_response' : 'plan_required',
    planningBlocker, capabilities: { canUploadPlan: includeHistory && !readOnly && !!payment && !financial && !visit } };
}

/** One transaction per transmission. No applicant response/Finance gate/site visit creation in C1. */
export async function uploadAuditPlan(input: UploadAuditPlanCommand, actorUserId: number): Promise<AuditPlanView> {
  const command = parseAuditPlanCommand(input.phaseId, input);
  await assertUploader(db, actorUserId);
  const attachment = await prepareUploadAttachment(command.uploadAssetId, { kind: 'staff', userId: actorUserId }, { acceptedMimeTypes: ['application/pdf'] });
  const created = await db.transaction(async tx => {
    const [initialPhase] = await tx.select().from(phases).where(eq(phases.id, command.phaseId));
    if (!initialPhase || initialPhase.phaseCode !== 'M6') throw new Error('PHASE_NOT_FOUND');
    const [payment] = await tx.select().from(payments).where(eq(payments.phaseId, command.phaseId)).for('update');
    if (!payment) throw new Error('PAYMENT_NOT_FOUND');
    await assertDossierOpen(tx, initialPhase.requestId);
    const [phase] = await tx.select().from(phases).where(eq(phases.id, command.phaseId)).for('update');
    if (phase.status !== 'open') throw new Error('PHASE_ALREADY_CLOSED');
    const [next] = await tx.select({ id: phases.id }).from(phases).where(and(eq(phases.requestId, phase.requestId), eq(phases.phaseCode, 'M7'))).limit(1);
    if (next) throw new Error('AUDIT_PLAN_PHASE_PASSED');
    if (frozen(payment)) throw new Error('AUDIT_PLAN_FROZEN_INVOICED');
    await assertUploader(tx, actorUserId);
    const [inspector] = await tx.select({ id: users.id }).from(users).innerJoin(userRoles, eq(userRoles.userId, users.id))
      .where(and(eq(users.id, command.assignedInspectorId), eq(users.active, true), eq(userRoles.role, 'r3_agent'))).limit(1);
    if (!inspector) throw new Error('AUDIT_PLAN_INSPECTOR_INVALID');
    const all = await tx.select().from(inspectionAuditPlans).where(eq(inspectionAuditPlans.phaseId, phase.id)).orderBy(inspectionAuditPlans.id).for('update');
    const current = await loadCurrentAuditPlan(tx, phase.id);
    // C1 preserves legacy execution rows; it does not adopt/retire/recover them.
    const [visit] = await tx.select({ id: meetings.id }).from(meetings).where(and(eq(meetings.phaseId, phase.id), eq(meetings.meetingType, 'site_visit'))).limit(1);
    if (visit) throw new Error('AUDIT_PLAN_LEGACY_VISIT_CONFLICT');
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
  return view(db, created);
}

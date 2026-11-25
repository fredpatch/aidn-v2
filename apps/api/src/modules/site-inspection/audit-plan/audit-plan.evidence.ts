import fs from 'node:fs/promises';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { fileAddress } from '@aidn/shared';
import type { DbExecutor, DbTx } from '../../../shared/db/index.js';
import { documentVersions, uploadAssets } from '../../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../../shared/uploads-root.js';
import { resolveStoragePath } from '../../files/file-delivery.js';
import { validateFileContent } from '../../uploads/file-content-validation.js';
import type { InspectionAuditPlan } from './audit-plan.facts.js';

export interface AuditPlanDocumentEvidence { assetId: number; address: string }

/** One DB query for any number of plans; physical checks use only server-owned paths. */
export async function verifyAuditPlanDocuments(executor: DbExecutor, plans: InspectionAuditPlan[]): Promise<Map<number, AuditPlanDocumentEvidence>> {
  const result = new Map<number, AuditPlanDocumentEvidence>();
  if (!plans.length) return result;
  const rows = await executor.select({ document: documentVersions, asset: uploadAssets }).from(documentVersions)
    .innerJoin(uploadAssets, eq(uploadAssets.fileUrl, documentVersions.fileUrl))
    .where(and(inArray(documentVersions.id, plans.map(plan => plan.documentVersionId)),
      eq(documentVersions.ownerType, 'inspection_audit_plan'), eq(documentVersions.isCurrent, true), isNull(documentVersions.trashedAt),
      eq(uploadAssets.linkedOwnerType, 'inspection_audit_plan'), isNull(uploadAssets.orphanedAt)));
  await Promise.all(plans.map(async plan => {
    const matches = rows.filter(row => row.document.id === plan.documentVersionId && row.document.ownerId === plan.id && row.asset.linkedOwnerId === plan.id);
    if (matches.length !== 1) return;
    const { document, asset } = matches[0];
    if (asset.fileUrl !== fileAddress(asset.id) || asset.mimeType !== 'application/pdf' || document.mimeType !== 'application/pdf') return;
    const filePath = resolveStoragePath(UPLOADS_ROOT, asset.storageKey);
    if (!filePath) return;
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile() || stat.size !== asset.sizeBytes || stat.size === 0) return;
      await validateFileContent({ filePath, originalName: asset.originalName, declaredMime: asset.mimeType });
      result.set(plan.id, { assetId: asset.id, address: asset.fileUrl });
    } catch { /* Missing/broken physical evidence is never ready. */ }
  }));
  return result;
}

export async function verifyAuditPlanDocument(executor: DbExecutor, plan: InspectionAuditPlan): Promise<AuditPlanDocumentEvidence | null> {
  return (await verifyAuditPlanDocuments(executor, [plan])).get(plan.id) ?? null;
}

/** Called after payment/request/phase/plan locks, before mutating a response/invoice. */
export async function lockAuditPlanEvidence(tx: DbTx, plan: InspectionAuditPlan): Promise<void> {
  const [document] = await tx.select().from(documentVersions).where(eq(documentVersions.id, plan.documentVersionId)).for('update');
  if (document) await tx.select({ id: uploadAssets.id }).from(uploadAssets).where(eq(uploadAssets.fileUrl, document.fileUrl)).orderBy(uploadAssets.id).for('update');
}

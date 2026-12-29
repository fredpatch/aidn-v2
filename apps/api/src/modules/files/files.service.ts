/** STORAGE-0A - file delivery service. Every route goes through
 *  authorizeFile (the same decision for direct GET and grant issuance). */
import fs from 'node:fs';
import { and, eq } from 'drizzle-orm';
import { db } from '../../shared/db/index.js';
import { applicants, uploadAssets, userRoles, users } from '../../shared/db/schema.js';
import type { FileGrantSubject } from './file-grant.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';
import { canAccessFile, type FileActor } from './file-access.policy.js';
import { createDbFileContextStore, resolveAssetContext } from './file-context.js';
import { resolveStoragePath } from './file-delivery.js';
import { isAssignedDossierTeamMember } from '../dossier-teams/dossier-team-membership.js';
import { isInspectionM6ClosureOwnerType, isInspectionPacOwnerType, isInspectionResultEvidenceOwnerType, isM7DeliverableOwnerType } from '../uploads/uploads.types.js';
import { validateFileContent } from '../uploads/file-content-validation.js';
import { loadInspectionOversightReader } from '../site-inspection/oversight/oversight.access.js';
import { loadExternalReader } from '../site-inspection/external-closure.policy.js';
import {
  loadInspectionResultFacts,
  toInspectionResultEvidenceView,
} from '../site-inspection/result-evidence/result-evidence.facts.js';

export type StoredAsset = typeof uploadAssets.$inferSelect;

export async function findAsset(id: number): Promise<StoredAsset | null> {
  const [asset] = await db.select().from(uploadAssets).where(eq(uploadAssets.id, id));
  return asset ?? null;
}

/** The asset when the actor may open it; null when it does not exist or is
 *  not accessible (callers answer both the same way). */
export async function authorizeFile(actor: FileActor, id: number): Promise<StoredAsset | null> {
  const asset = await findAsset(id);
  if (!asset) return null;
  const context = await resolveAssetContext(asset, createDbFileContextStore(db));
  if (context.kind === 'dossier' && context.externalM6Closure && actor.kind === 'staff') {
    const reader = await loadExternalReader(db, actor.userId);
    if (!reader.active) return null;
    actor = { ...actor, roles: reader.roles };
  }
  // Transmitted plans fail closed on broken evidence even for maintenance SU.
  if (asset.linkedOwnerType === 'inspection_audit_plan' && context.kind !== 'dossier') return null;
  if (isInspectionResultEvidenceOwnerType(asset.linkedOwnerType) && context.kind !== 'dossier') return null;
  if (isInspectionPacOwnerType(asset.linkedOwnerType) && context.kind !== 'dossier') return null;
  if (isInspectionM6ClosureOwnerType(asset.linkedOwnerType) && context.kind !== 'dossier') return null;
  if (isM7DeliverableOwnerType(asset.linkedOwnerType) && context.kind !== 'dossier') return null;
  const protectedInspectionFile = isInspectionResultEvidenceOwnerType(asset.linkedOwnerType) || isInspectionPacOwnerType(asset.linkedOwnerType)
    || isInspectionM6ClosureOwnerType(asset.linkedOwnerType);
  // INSPECTION-V2G - the Cellule Inspection reads inspection owners only
  // through its live authority, re-read from the database on every direct
  // read and grant use (a stale token keeps nothing).
  const oversightOwner = protectedInspectionFile || asset.linkedOwnerType === 'inspection_audit_plan';
  const oversightReader = oversightOwner && context.kind === 'dossier' && context.stage === 'M6' && actor.kind === 'staff'
    && (await loadInspectionOversightReader(db, actor.userId)).canViewInspectionOversight;
  const authorizedContext = protectedInspectionFile
    && context.kind === 'dossier' && actor.kind === 'staff'
    ? { ...context, resultEvidenceMember: await isAssignedDossierTeamMember(db, context.requestId, actor.userId), oversightReader }
    : context.kind === 'dossier' && oversightReader ? { ...context, oversightReader } : context;
  if (!canAccessFile(actor, authorizedContext)) return null;
  if (isInspectionResultEvidenceOwnerType(asset.linkedOwnerType)
    && authorizedContext.kind === 'dossier'
    && actor.kind === 'applicant'
    && authorizedContext.resultEvidenceCompleted === true) {
    if (!authorizedContext.resultEvidencePhaseId) return null;
    const packageView = toInspectionResultEvidenceView(
      await loadInspectionResultFacts(db, authorizedContext.resultEvidencePhaseId, { userId: 0 })
    );
    if (!packageView?.completedAt || !packageView.completeness.complete) return null;
  }
  // INSPECTION-V2H-H2A - an M7 letter is served only as a real, intact PDF.
  if (protectedInspectionFile || isM7DeliverableOwnerType(asset.linkedOwnerType)) {
    const file = await locateAssetFile(asset);
    if (!file || file.sizeBytes !== asset.sizeBytes || asset.mimeType !== 'application/pdf') return null;
    try {
      await validateFileContent({ filePath: file.path, originalName: asset.originalName, declaredMime: asset.mimeType });
    } catch {
      return null;
    }
  }
  return asset;
}

/** Native plan grants recheck their signed identity and the current plan policy.
 * Other owners keep the existing five-minute grant behavior. */
export async function authorizeProtectedEvidenceGrant(subject: FileGrantSubject, id: number): Promise<StoredAsset | null> {
  if (subject.kind === 'applicant') {
    const [account] = await db.select({ id: applicants.id }).from(applicants).where(and(
      eq(applicants.id, subject.applicantId), eq(applicants.active, true), eq(applicants.mustChangePassword, false)
    ));
    return account ? authorizeFile(subject, id) : null;
  }
  const roles = await db.select({ role: userRoles.role }).from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .where(and(eq(users.id, subject.userId), eq(users.active, true)));
  return authorizeFile({ ...subject, roles: roles.map(row => row.role) }, id);
}

export const authorizeAuditPlanGrant = authorizeProtectedEvidenceGrant;

/** Absolute path and size of the asset's file, or null if it is missing
 *  on disk or its storage key is unsafe. */
export async function locateAssetFile(asset: StoredAsset): Promise<{ path: string; sizeBytes: number } | null> {
  const fullPath = resolveStoragePath(UPLOADS_ROOT, asset.storageKey);
  if (!fullPath) return null;
  try {
    const stats = await fs.promises.stat(fullPath);
    return stats.isFile() ? { path: fullPath, sizeBytes: stats.size } : null;
  } catch {
    return null;
  }
}

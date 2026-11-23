import { eq } from 'drizzle-orm';
import { db } from '../../shared/db/index.js';
import { documentVersions, meetings, phases } from '../../shared/db/schema.js';
import { logAudit } from '../auth/auth.service.js';
import { relocateDossierAssetAfterCommit } from '../files/relocate-asset.js';
import { claimUploadAsset, linkLockedAsset, versionValues, type PreparedAttachment } from '../uploads/upload-attachment.js';
import { lockMeeting } from './meeting-write.js';
import { assertCurrentFormalReportDocument } from './formal-meeting-report.evidence.js';

export async function finalizeFormalReport(meetingId: number, actorUserId: number, attachment: PreparedAttachment) {
  const target = { ownerType: 'orientation_report_final', ownerId: meetingId } as const;
  const saved = await db.transaction(async tx => {
    // Request -> open M4 -> actual authoritative meeting, shared with prepared/signed writes.
    const meeting = await lockMeeting(tx, meetingId);
    if (meeting.meetingType !== 'formal') throw new Error('WRONG_MEETING_PHASE');
    if (meeting.status !== 'held') throw new Error('FORMAL_MEETING_NOT_HELD');
    if (meeting.finalCrDocumentUrl) throw new Error('MEETING_REPORT_ALREADY_FINALIZED');
    await assertCurrentFormalReportDocument(tx, 'meeting_report', meetingId, meeting.crDocumentUrl, 'MEETING_REPORT_MISSING');
    await assertCurrentFormalReportDocument(tx, 'meeting_report_signed', meetingId, meeting.signedCrDocumentUrl, 'MEETING_SIGNED_REPORT_REQUIRED');
    if ((await claimUploadAsset(tx, attachment, target)) !== 'unlinked') throw new Error('UPLOAD_ASSET_ALREADY_LINKED');
    await tx.insert(documentVersions).values(versionValues(attachment, target.ownerType, meetingId));
    await linkLockedAsset(tx, attachment.assetId, target);
    const [updated] = await tx.update(meetings).set({ finalCrDocumentUrl: attachment.fileUrl, finalCrUploadedAt: new Date(), finalCrUploadedBy: actorUserId }).where(eq(meetings.id, meetingId)).returning();
    const [phase] = await tx.select({ requestId: phases.requestId }).from(phases).where(eq(phases.id, meeting.phaseId));
    await logAudit({ userId: actorUserId, requestId: phase.requestId, entityId: meetingId, module: 'M4', action: 'FORMAL_REPORT_FINALIZED', details: { meetingId, phaseId: meeting.phaseId } }, tx);
    return updated;
  });
  await relocateDossierAssetAfterCommit(attachment.assetId, target);
  return saved;
}

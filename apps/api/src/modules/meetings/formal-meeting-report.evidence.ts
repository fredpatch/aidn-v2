import { and, eq, inArray, isNull } from 'drizzle-orm';
import { parseFileAddress } from '@aidn/shared';
import type { DbExecutor } from '../../shared/db/index.js';
import { documentVersions, uploadAssets } from '../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';
import { storedFileExistsIn } from '../files/stored-file.js';

export type FormalReportMeeting = {
  id: number;
  status: string;
  crDocumentUrl: string | null;
  signedCrDocumentUrl: string | null;
  finalCrDocumentUrl: string | null;
};
type ReportOwner = 'meeting_report' | 'meeting_report_signed' | 'orientation_report_final';

async function currentReports(executor: DbExecutor, ids: number[]) {
  if (!ids.length) return [];
  return executor.select({
    ownerId: documentVersions.ownerId,
    ownerType: documentVersions.ownerType,
    fileUrl: documentVersions.fileUrl,
    assetId: uploadAssets.id,
    storageKey: uploadAssets.storageKey,
  }).from(documentVersions).innerJoin(uploadAssets, and(
    eq(uploadAssets.fileUrl, documentVersions.fileUrl),
    eq(uploadAssets.linkedOwnerType, documentVersions.ownerType),
    eq(uploadAssets.linkedOwnerId, documentVersions.ownerId),
    isNull(uploadAssets.orphanedAt)
  )).where(and(
    inArray(documentVersions.ownerId, ids),
    inArray(documentVersions.ownerType, ['meeting_report', 'meeting_report_signed', 'orientation_report_final']),
    eq(documentVersions.isCurrent, true),
    isNull(documentVersions.trashedAt)
  ));
}
type Evidence = Awaited<ReturnType<typeof currentReports>>;
function hasDocument(rows: Evidence, ownerType: ReportOwner, id: number, url: string | null) {
  const assetId = parseFileAddress(url);
  return !!assetId && rows.some(row => row.ownerType === ownerType && row.ownerId === id &&
    row.fileUrl === url && row.assetId === assetId && storedFileExistsIn(UPLOADS_ROOT, row.storageKey));
}
export async function assertCurrentFormalReportDocument(executor: DbExecutor, ownerType: ReportOwner, meetingId: number, url: string | null, error: string) {
  if (!hasDocument(await currentReports(executor, [meetingId]), ownerType, meetingId, url)) throw new Error(error);
}
export async function hasVerifiedFormalMeetingReportsForMeetings(executor: DbExecutor, meetings: FormalReportMeeting[]): Promise<Map<number, boolean>> {
  const rows = await currentReports(executor, meetings.map(m => m.id));
  return new Map(meetings.map(m => [m.id, m.status === 'held' &&
    new Set([m.crDocumentUrl, m.signedCrDocumentUrl, m.finalCrDocumentUrl]).size === 3 &&
    hasDocument(rows, 'meeting_report', m.id, m.crDocumentUrl) &&
    hasDocument(rows, 'meeting_report_signed', m.id, m.signedCrDocumentUrl) &&
    hasDocument(rows, 'orientation_report_final', m.id, m.finalCrDocumentUrl)]));
}
export async function hasVerifiedFormalMeetingReports(executor: DbExecutor, meeting: FormalReportMeeting): Promise<boolean> {
  return (await hasVerifiedFormalMeetingReportsForMeetings(executor, [meeting])).get(meeting.id) ?? false;
}
export async function hasVerifiedFormalPreparedAndSignedReportsForMeetings(executor: DbExecutor, meetings: FormalReportMeeting[]): Promise<Map<number, boolean>> {
  const rows = await currentReports(executor, meetings.map(m => m.id));
  return new Map(meetings.map(m => [m.id, m.status === 'held' && !m.finalCrDocumentUrl &&
    m.crDocumentUrl !== m.signedCrDocumentUrl &&
    hasDocument(rows, 'meeting_report', m.id, m.crDocumentUrl) &&
    hasDocument(rows, 'meeting_report_signed', m.id, m.signedCrDocumentUrl)]));
}

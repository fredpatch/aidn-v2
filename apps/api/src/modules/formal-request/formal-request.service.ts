import { hasVerifiedFormalDnReturn, FORMAL_DN_ENTITY_TYPE } from './formal-dn-circuit.js';
import { eq, and, inArray } from 'drizzle-orm';
import {
  canApplicantSubmitFormalDocument,
  canApplicantSubmitLetter,
  FORMAL_GATE_SLOT,
} from '@aidn/shared';
import { db } from '../../shared/db/index.js';
import {
  phases,
  requests,
  dgCircuitDocuments,
  formalRequestDocuments,
  formalDocumentSlotEnum,
  documentVersions,
  auditLogs,
} from '../../shared/db/schema.js';
import { logAudit } from '../auth/auth.service.js';
import {
  claimUploadAsset,
  linkLockedAsset,
  lockUploadAsset,
  versionValues,
  trashCurrentVersions,
  type PreparedAttachment,
} from '../uploads/upload-attachment.js';
import { relocateDossierAssetAfterCommit, type RelocationTarget } from '../files/relocate-asset.js';
import type {
  FormalDocumentView,
  FormalLetterCircuitView,
  FormalPhaseBundle,
} from './formal-request.types.js';
import { assertDossierOpen, isDossierClosed } from '../requests/dossier-open.js';
import { assertFormalWorkflowUnfrozen, lockFormalPhase } from './formal-phase-guard.js';
import { FORMAL_DOCUMENT_SLOT_LABELS } from '../../shared/statuses.js';
import { toBundleMeeting, type BundleAudience } from '../meetings/bundle-meeting.js';
import { closureInProgress } from '../phase-closure/phase-closure.service.js';
import { loadAuthoritativeFormalMeeting } from './formal-meeting-policy.js';
import { hasFormalGateDocument, hasVerifiedFormalGateReturn, loadFormalGateSubmissionProvenance } from './formal-gate-evidence.js';
import { hasVerifiedFormalPreparedAndSignedReportsForMeetings } from '../meetings/formal-meeting-report.evidence.js';

// ── Slot labels (French) ───────────────────────────────────────────────────
export const SLOT_LABELS: Record<string, string> = FORMAL_DOCUMENT_SLOT_LABELS;
export const ALL_SLOTS = formalDocumentSlotEnum.enumValues;

// ── Helpers ────────────────────────────────────────────────────────────────
function toCircuitView(
  row: typeof dgCircuitDocuments.$inferSelect,
  versions: (typeof documentVersions.$inferSelect)[] = []
): FormalLetterCircuitView {
  const current = versions.find((version) => version.isCurrent) ?? null;
  return {
    id: row.id,
    status: row.status,
    fileUrl: current?.fileUrl ?? null,
    signedAt: row.signedAt,
    pendingReviewAt: row.pendingReviewAt,
    currentVersionUploadedAt: current?.uploadedAt ?? null,
    versionCount: versions.length,
    hasPreviousVersions: versions.length > 1,
  };
}

// ── Open M4 ───────────────────────────────────────────────────────────────
/** Gated on M3 being closed - a dossier can't enter formal phase until the
 *  preliminary phase is fully resolved. */
export async function openFormalPhase(
  requestId: number,
  actorUserId: number
): Promise<{ id: number }> {
  return db.transaction(async (tx) => {
    const [request] = await tx.select().from(requests).where(eq(requests.id, requestId)).for('update');
    if (!request) throw new Error('REQUEST_NOT_FOUND');
    await assertDossierOpen(tx, requestId);

    const [m3] = await tx
      .select()
      .from(phases)
      .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M3'))).for('update');
    if (!m3 || m3.status !== 'closed') throw new Error('M3_NOT_CLOSED');

    const [existing] = await tx
      .select()
      .from(phases)
      .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M4')));
    if (existing) throw new Error('PHASE_ALREADY_OPEN');

    if (ALL_SLOTS.length !== 11 || new Set(ALL_SLOTS).size !== 11 || ALL_SLOTS.some((slot) => !SLOT_LABELS[slot])) {
      throw new Error('FORMAL_SLOT_CONFIGURATION_INVALID');
    }
    const [phase] = await tx.insert(phases).values({ requestId, phaseCode: 'M4' }).returning();

    // Pre-create all 11 document slots as 'missing' so the checklist is
    // immediately visible even before the postulant uploads anything.
    const slots = await tx.insert(formalRequestDocuments).values(
      ALL_SLOTS.map((slot) => ({
        phaseId: phase.id,
        slot: slot as (typeof formalRequestDocuments.$inferInsert)['slot'],
      }))
    ).returning({ slot: formalRequestDocuments.slot });
    if (slots.length !== ALL_SLOTS.length || ALL_SLOTS.some((slot) => !slots.some((row) => row.slot === slot))) {
      throw new Error('FORMAL_SLOT_CONFIGURATION_INVALID');
    }

    await logAudit({
      userId: actorUserId,
      action: 'PHASE_OPENED',
      module: 'M4',
      entityId: phase.id,
      details: { requestId, phaseCode: 'M4' },
    }, tx);

    return { id: phase.id };
  });
}

// ── Formal letter Circuit DG ───────────────────────────────────────────────
/** Postulant submits the official formal request letter - goes through the
 *  same DG parapheur circuit as M1 (same table, same statuses, different
 *  entityType). */
export async function submitFormalLetter(
  requestId: number,
  attachment: PreparedAttachment
): Promise<FormalLetterCircuitView> {
  let target: RelocationTarget | undefined;
  const circuit = await db.transaction(async (tx) => {
    // Request -> M4 phase -> circuit -> upload asset. Closed-phase access
    // here is solely for a proven already-committed same-asset replay.
    const phase = await lockFormalPhase(tx, requestId, false);

    const [existing] = await tx
      .select()
      .from(dgCircuitDocuments)
      .where(
        and(
          eq(dgCircuitDocuments.requestId, requestId),
          eq(dgCircuitDocuments.entityType, 'formal_request_letter')
        )
      ).for('update');

    // A new circuit must also precede the asset in the lock order. Its
    // provisional row rolls back if the subsequent upload claim is refused.
    let created: typeof dgCircuitDocuments.$inferSelect | undefined;
    if (!existing) {
      if (phase.status !== 'open') throw new Error('FORMAL_PHASE_NOT_OPEN');
      await assertFormalWorkflowUnfrozen(tx, phase.id);
      [created] = await tx.insert(dgCircuitDocuments).values({
        requestId, entityType: 'formal_request_letter', status: 'submitted',
      }).returning();
    }

    const linkedTo = await lockUploadAsset(tx, attachment);
    if (linkedTo) {
      // Retry with the same upload: the letter it already created.
      const sameLetter =
        existing && linkedTo.ownerType === 'dg_circuit_document' && linkedTo.ownerId === existing.id;
      const [version] = sameLetter ? await tx.select({ id: documentVersions.id }).from(documentVersions)
        .where(and(eq(documentVersions.ownerType, 'dg_circuit_document'), eq(documentVersions.ownerId, existing.id), eq(documentVersions.fileUrl, attachment.fileUrl))) : [];
      if (!sameLetter || !version) throw new Error('UPLOAD_ASSET_ALREADY_LINKED');
      target = { ownerType: 'dg_circuit_document', ownerId: existing.id };
      return existing;
    }
    if (phase.status !== 'open') throw new Error('FORMAL_PHASE_NOT_OPEN');
    await assertFormalWorkflowUnfrozen(tx, phase.id);
    const circuit = existing ?? created;
    if (!circuit) throw new Error('LETTER_ALREADY_SUBMITTED');
    const [letterAudit] = await tx.select({ id: auditLogs.id }).from(auditLogs).where(and(
      eq(auditLogs.entityId, circuit.id), eq(auditLogs.module, 'M4'), eq(auditLogs.action, 'FORMAL_LETTER_SUBMITTED')));
    // A historical circuit without gate provenance remains its original letter.
    const [gateAudit] = await tx.select({ id: auditLogs.id }).from(auditLogs).where(and(
      eq(auditLogs.entityId, circuit.id), eq(auditLogs.module, 'M4'), eq(auditLogs.action, 'FORMAL_GATE_SUBMITTED')));
    if (!canApplicantSubmitLetter(phase, letterAudit || (existing && !gateAudit) ? circuit : null)) throw new Error('LETTER_ALREADY_SUBMITTED');

    target = { ownerType: 'dg_circuit_document', ownerId: circuit.id };
    const [letterVersion] = await tx.insert(documentVersions).values({
      ...versionValues(attachment, 'dg_circuit_document', circuit.id),
      // The optional letter never displaces the current mandatory circuit document.
      isCurrent: !existing,
    }).returning();
    await linkLockedAsset(tx, attachment.assetId, target);

    await logAudit(
      {
        userId: attachment.actor.kind === 'staff' ? attachment.actor.userId : undefined,
        action: 'FORMAL_LETTER_SUBMITTED',
        module: 'M4',
        entityId: circuit.id,
        requestId,
        details: { requestId, letterVersionId: letterVersion.id },
      },
      tx
    );
    return circuit;
  });

  if (target) await relocateDossierAssetAfterCommit(attachment.assetId, target);
  return toCircuitView(circuit);
}

export async function markLetterSigned(
  requestId: number,
  actorUserId: number
): Promise<FormalLetterCircuitView> {
  void requestId;
  void actorUserId;
  throw new Error('FORMAL_LETTER_RETURN_WORKFLOW_REQUIRED');
}

export async function markLetterPendingReview(
  requestId: number,
  actorUserId: number
): Promise<FormalLetterCircuitView> {
  void requestId;
  void actorUserId;
  throw new Error('FORMAL_LETTER_RETURN_WORKFLOW_REQUIRED');
}

// ── Document slots ─────────────────────────────────────────────────────────
/** Postulant only (route: requireApplicant), one-shot per slot: once a slot
 *  holds a document the applicant cannot replace it. Phase closed = nobody
 *  can submit. */
export async function submitDocument(
  requestId: number,
  slot: string,
  attachment: PreparedAttachment
): Promise<FormalDocumentView> {
  let target: RelocationTarget | undefined;
  const { doc, updated } = await db.transaction(async (tx) => {
    const phase = await lockFormalPhase(tx, requestId, false);
    // Request -> M4 phase -> circuit -> slot -> upload asset.
    // A real new Form010 restarts open legacy progression on the same circuit.
    let gateCircuit: typeof dgCircuitDocuments.$inferSelect | undefined;
    if (slot === FORMAL_GATE_SLOT) {
      [gateCircuit] = await tx.select().from(dgCircuitDocuments).where(and(
        eq(dgCircuitDocuments.requestId, requestId), eq(dgCircuitDocuments.entityType, 'formal_request_letter'))).for('update');
      if (!gateCircuit && phase.status === 'open') {
        await assertFormalWorkflowUnfrozen(tx, phase.id);
        [gateCircuit] = await tx.insert(dgCircuitDocuments).values({ requestId, entityType: 'formal_request_letter' }).returning();
      }
    }
    const [slotRow] = await tx
      .select()
      .from(formalRequestDocuments)
      .where(
        and(
          eq(formalRequestDocuments.phaseId, phase.id),
          eq(
            formalRequestDocuments.slot,
            slot as (typeof formalRequestDocuments.$inferInsert)['slot']
          )
        )
      )
      .for('update');
    if (!slotRow) throw new Error('SLOT_NOT_FOUND');

    target = { ownerType: 'formal_request_document', ownerId: slotRow.id };
    if ((await claimUploadAsset(tx, attachment, target)) === 'attached_here') {
      const [version] = await tx.select({ id: documentVersions.id }).from(documentVersions)
        .where(and(eq(documentVersions.ownerType, 'formal_request_document'), eq(documentVersions.ownerId, slotRow.id), eq(documentVersions.fileUrl, attachment.fileUrl)));
      if (!version || slotRow.status !== 'submitted') throw new Error('UPLOAD_ASSET_ALREADY_LINKED');
      return { doc: { ...slotRow, fileUrl: null }, updated: slotRow };
    }
    if (phase.status !== 'open') throw new Error('FORMAL_PHASE_NOT_OPEN');
    await assertFormalWorkflowUnfrozen(tx, phase.id);
    const legacyGateReplacement = slot === FORMAL_GATE_SLOT && slotRow.status === 'submitted'
      && !(await loadFormalGateSubmissionProvenance(tx, [requestId])).get(requestId);
    if (!canApplicantSubmitFormalDocument(phase, slotRow) && !legacyGateReplacement) throw new Error('DOCUMENT_ALREADY_SUBMITTED');

    if (legacyGateReplacement) await trashCurrentVersions(tx, 'formal_request_document', slotRow.id);
    const [slotVersion] = await tx.insert(documentVersions).values(versionValues(attachment, 'formal_request_document', slotRow.id)).returning();
    await linkLockedAsset(tx, attachment.assetId, target);

    if (gateCircuit) {
      const [legacyLetter] = await tx.select().from(documentVersions).where(and(eq(documentVersions.ownerType, 'dg_circuit_document'),
        eq(documentVersions.ownerId, gateCircuit.id), eq(documentVersions.isCurrent, true)));
      const [priorGate] = await tx.select({ id: auditLogs.id }).from(auditLogs).where(and(eq(auditLogs.entityId, gateCircuit.id),
        eq(auditLogs.module, 'M4'), eq(auditLogs.action, 'FORMAL_GATE_SUBMITTED')));
      await trashCurrentVersions(tx, 'dg_circuit_document', gateCircuit.id);
      const [source] = await tx.insert(documentVersions).values(versionValues(attachment, 'dg_circuit_document', gateCircuit.id)).returning();
      await tx.update(dgCircuitDocuments).set({ status: 'submitted', signatureSentAt: null, signedAt: null, pendingReviewAt: null })
        .where(eq(dgCircuitDocuments.id, gateCircuit.id));
      await logAudit({ action: 'FORMAL_GATE_SUBMITTED', module: 'M4', entityId: gateCircuit.id, requestId,
        details: { requestId, slotId: slotRow.id, slotVersionId: slotVersion.id, circuitSourceVersionId: source.id,
          ...(!priorGate && legacyLetter ? { legacyLetterVersionId: legacyLetter.id } : {}) } }, tx);
    }

    const [saved] = await tx
      .update(formalRequestDocuments)
      .set({ status: 'submitted', fileUrl: attachment.fileUrl, submittedAt: new Date() })
      .where(eq(formalRequestDocuments.id, slotRow.id))
      .returning();

    await logAudit(
      { action: 'FORMAL_DOCUMENT_SUBMITTED', module: 'M4', entityId: slotRow.id, details: { slot } },
      tx
    );
    return { doc: slotRow, updated: saved };
  });

  if (target) await relocateDossierAssetAfterCommit(attachment.assetId, target);
  return {
    id: updated.id,
    slot: updated.slot,
    label: SLOT_LABELS[updated.slot] ?? updated.slot,
    status: updated.status,
    fileUrl: updated.fileUrl,
    submittedAt: updated.submittedAt,
    currentVersionUploadedAt: updated.submittedAt,
    versionCount: doc.fileUrl ? 2 : 1,
    hasPreviousVersions: !!doc.fileUrl,
  };
}

// ── Bundle ─────────────────────────────────────────────────────────────────
export async function getBundleForRequest(
  requestId: number,
  audience: BundleAudience
): Promise<FormalPhaseBundle> {
  const [phase] = await db
    .select()
    .from(phases)
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M4')));

  if (!phase) {
    return { dnCircuit: null, verifiedDnReturn: false, canInviteFormalMeeting: false, phase: null, letterCircuit: null, gateCircuit: null, gateSatisfied: false, gateNeedsResubmission: false, verifiedGateReturn: false, documents: [], meeting: null, completionRate: 0 };
  }

  const [circuit] = await db
    .select()
    .from(dgCircuitDocuments)
    .where(
      and(
        eq(dgCircuitDocuments.requestId, requestId),
        eq(dgCircuitDocuments.entityType, 'formal_request_letter')
      )
    );

  const [dnCircuit] = await db.select().from(dgCircuitDocuments).where(and(eq(dgCircuitDocuments.requestId, requestId), eq(dgCircuitDocuments.entityType, FORMAL_DN_ENTITY_TYPE)));
  const dnVersions = dnCircuit ? await db.select().from(documentVersions).where(and(eq(documentVersions.ownerType, 'dg_circuit_document'), eq(documentVersions.ownerId, dnCircuit.id))) : [];

  const docs = await db
    .select()
    .from(formalRequestDocuments)
    .where(eq(formalRequestDocuments.phaseId, phase.id));

  const ownerIds = docs.map((doc) => doc.id);

  const versionRows = ownerIds.length
    ? await db
        .select()
        .from(documentVersions)
        .where(
          and(
            eq(documentVersions.ownerType, 'formal_request_document'),
            inArray(documentVersions.ownerId, ownerIds)
          )
        )
    : [];

  const letterVersionRows = circuit
    ? await db
        .select()
        .from(documentVersions)
        .where(
          and(
            eq(documentVersions.ownerType, 'dg_circuit_document'),
            eq(documentVersions.ownerId, circuit.id)
          )
        )
    : [];

  // Active schema has no historical circuit-to-slot provenance relationship.
  // Numeric owner coincidence cannot establish legitimate letter evidence.
  const compatibilityRecoveryRequired = !!circuit && letterVersionRows.length === 0;
  const letterAudits = circuit ? await db.select().from(auditLogs).where(and(eq(auditLogs.entityId, circuit.id),
    eq(auditLogs.module, 'M4'), inArray(auditLogs.action, ['FORMAL_LETTER_SUBMITTED', 'FORMAL_GATE_SUBMITTED']))) : [];
  const optionalLetterAudit = letterAudits.find(row => row.action === 'FORMAL_LETTER_SUBMITTED');
  const gateAudit = letterAudits.find(row => row.action === 'FORMAL_GATE_SUBMITTED');
  const optionalLetterVersionId = (optionalLetterAudit?.details as { letterVersionId?: number } | null)?.letterVersionId
    ?? (gateAudit?.details as { legacyLetterVersionId?: number } | null)?.legacyLetterVersionId;
  // Legacy letters keep their historical view. New optional letters are read
  // from their actual version, even when the mandatory form is now current.
  const optionalVersion = optionalLetterVersionId ? letterVersionRows.find(row => row.id === optionalLetterVersionId) : null;
  const optionalLetter = circuit && (optionalVersion || !gateAudit)
    ? { ...toCircuitView(circuit, optionalVersion ? [{ ...optionalVersion, isCurrent: true }] : letterVersionRows), compatibilityRecoveryRequired }
    : null;

  const versionsByOwnerId = new Map<number, (typeof documentVersions.$inferSelect)[]>();
  for (const version of versionRows) {
    const existing = versionsByOwnerId.get(version.ownerId) ?? [];
    existing.push(version);
    versionsByOwnerId.set(version.ownerId, existing);
  }

  // Build the full slot list - always all 11, even if not yet uploaded
  const documents: FormalDocumentView[] = ALL_SLOTS.map((slot) => {
    const found = docs.find((d) => d.slot === slot);
    const versions = found ? (versionsByOwnerId.get(found.id) ?? []) : [];
    const currentVersion = versions.find((version) => version.isCurrent && !version.trashedAt) ?? null;
    return {
      id: found?.id ?? null,
      slot,
      label: SLOT_LABELS[slot] ?? slot,
      status: found?.status ?? 'missing',
      fileUrl: currentVersion?.fileUrl ?? found?.fileUrl ?? null,
      originalFileUrl: found?.fileUrl ?? null,
      originalSubmittedAt: found?.submittedAt ?? null,
      submittedAt: found?.submittedAt ?? null,
      currentVersionUploadedAt: currentVersion?.uploadedAt ?? found?.submittedAt ?? null,
      versionCount: versions.length,
      hasPreviousVersions: versions.length > 1,
    };
  });

  const completionRate = documents.filter((d) => d.status === 'submitted').length;

  const authority = await loadAuthoritativeFormalMeeting(db, phase.id);
  const meetingRow = authority.meeting;
  const frozen = await closureInProgress(phase.id);
  const [request] = await db.select({ status: requests.status }).from(requests).where(eq(requests.id, requestId));
  const canFinalizeReport = !!meetingRow && phase.status === 'open' && !frozen && !authority.blockerCode
    && !isDossierClosed(request?.status ?? 'cancelled')
    && ((await hasVerifiedFormalPreparedAndSignedReportsForMeetings(db, [meetingRow])).get(meetingRow.id) ?? false);

  const verifiedGateReturn = await hasVerifiedFormalGateReturn(db, requestId);
  const verifiedDnReturn = await hasVerifiedFormalDnReturn(db, requestId);
  return {
    dnCircuit: audience === 'staff' && dnCircuit ? toCircuitView(dnCircuit, dnVersions) : null,
    verifiedDnReturn,
    canInviteFormalMeeting: phase.status === 'open' && !frozen && !isDossierClosed(request?.status ?? 'cancelled') && verifiedGateReturn && verifiedDnReturn && !authority.blockerCode && authority.meeting?.status !== 'scheduled',
    phase: {
      id: phase.id,
      status: phase.status,
      openedAt: phase.openedAt,
      closedAt: phase.closedAt,
      // WORKFLOW-FOUNDATION-1B - neutral progress for the portal (no circuit detail).
      closureInProgress: frozen,
    },
    letterCircuit: optionalLetter,
    gateCircuit: circuit && gateAudit ? toCircuitView(circuit, letterVersionRows) : null,
    gateSatisfied: await hasFormalGateDocument(db, requestId),
    gateNeedsResubmission: phase.status === 'open' && !frozen && !isDossierClosed(request?.status ?? 'cancelled')
      && docs.some(doc => doc.slot === FORMAL_GATE_SLOT && doc.status === 'submitted')
      && !(await loadFormalGateSubmissionProvenance(db, [requestId])).get(requestId),
    verifiedGateReturn,
    documents,
    meetingRecoveryRequired: !!authority.blockerCode,
    // SESSION1-MEET-1 - negotiation part depends on who reads the bundle.
    meeting: meetingRow ? { ...await toBundleMeeting(meetingRow, requestId, audience), canFinalizeReport } : null,
    completionRate,
  };
}


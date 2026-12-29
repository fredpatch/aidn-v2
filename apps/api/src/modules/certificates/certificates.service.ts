import { resolveInspectionManagementMode } from '../site-inspection/external-tracking.js';
import { EXTERNAL_DELIVERY_ROLES, assertExternalActor, hasTrustedExternalClosure } from '../site-inspection/external-closure.policy.js';
import { eq, and } from 'drizzle-orm';
import { readFile, mkdir, writeFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import puppeteer from 'puppeteer';
import { db, type DbExecutor } from '../../shared/db/index.js';
import {
  phases,
  requests,
  organisations,
  payments,
  certificates,
  documentVersions,
  notifications,
} from '../../shared/db/schema.js';
import { logAudit } from '../auth/auth.service.js';
import {
  claimUploadAsset,
  linkLockedAsset,
  trashCurrentVersions,
  versionValues,
  type PreparedAttachment,
} from '../uploads/upload-attachment.js';
import { relocateDossierAssetAfterCommit, type RelocationTarget } from '../files/relocate-asset.js';
import { cleanupGeneratedFileOnFailure } from '../files/generated-file-cleanup.js';
import { attachPaymentInvoice, attachPaymentProof } from '../payments/payment-documents.js';
import { insertAssetWithAddress } from '../uploads/asset-registration.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';
import { getTextValue } from '../system-parameters/system-parameters.service.js';
import { generateCertificateReference } from './certificates.helpers.js';
import { decideApprovalReferenceWrite, loadAuthoritativeApprovalNumber, resolveApprovalNumber } from './certificate-approval-number.js';
import {
  EMPTY_SCOPE_DETAILS,
  type PaymentView,
  type CertificateView,
  type CertificateBundle,
  type ScopeDetails,
  type CertificateTemplateData,
} from './certificates.types.js';
import { rejectPhasePayment, validatePhasePaymentInTx } from '../payments/payment-decisions.js';
import { assertCertificateDossierOpen, assertDossierOpen } from '../requests/dossier-open.js';
import { assertLockedDossierOpen, lockCertificateForTransition } from './certificate-lock.js';
import { initializeM7Deliverables } from './deliverables/m7-deliverables.service.js';
import { activeM7ClosureCircuit, hasTrustedM7Closure } from './closure/m7-closure.trust.js';
import { completeM7 } from './closure/m7-completion.js';
import { getM7DeliveryReadiness } from './deliverables/m7-deliverables.service.js';
import {
  certificateRenderSnapshot,
  decideCertificateTransition,
  isCertificateContentEditable,
  isCoherentCollection,
} from './certificate-transitions.js';
import { decideDeliveryOpening, lockManagedM6Phase } from '../site-inspection/pac/m6-closure.guard.js';
import { hasTrustedManagedM6Closure } from '../site-inspection/m6-closure/m6-closure.trust.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES_DIR = path.join(__dirname, '../../templates/certificates');

function toPaymentView(row: typeof payments.$inferSelect): PaymentView {
  return {
    id: row.id,
    status: row.status,
    invoiceFileUrl: row.invoiceFileUrl,
    invoiceUploadedAt: row.invoiceUploadedAt,
    proofFileUrl: row.proofFileUrl,
    proofUploadedAt: row.proofUploadedAt,
    validatedAt: row.validatedAt,
    rejectionReason: row.rejectionReason,
    rejectionAction: row.rejectionAction,
  };
}

function daysBetween(a: Date | null, b: Date | null): number | null {
  if (!a || !b) return null;
  return Math.round((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24));
}

/** FILE-REFS-1A - the certificate_document owner type's current
 *  document_versions row, read-only. Resolves the generated-but-unsigned
 *  PDF's address once it exists and before a business-row column ever
 *  points at it (signedFileUrl only starts existing at markSigned). */
async function currentCertificateDocumentUrl(certificateId: number): Promise<string | null> {
  const [version] = await db
    .select({ fileUrl: documentVersions.fileUrl })
    .from(documentVersions)
    .where(
      and(
        eq(documentVersions.ownerType, 'certificate_document'),
        eq(documentVersions.ownerId, certificateId),
        eq(documentVersions.isCurrent, true)
      )
    );
  return version?.fileUrl ?? null;
}

async function toCertificateView(row: typeof certificates.$inferSelect): Promise<CertificateView> {
  return {
    id: row.id,
    reference: row.reference,
    certificateType: row.certificateType,
    typeOverriddenBy: row.typeOverriddenBy,
    status: row.status,
    createdAt: row.createdAt,
    printedAt: row.printedAt,
    signedAt: row.signedAt,
    signedFileUrl: row.signedFileUrl,
    currentDocumentUrl: await currentCertificateDocumentUrl(row.id),
    archivedAt: row.archivedAt,
    notifiedAt: row.notifiedAt,
    collectedAt: row.collectedAt,
    approvalReferenceNumber: row.approvalReferenceNumber,
    // ANO-05 - authoritative dossier number, effective value and mismatch state.
    ...resolveApprovalNumber(await loadAuthoritativeApprovalNumber(db, row.requestId), row.approvalReferenceNumber),
    expiresAt: row.expiresAt,
    initialIssueDate: row.initialIssueDate,
    currentIssueDate: row.currentIssueDate,
    dgFullNameOverride: row.dgFullNameOverride,
    scopeDetails: (row.scopeDetails as ScopeDetails | null) ?? null,
    daysToDeliver: daysBetween(row.createdAt, row.notifiedAt),
    daysToCollect: daysBetween(row.notifiedAt, row.collectedAt),
  };
}

// ── Open M7 ───────────────────────────────────────────────────────────────
export async function openDeliveryPhase(
  requestId: number,
  actorUserId: number
): Promise<{ id: number }> {
  // E3 - one transaction, locks request -> M6 -> M7 target. A managed inspection
  // needs trusted (FB-24) M6 closure provenance; M6.status alone is legacy only.
  return db.transaction(async (tx) => {
    // K7 - closed dossier: read-only (requests/dossier-open.ts).
    await assertDossierOpen(tx, requestId);
    const [request] = await tx.select().from(requests).where(eq(requests.id, requestId));
    if (!request) throw new Error('REQUEST_NOT_FOUND');

    const [m6Row] = await tx
      .select({ id: phases.id })
      .from(phases)
      .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M6')));
    const m6 = m6Row ? await lockManagedM6Phase(tx, m6Row.id) : null;
    const external = m6 && await resolveInspectionManagementMode(m6.phase.id, tx) === 'external';
    if (external && m6) {
      await assertExternalActor(tx, actorUserId, EXTERNAL_DELIVERY_ROLES);
      if (m6.phase.status !== 'closed') throw new Error('M6_NOT_CLOSED');
      if (!(await hasTrustedExternalClosure(tx, m6.phase))) throw new Error('EXTERNAL_CLOSURE_PROVENANCE_INVALID');
    }
    const blocker = external ? null : decideDeliveryOpening({
      m6Status: m6?.phase.status ?? null,
      managed: m6?.managed ?? false,
      // F2 - re-read under the M6 lock that FB-24 completion holds: a racing
      // signed return either committed (trusted) or has not closed M6 yet.
      // PAC readiness is not re-evaluated: it was checked at the closure.
      trustedManagedClosure: m6?.managed && m6.phase.status === 'closed' ? await hasTrustedManagedM6Closure(tx, m6.phase.id) : false,
    });
    if (blocker) throw new Error(blocker);

    const [existing] = await tx
      .select()
      .from(phases)
      .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M7')));
    if (existing) throw new Error('PHASE_ALREADY_OPEN');

    const [phase] = await tx.insert(phases).values({ requestId, phaseCode: 'M7' }).returning();

    await tx.insert(payments).values({ phaseId: phase.id });
    // INSPECTION-V2H-H2A - the eight « Approbation documentaire » rows, with M7.
    await initializeM7Deliverables(tx, phase);

    await logAudit({
      userId: actorUserId,
      action: 'PHASE_OPENED',
      module: 'M7',
      entityId: phase.id,
      details: { requestId, phaseCode: 'M7' },
    }, tx);

    return { id: phase.id };
  });
}

// ── Bundle ────────────────────────────────────────────────────────────────
export async function getBundleForRequest(requestId: number): Promise<CertificateBundle> {
  const [phase] = await db
    .select()
    .from(phases)
    .where(and(eq(phases.requestId, requestId), eq(phases.phaseCode, 'M7')));

  if (!phase) {
    return { phase: null, payment: null, certificate: null };
  }

  const [payment] = await db.select().from(payments).where(eq(payments.phaseId, phase.id));
  const [certificate] = await db
    .select()
    .from(certificates)
    .where(eq(certificates.requestId, requestId));

  return {
    phase: {
      id: phase.id,
      status: phase.status,
      openedAt: phase.openedAt,
      closedAt: phase.closedAt,
    },
    payment: payment ? toPaymentView(payment) : null,
    certificate: certificate ? await toCertificateView(certificate) : null,
  };
}

// ── Invoice ───────────────────────────────────────────────────────────────
export async function uploadInvoice(
  phaseId: number,
  attachment: PreparedAttachment,
  actorUserId: number
): Promise<PaymentView> {
  return toPaymentView(await attachPaymentInvoice(phaseId, 'M7', attachment, actorUserId));
}

// ── Proof of payment ─────────────────────────────────────────────────────
export async function uploadPaymentProof(
  phaseId: number,
  requestId: number,
  applicantId: number,
  attachment: PreparedAttachment
): Promise<PaymentView> {
  return toPaymentView(await attachPaymentProof(phaseId, requestId, applicantId, 'M7', attachment));
}

/** K8b - the database refuses a second certificate for a request (unique
 *  violation 23505 on certificates_request_id_idx): same answer as the check
 *  in validatePayment, not a 500. A reference collision
 *  (certificates_reference_unique) is another error and is rethrown as is. */
export function rethrowOneCertificatePerRequest(error: unknown): never {
  for (let e = error as { code?: string; constraint?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === '23505' && e.constraint === 'certificates_request_id_idx') {
      throw new Error('CERTIFICATE_ALREADY_EXISTS');
    }
  }
  throw error;
}

// ── Validate proof - this is where the certificate row is created ────────
// Per the M7 spec: "À la validation de la preuve de paiement, le certificat
// est créé en base (statut initial En préparation)". createdAt is the point
// zero of the time-to-deliver KPI.
export async function validatePayment(
  phaseId: number,
  actorUserId: number
): Promise<{ payment: PaymentView; certificate: CertificateView }> {
  // K5 - payment validated and certificate created in ONE transaction: a
  // failure on the certificate no longer leaves a validated payment with no
  // certificate (which no screen could recover). Phase checked to be M7.
  const { payment, certificate } = await db.transaction(async (tx) => {
    const { payment, requestId } = await validatePhasePaymentInTx(tx, { phaseId, phaseCode: 'M7', actorUserId });

    const [existingCert] = await tx.select().from(certificates).where(eq(certificates.requestId, requestId));
    if (existingCert) throw new Error('CERTIFICATE_ALREADY_EXISTS');

    const [request] = await tx.select().from(requests).where(eq(requests.id, requestId));
    if (!request) throw new Error('REQUEST_NOT_FOUND');

    // Default certificate type from request type; DN can override anytime.
    const certificateType = request.requestType === 'recognition' ? 'recognition' : 'agreement';
    const reference = await generateCertificateReference(tx);

    const [certificate] = await tx
      .insert(certificates)
      .values({ requestId, reference, certificateType, scopeDetails: EMPTY_SCOPE_DETAILS })
      .returning();

    await logAudit(
      {
        userId: actorUserId,
        action: 'CERTIFICATE_CREATED',
        module: 'M7',
        entityId: certificate.id,
        details: { reference, certificateType },
      },
      tx
    );
    return { payment, certificate };
  }).catch(rethrowOneCertificatePerRequest);

  return { payment: toPaymentView(payment), certificate: await toCertificateView(certificate) };
}

export async function rejectPayment(
  phaseId: number,
  actorUserId: number,
  rejectionAction: 'request_new_proof' | 'reject_dossier',
  rejectionReason: string
): Promise<PaymentView> {
  // K4 - one transaction, row locked, phase checked to be M7.
  const updated = await rejectPhasePayment({ phaseId, phaseCode: 'M7', actorUserId, rejectionAction, rejectionReason });
  return toPaymentView(updated);
}

// ── DN data entry: certificate header fields + scope details + type override
export async function updateCertificateFields(
  certificateId: number,
  actorUserId: number,
  fields: {
    approvalReferenceNumber?: unknown;
    expiresAt?: string; // ISO date
    initialIssueDate?: string;
    currentIssueDate?: string;
    dgFullNameOverride?: string;
    scopeDetails?: ScopeDetails;
  }
): Promise<CertificateView> {
  const updates: Partial<typeof certificates.$inferInsert> = {};
  if (fields.expiresAt !== undefined) updates.expiresAt = new Date(fields.expiresAt);
  if (fields.initialIssueDate !== undefined)
    updates.initialIssueDate = new Date(fields.initialIssueDate);
  if (fields.currentIssueDate !== undefined)
    updates.currentIssueDate = new Date(fields.currentIssueDate);
  if (fields.dgFullNameOverride !== undefined)
    updates.dgFullNameOverride = fields.dgFullNameOverride;
  if (fields.scopeDetails !== undefined) updates.scopeDetails = fields.scopeDetails;

  // H1 - checked and written under the certificate lock: a concurrent
  // markPrinted either committed first (refused here) or sees these values.
  const updated = await db.transaction(async (tx) => {
    const locked = await lockCertificateForTransition(tx, certificateId);
    assertLockedDossierOpen(locked);
    if (!isCertificateContentEditable(locked.certificate.status)) throw new Error('CERTIFICATE_NOT_EDITABLE');
    // ANO-05 - decided under the lock: a dossier with a validated number accepts
    // only that number (an explicit alignment); a legacy dossier a bounded value.
    const approvalReferenceNumber = decideApprovalReferenceWrite(
      fields.approvalReferenceNumber,
      await loadAuthoritativeApprovalNumber(tx, locked.request.id)
    );
    if (approvalReferenceNumber !== undefined) updates.approvalReferenceNumber = approvalReferenceNumber;
    if (Object.keys(updates).length === 0) return locked.certificate;
    const [row] = await tx.update(certificates).set(updates).where(eq(certificates.id, certificateId)).returning();
    await logAudit(
      { userId: actorUserId, action: 'CERTIFICATE_FIELDS_UPDATED', module: 'M7', entityId: certificateId, requestId: locked.request.id },
      tx
    );
    return row;
  });

  return toCertificateView(updated);
}

export async function overrideCertificateType(
  certificateId: number,
  actorUserId: number,
  certificateType: 'agreement' | 'recognition'
): Promise<CertificateView> {
  // H1 - same lock and freeze as updateCertificateFields.
  const updated = await db.transaction(async (tx) => {
    const locked = await lockCertificateForTransition(tx, certificateId);
    assertLockedDossierOpen(locked);
    if (!isCertificateContentEditable(locked.certificate.status)) throw new Error('CERTIFICATE_NOT_EDITABLE');
    const [row] = await tx
      .update(certificates)
      .set({ certificateType, typeOverriddenBy: actorUserId })
      .where(eq(certificates.id, certificateId))
      .returning();
    await logAudit(
      {
        userId: actorUserId,
        action: 'CERTIFICATE_TYPE_OVERRIDDEN',
        module: 'M7',
        entityId: certificateId,
        requestId: locked.request.id,
        details: { certificateType },
      },
      tx
    );
    return row;
  });

  return toCertificateView(updated);
}

function formatDateFr(d: Date | null): string {
  if (!d) return '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${d.getFullYear()}`;
}

/** H1 - everything the PDF renders from: the certificate fields, the
 *  organisation identity and the DG name (override or system parameter).
 *  Taken before rendering and again under the lock; a difference means the
 *  PDF is stale and is not committed. */
async function renderInputsSnapshot(executor: DbExecutor, row: typeof certificates.$inferSelect): Promise<string> {
  const [organisation] = await executor
    .select({ name: organisations.name, legalAddress: organisations.legalAddress, phone: organisations.phone, email: organisations.email })
    .from(requests)
    .innerJoin(organisations, eq(organisations.id, requests.organisationId))
    .where(eq(requests.id, row.requestId));
  const dgFullName = row.dgFullNameOverride ?? (await getTextValue('certificate_dg_full_name', 'Directeur Général'));
  // ANO-05 - the authoritative dossier number is a render input too.
  const authoritativeApprovalNumber = await loadAuthoritativeApprovalNumber(executor, row.requestId);
  return JSON.stringify([certificateRenderSnapshot(row), organisation ?? null, dgFullName, authoritativeApprovalNumber]);
}

// ── Generate the filled certificate (Puppeteer: load template, call
// renderCertificate(data) in-page, print to PDF) ──────────────────────────
export async function generateCertificateDocument(
  certificateId: number,
  actorUserId: number
): Promise<{ fileUrl: string }> {
  // K7 - closed dossier: read-only (requests/dossier-open.ts).
  await assertCertificateDossierOpen(db, certificateId);
  const [certificate] = await db
    .select()
    .from(certificates)
    .where(eq(certificates.id, certificateId));
  if (!certificate) throw new Error('CERTIFICATE_NOT_FOUND');
  // H1 - early refusal before rendering; decided again under the lock below.
  if (!isCertificateContentEditable(certificate.status)) throw new Error('CERTIFICATE_GENERATION_FROZEN');
  const renderedFrom = await renderInputsSnapshot(db, certificate);
  // ANO-05 - the authoritative number wins; an unresolved stored mismatch is
  // refused before rendering. The snapshot (stored + authoritative) rechecked
  // under the lock below means a mismatch cannot appear unseen meanwhile.
  const approval = resolveApprovalNumber(await loadAuthoritativeApprovalNumber(db, certificate.requestId), certificate.approvalReferenceNumber);
  if (approval.approvalNumberMismatch) throw new Error('APPROVAL_NUMBER_MISMATCH');

  const [request] = await db.select().from(requests).where(eq(requests.id, certificate.requestId));
  if (!request) throw new Error('REQUEST_NOT_FOUND');

  const [organisation] = await db
    .select()
    .from(organisations)
    .where(eq(organisations.id, request.organisationId));
  if (!organisation) throw new Error('ORGANISATION_NOT_FOUND');

  const scope = (certificate.scopeDetails as ScopeDetails | null) ?? EMPTY_SCOPE_DETAILS;
  const dgFullName =
    certificate.dgFullNameOverride ??
    (await getTextValue('certificate_dg_full_name', 'Directeur Général'));
  // Fixed, part of the certificate's official identity - not configurable
  // per-certificate, see project decisions.
  const deliveranceAuthorityCertificate = "AGENCE NATIONALE DE L'AVIATION CIVILE - GABON";

  const data: CertificateTemplateData = {
    deliveranceAuthorityCertificate,
    approvalReferenceNumber: approval.effectiveApprovalNumber ?? '',
    organisationName: organisation.name,
    legalAddress: organisation.legalAddress,
    phone: organisation.phone ?? '',
    email: organisation.email ?? '',
    expiresAt: formatDateFr(certificate.expiresAt),
    initialIssueDate: formatDateFr(certificate.initialIssueDate),
    currentIssueDate: formatDateFr(certificate.currentIssueDate),
    dgFullName,
    qualificationAeronefs: scope.aeronefs.qualification,
    qualificationAeronefsEn: scope.aeronefs.qualificationEn,
    limitationsAeronefs: scope.aeronefs.limitations,
    qualificationMoteurs: scope.moteurs.qualification,
    qualificationMoteursEn: scope.moteurs.qualificationEn,
    limitationsMoteurs: scope.moteurs.limitations,
    qualificationComposants: scope.composants.qualification,
    qualificationComposantsEn: scope.composants.qualificationEn,
    limitationsComposants: scope.composants.limitations,
    qualificationSpecialisee: scope.specialisee.qualification,
    qualificationSpecialiseeEn: scope.specialisee.qualificationEn,
    limitationsSpecialisee: scope.specialisee.limitations,
  };

  const templateFile =
    certificate.certificateType === 'recognition' ? 'recognition.html' : 'agreement.html';
  const templatePath = path.join(TEMPLATES_DIR, templateFile);
  const html = await readFile(templatePath, 'utf-8');

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  let pdfBuffer: Buffer;
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate((certData) => {
      // renderCertificate is defined in the template's own <script>; this
      // callback executes in the browser context, not Node, but tsc type-
      // checks it against Node's lib, so reference globalThis rather than
      // `window` (not declared without the DOM lib).
      (globalThis as unknown as { renderCertificate: (d: unknown) => void }).renderCertificate(
        certData
      );
    }, data);
    pdfBuffer = Buffer.from(
      await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true })
    );
  } finally {
    await browser.close();
  }

  // STORAGE-3C - written directly under generated/certificates/ with an
  // opaque UUID filename, deliberately flat (no request-reference segment):
  // this is a server-produced artifact, not a dossier document, and keeping
  // it out of the reference-keyed dossier tree avoids it ever being mistaken
  // for one. The human-readable reference stays in originalName and on the
  // certificate row itself. This never goes through staging or dossier
  // relocation - it shares the certificate_document owner type with the
  // signed-return scan (markSigned) only in the DB, never in physical
  // storage; markSigned's own asset is always a distinct upload_assets row.
  const fileName = `${randomUUID()}.pdf`;
  const storageKey = `generated/certificates/${fileName}`;
  const storagePath = path.join(UPLOADS_ROOT, 'generated', 'certificates', fileName);
  await mkdir(path.dirname(storagePath), { recursive: true });
  await writeFile(storagePath, pdfBuffer);

  let fileUrl: string;
  try {
    // STORAGE-3C - asset registration and the current-version row commit
    // together: no window where the asset is linked but no current version
    // points at it.
    // VERSION-CURRENT-DISCIPLINE - the certificate row is locked FOR UPDATE
    // before trashing/inserting so two concurrent generate calls can never
    // both insert a current row (STORAGE-0B lock convention); trashing the
    // prior generated version first means a regenerate-before-signing
    // replaces it instead of accumulating a second current row.
    fileUrl = await db.transaction(async (tx) => {
      // H1 - generation is frozen once printed: the printed paper and then
      // its signed scan are the certificate; an unsigned PDF never replaces
      // them. A PDF rendered from values changed meanwhile is not committed.
      const locked = await lockCertificateForTransition(tx, certificateId);
      assertLockedDossierOpen(locked);
      if (!isCertificateContentEditable(locked.certificate.status)) throw new Error('CERTIFICATE_GENERATION_FROZEN');
      if ((await renderInputsSnapshot(tx, locked.certificate)) !== renderedFrom) throw new Error('CERTIFICATE_CHANGED_DURING_GENERATION');
      await trashCurrentVersions(tx, 'certificate_document', certificateId);

      const { address } = await insertAssetWithAddress(tx, {
        storageKey,
        originalName: `certificate-${certificate.reference}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: pdfBuffer.length,
        uploadedByUserId: actorUserId,
        uploadedFromApp: 'api',
        moduleHint: 'certificates',
        linkedOwnerType: 'certificate_document',
        linkedOwnerId: certificate.id,
        linkedAt: new Date(),
      });

      await tx.insert(documentVersions).values({
        ownerType: 'certificate_document',
        ownerId: certificate.id,
        fileUrl: address,
        mimeType: 'application/pdf',
        uploadedBy: actorUserId,
        isCurrent: true,
      });

      await logAudit(
        {
          userId: actorUserId,
          action: 'CERTIFICATE_DOCUMENT_GENERATED',
          module: 'M7',
          entityId: certificate.id,
        },
        tx
      );

      return address;
    });
  } catch (error) {
    // STORAGE-3C - the PDF was written before this transaction; a failure
    // here must not leave it behind with nothing pointing at it.
    await cleanupGeneratedFileOnFailure(storagePath, 'certificates');
    throw error;
  }

  return { fileUrl };
}

// ── Status lifecycle: printed -> signed -> archived -> notified -> collected
// INSPECTION-V2H-H1 - every step runs in one transaction under
// lockCertificateForTransition (request -> M7 -> certificate) and decides
// from the locked rows. Exact replay (already at the target) writes nothing
// and returns the current state; any other move is INVALID_STATUS_TRANSITION.
async function advanceSimpleStatus(
  certificateId: number,
  actorUserId: number,
  status: 'printed' | 'archived',
  timestampField: 'printedAt' | 'archivedAt'
): Promise<CertificateView> {
  const updated = await db.transaction(async (tx) => {
    const locked = await lockCertificateForTransition(tx, certificateId);
    // K7 - closed dossier: read-only (requests/dossier-open.ts).
    assertLockedDossierOpen(locked);
    if (decideCertificateTransition(locked.certificate.status, status) === 'replay') return locked.certificate;
    // ANO-05 - a certificate whose stored number contradicts the dossier's
    // validated number is not printed until it is explicitly aligned.
    if (status === 'printed' && resolveApprovalNumber(await loadAuthoritativeApprovalNumber(tx, locked.request.id), locked.certificate.approvalReferenceNumber).approvalNumberMismatch)
      throw new Error('APPROVAL_NUMBER_MISMATCH');
    const [row] = await tx
      .update(certificates)
      .set({ status, [timestampField]: new Date() })
      .where(and(eq(certificates.id, certificateId), eq(certificates.status, locked.certificate.status)))
      .returning();
    if (!row) throw new Error('INVALID_STATUS_TRANSITION');
    await logAudit(
      {
        userId: actorUserId,
        action: 'CERTIFICATE_STATUS_CHANGED',
        module: 'M7',
        entityId: certificateId,
        requestId: locked.request.id,
        details: { status },
      },
      tx
    );
    return row;
  });
  return toCertificateView(updated);
}

export const markPrinted = (id: number, userId: number) =>
  advanceSimpleStatus(id, userId, 'printed', 'printedAt');

export async function markSigned(
  certificateId: number,
  actorUserId: number,
  attachment: PreparedAttachment
): Promise<CertificateView> {
  const target: RelocationTarget = { ownerType: 'certificate_document', ownerId: certificateId };
  const updated = await db.transaction(async (tx) => {
    // H1 - same lock path as every other step; asset claimed after the target.
    const locked = await lockCertificateForTransition(tx, certificateId);
    // K7 - closed dossier: read-only (requests/dossier-open.ts).
    assertLockedDossierOpen(locked);
    const existing = locked.certificate;
    // Exact replay: this very scan is already the signed return.
    if ((await claimUploadAsset(tx, attachment, target)) === 'attached_here') return existing;
    if (existing.status !== 'printed') throw new Error('INVALID_STATUS_TRANSITION');

    // VERSION-CURRENT-DISCIPLINE - the signed return supersedes the
    // generated PDF as the certificate's current document; both remain
    // preserved as history (trashed, never deleted).
    await trashCurrentVersions(tx, 'certificate_document', certificateId);
    await tx.insert(documentVersions).values(versionValues(attachment, 'certificate_document', certificateId));
    await linkLockedAsset(tx, attachment.assetId, target);

    const [signed] = await tx
      .update(certificates)
      .set({ status: 'signed', signedAt: new Date(), signedFileUrl: attachment.fileUrl })
      .where(and(eq(certificates.id, certificateId), eq(certificates.status, 'printed')))
      .returning();
    if (!signed) throw new Error('INVALID_STATUS_TRANSITION');

    await logAudit(
      {
        userId: actorUserId,
        action: 'CERTIFICATE_SIGNED_RETURN_REGISTERED',
        module: 'M7',
        entityId: certificateId,
        requestId: locked.request.id,
        details: { fileUrl: attachment.fileUrl },
      },
      tx
    );
    return signed;
  });
  await relocateDossierAssetAfterCommit(attachment.assetId, target);
  return toCertificateView(updated);
}

export const markArchived = (id: number, userId: number) =>
  advanceSimpleStatus(id, userId, 'archived', 'archivedAt');

/** archived -> notified, with exactly one CERTIFICATE_READY row: the row is
 *  written in the transition's transaction, never on a replay. No mail is
 *  sent (M11).
 *
 *  ANO-09 - the gate is the pre-closure delivery readiness (open dossier and
 *  M7, payment validated, archived certificate with a valid signed scan,
 *  every required letter finalized and intact). The closure courrier comes
 *  after the handover: it is not a prerequisite of the invitation. */
export async function notifyApplicant(
  certificateId: number,
  actorUserId: number
): Promise<CertificateView> {
  const updated = await db.transaction(async (tx) => {
    const locked = await lockCertificateForTransition(tx, certificateId);
    // K7 - closed dossier: read-only (requests/dossier-open.ts).
    assertLockedDossierOpen(locked);
    if (decideCertificateTransition(locked.certificate.status, 'notified') === 'replay') return locked.certificate;
    // Read under the M7 lock that every deliverable command also takes, so
    // the letters cannot change between this check and the transition.
    if (!locked.phase) throw new Error('M7_PHASE_NOT_FOUND');
    const readiness = await getM7DeliveryReadiness(tx, locked.request.id);
    if (!readiness.ready) throw new Error(readiness.blockers[0].code);
    const [row] = await tx
      .update(certificates)
      .set({ status: 'notified', notifiedAt: new Date() })
      .where(and(eq(certificates.id, certificateId), eq(certificates.status, 'archived')))
      .returning();
    if (!row) throw new Error('INVALID_STATUS_TRANSITION');
    await tx.insert(notifications).values({
      recipientType: 'applicant',
      applicantId: locked.request.applicantId,
      channel: 'email',
      eventType: 'CERTIFICATE_READY',
      message:
        'Votre certificat est prêt. Merci de vous présenter à nos bureaux pour le retirer en personne.',
      requestId: locked.request.id,
    });
    await logAudit(
      {
        userId: actorUserId,
        action: 'CERTIFICATE_STATUS_CHANGED',
        module: 'M7',
        entityId: certificateId,
        requestId: locked.request.id,
        details: { status: 'notified' },
      },
      tx
    );
    return row;
  });
  return toCertificateView(updated);
}

// ANO-09 - the physical handover records the certificate as collected and
// nothing else: M7 stays open and the dossier active until the closure
// courrier's DG-signed return (phase-closure recordPhaseClosureReturn ->
// completeM7). The handover makes that courrier possible.
//
// Grandfathering: a legacy open dossier whose closure courrier was already
// signed before the handover (the former H2B order) has nothing left once
// handed over; the handover then completes M7 through the same completeM7.
//
// INSPECTION-V2H-H1 - one transaction: request locked FOR UPDATE (taken
// directly: it may be completed here, never a share lock upgraded), then M7,
// then the certificate. A replay on a coherent collected certificate (M7
// open, or closed with the dossier completed) returns it unchanged; an
// incoherent one is reported, not repaired.
export async function markCollected(
  certificateId: number,
  actorUserId: number
): Promise<CertificateView> {
  const updated = await db.transaction(async (tx) => {
    const locked = await lockCertificateForTransition(tx, certificateId, 'update');
    const { request, phase, certificate } = locked;
    if (certificate.status === 'collected') {
      const coherent = isCoherentCollection({
        certificateStatus: certificate.status,
        collectedAt: certificate.collectedAt,
        phaseStatus: phase?.status ?? null,
        phaseClosedAt: phase?.closedAt ?? null,
        requestStatus: request.status,
      });
      if (!coherent) throw new Error('CERTIFICATE_COLLECTION_INCONSISTENT');
      return certificate;
    }
    // K7 - closed dossier: read-only (requests/dossier-open.ts).
    assertLockedDossierOpen(locked);
    decideCertificateTransition(certificate.status, 'collected');
    if (!phase || phase.status !== 'open') throw new Error('CERTIFICATE_COLLECTION_INCONSISTENT');

    const now = new Date();
    const [collected] = await tx
      .update(certificates)
      .set({ status: 'collected', collectedAt: now })
      .where(and(eq(certificates.id, certificateId), eq(certificates.status, 'notified')))
      .returning();
    if (!collected) throw new Error('INVALID_STATUS_TRANSITION');

    await logAudit(
      {
        userId: actorUserId,
        action: 'CERTIFICATE_STATUS_CHANGED',
        module: 'M7',
        entityId: certificateId,
        requestId: request.id,
        details: { status: 'collected' },
      },
      tx
    );
    // Legacy H2B order only: the trusted signed courrier already exists.
    const circuit = await activeM7ClosureCircuit(tx, phase.id);
    if (circuit?.status === 'signed_returned' && (await hasTrustedM7Closure(tx, phase.id))) {
      await completeM7(tx, {
        phaseId: phase.id,
        requestId: request.id,
        actorUserId,
        closureDocumentUrl: circuit.signedDocumentUrl,
        closureId: circuit.id,
        trigger: 'handover_after_signed_closure',
        now,
      });
    }
    return collected;
  });
  return toCertificateView(updated);
}

/** Applicant view of the M6 bundle: the "avis R3" and the assigned R3 agent
 *  never leave the server for an applicant. Pure functions, no database. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toApplicantPacView, toApplicantSiteInspectionBundle } from './applicant-view.js';
import type { SiteInspectionBundle } from './site-inspection.types.js';

const AT = new Date('2026-10-13T08:00:00Z');
const full = (): SiteInspectionBundle => ({
  phase: { id: 6, status: 'open', openedAt: AT, closedAt: null },
  payment: {
    id: 3,
    status: 'validated',
    invoiceFileUrl: 'u/i',
    invoiceUploadedAt: AT,
    proofFileUrl: 'u/p',
    proofUploadedAt: AT,
    validatedAt: AT,
    rejectionReason: null,
    rejectionAction: null,
  },
  siteVisit: { id: 9, r3AgentId: 42, scheduledAt: AT, location: 'Hangar 3', status: 'held' },
  inspection: {
    id: 1,
    r3AgentId: 42,
    verdict: 'non_compliant',
    note: 'Avis interne DN',
    submittedAt: AT,
  },
});

describe('toApplicantSiteInspectionBundle', () => {
  it('before completion exposes only the current prepared closure CR for signature', () => {
    const source = full();
    source.resultEvidence = {
      packageId: 77, revision: 4, performedAt: AT, recordedAt: AT,
      supervisionReport: { present: true, documentVersionId: 88, document: { documentVersionId: 88, assetId: 99, fileUrl: 'secret-pdf', originalName: 'supervision.pdf', mimeType: 'application/pdf', sizeBytes: 100 } },
      fncs: [{ id: 12, clientCreationId: '88888888-8888-4888-8888-888888888888', businessReference: 'FNC-SECRET', description: 'internal finding', hasDocument: false, documentVersionId: null, document: null, createdAt: AT }],
      fncCount: 1, fncFullyDocumentedCount: 0, fncIncompleteCount: 1, incompleteFncIds: [12],
      evidenceStage: 'result_evidence_in_progress',
      closureMeetingReport: {
        prepared: { present: true, documentVersionId: 101, document: { documentVersionId: 101, assetId: 102, fileUrl: 'prepared-current', originalName: 'cr-prepare.pdf', mimeType: 'application/pdf', sizeBytes: 200 } },
        signed: { present: false, documentVersionId: null, document: null },
        final: null,
      },
      completeness: { complete: false, blockers: ['closure_signed_cr_missing'], incompleteFncIds: [12] },
      completedAt: null,
      capabilities: {
        canUploadSupervisionReport: false, canReplaceSupervisionReport: true, canCreateFnc: true,
        canEditFnc: true, canUploadFncDocument: true, canReplaceFncDocument: true,
        canUploadClosurePreparedCr: true, canReplaceClosurePreparedCr: false, canRecordClosureSignedReturn: false,
      },
    };
    const out = toApplicantSiteInspectionBundle(source);
    assert.deepEqual(out.closureMeetingCrToSign, {
      fileUrl: 'prepared-current', originalName: 'cr-prepare.pdf', mimeType: 'application/pdf', sizeBytes: 200,
    });
    assert.equal(out.resultDossier, null);
    assert.doesNotMatch(JSON.stringify(out), /resultEvidence|FNC-SECRET|secret-pdf|internal finding|packageId|revision|documentVersionId|assetId/);
  });

  it('after completion publishes the integrity-valid result dossier without internal metadata', () => {
    const source = full();
    const document = (documentVersionId: number, assetId: number, fileUrl: string, originalName: string) => ({
      documentVersionId, assetId, fileUrl, originalName, mimeType: 'application/pdf' as const, sizeBytes: 200,
    });
    source.resultEvidence = {
      packageId: 77, revision: 9, performedAt: AT, recordedAt: AT,
      supervisionReport: { present: true, documentVersionId: 88, document: document(88, 89, 'supervision-final', 'supervision.pdf') },
      fncs: [
        { id: 12, clientCreationId: '88888888-8888-4888-8888-888888888888', businessReference: 'FNC-12', description: 'Écart douze', hasDocument: true, documentVersionId: 90, document: document(90, 91, 'fnc-12', 'fnc-12.pdf'), createdAt: AT },
        { id: 13, clientCreationId: '99999999-9999-4999-8999-999999999999', businessReference: null, description: 'Écart treize', hasDocument: true, documentVersionId: 92, document: document(92, 93, 'fnc-13', 'fnc-13.pdf'), createdAt: AT },
      ],
      fncCount: 2, fncFullyDocumentedCount: 2, fncIncompleteCount: 0, incompleteFncIds: [],
      evidenceStage: 'result_evidence_ready_for_closure_cr',
      closureMeetingReport: {
        prepared: { present: true, documentVersionId: 94, document: document(94, 95, 'prepared-old', 'prepare.pdf') },
        signed: { present: true, documentVersionId: 96, document: document(96, 97, 'signed-final', 'signe.pdf') },
        final: document(96, 97, 'signed-final', 'signe.pdf'),
      },
      completeness: { complete: true, blockers: [], incompleteFncIds: [] },
      completedAt: AT,
      capabilities: {
        canUploadSupervisionReport: false, canReplaceSupervisionReport: false, canCreateFnc: false,
        canEditFnc: false, canUploadFncDocument: false, canReplaceFncDocument: false,
        canUploadClosurePreparedCr: false, canReplaceClosurePreparedCr: false, canRecordClosureSignedReturn: false,
      },
    };
    const out = toApplicantSiteInspectionBundle(source);
    assert.equal(out.closureMeetingCrToSign, null);
    assert.equal(out.resultDossier?.completedAt, AT);
    assert.equal(out.resultDossier?.supervisionReport.fileUrl, 'supervision-final');
    assert.deepEqual(out.resultDossier?.fncs.map(fnc => [fnc.id, fnc.file.fileUrl]), [[12, 'fnc-12'], [13, 'fnc-13']]);
    assert.equal(out.resultDossier?.closureMeetingReport.fileUrl, 'signed-final');
    const json = JSON.stringify(out);
    assert.doesNotMatch(json, /prepared-old|packageId|revision|clientCreationId|documentVersionId|assetId|createdAt|createdBy|teamId|storageKey|blockers/);
  });

  it('never carries the avis R3, even when one exists', () => {
    const out = toApplicantSiteInspectionBundle(full());
    assert.equal(out.inspection, null);
    const json = JSON.stringify(out);
    assert.doesNotMatch(json, /Avis interne DN|non_compliant|verdict/);
  });

  it('drops the assigned R3 agent id from the site visit, keeps what the applicant needs', () => {
    const out = toApplicantSiteInspectionBundle(full());
    assert.deepEqual(out.siteVisit, {
      id: 9,
      scheduledAt: AT,
      location: 'Hangar 3',
      status: 'held',
    });
    assert.doesNotMatch(JSON.stringify(out), /r3AgentId|"42"|:42\b/);
  });

  it('whitelist: a field added to the source later is not passed through', () => {
    const source = full();
    (source.siteVisit as unknown as Record<string, unknown>).internalNote = 'secret';
    assert.doesNotMatch(
      JSON.stringify(toApplicantSiteInspectionBundle(source)),
      /internalNote|secret/
    );
  });

  it('phase and own payment are unchanged; empty bundle stays empty', () => {
    const source = full();
    const out = toApplicantSiteInspectionBundle(source);
    assert.equal(out.phase, source.phase);
    assert.equal(out.payment, source.payment);
    assert.deepEqual(
      toApplicantSiteInspectionBundle({
        phase: null,
        payment: null,
        siteVisit: null,
        inspection: null,
      }),
      {
        phase: null, payment: null, siteVisit: null, inspection: null,
        closureMeetingCrToSign: null, resultDossier: null, closureCourrier: null,
      }
    );
  });

  it('does not mutate the staff bundle it reads from', () => {
    const source = full();
    toApplicantSiteInspectionBundle(source);
    assert.equal(source.siteVisit?.r3AgentId, 42);
    assert.equal(source.inspection?.note, 'Avis interne DN');
  });
});

it('whitelists PAC history and hides every storage, document and reviewer identity', () => {
  const view = toApplicantPacView({ fncId: 12, pacState: 'revision_requested', submissionCount: 1, canApplicantSubmitPac: true, canTeamReviewPac: false, integrityBlocker: null,
    currentSubmission: { id: 31, revisionNumber: 1, submittedAt: AT, reviewDecision: 'revision_requested', reviewReason: 'Corriger', reviewedAt: AT, reviewedByUserId: 777, file: { documentVersionId: 41, assetId: 51, fileUrl: '/api/files/51', originalName: 'pac.pdf', mimeType: 'application/pdf', sizeBytes: 100 } },
    submissionHistory: [{ id: 31, revisionNumber: 1, submittedAt: AT, reviewDecision: 'revision_requested', reviewReason: 'Corriger', reviewedAt: AT, reviewedByUserId: 777, file: { documentVersionId: 41, assetId: 51, fileUrl: '/api/files/51', originalName: 'pac.pdf', mimeType: 'application/pdf', sizeBytes: 100 } }],
  });
  assert.equal(view.currentSubmission?.reviewReason, 'Corriger');
  assert.doesNotMatch(JSON.stringify(view), /reviewedByUserId|canTeamReviewPac|documentVersionId|assetId|storageKey|777/);
});

describe('GET /site-inspection/by-request/:id - wiring', () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const controller = fs.readFileSync(path.join(dir, 'site-inspection.controller.ts'), 'utf8');
  const getBundle = controller.slice(controller.indexOf('export async function getBundle'));
  // Bound the slice at the next export: the body holds indented closers
  // (try/catch), and no file ending puts a newline after the final '}' - so
  // '\n}\n' can miss (-1) and let the slice swallow the rest of the file.
  const nextExport = getBundle.indexOf('\nexport ', 1);
  const body = nextExport === -1 ? getBundle : getBundle.slice(0, nextExport);

  it('an applicant caller gets the applicant view, staff the full bundle', () => {
    assert.match(body, /req\.applicant \? toApplicantSiteInspectionBundle\(bundle\) : bundle/);
  });
  it('no other res.json in the handler could bypass it', () => {
    assert.equal((body.match(/res\.json\(/g) ?? []).length, 1);
  });
});

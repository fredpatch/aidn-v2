/** INSPECTION-V2H-H1 - pure M7 certificate lifecycle rules. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CERTIFICATE_LIFECYCLE,
  certificateRenderSnapshot,
  decideCertificateTransition,
  isCertificateContentEditable,
  isCoherentCollection,
  type CertificateTransitionTarget,
} from './certificate-transitions.js';
import { toApplicantCertificateBundle, type CertificateBundle } from './certificates.types.js';

describe('M7 certificate transition policy', () => {
  it('applies exactly the next step of the Sprint 6 order', () => {
    assert.deepEqual([...CERTIFICATE_LIFECYCLE], ['in_preparation', 'printed', 'signed', 'archived', 'notified', 'collected']);
    const steps: Array<[string, CertificateTransitionTarget]> = [
      ['in_preparation', 'printed'], ['printed', 'signed'], ['signed', 'archived'], ['archived', 'notified'], ['notified', 'collected'],
    ];
    for (const [from, to] of steps) assert.equal(decideCertificateTransition(from, to), 'apply', `${from} -> ${to}`);
  });

  it('treats the current status as an exact replay', () => {
    for (const status of CERTIFICATE_LIFECYCLE.slice(1)) {
      assert.equal(decideCertificateTransition(status, status as CertificateTransitionTarget), 'replay', status);
    }
  });

  it('refuses jumps, steps back and unknown statuses', () => {
    const targets = CERTIFICATE_LIFECYCLE.slice(1) as CertificateTransitionTarget[];
    for (const from of CERTIFICATE_LIFECYCLE) {
      for (const to of targets) {
        const index = (s: string) => CERTIFICATE_LIFECYCLE.indexOf(s as never);
        if (from === to || index(to) === index(from) + 1) continue;
        assert.throws(() => decideCertificateTransition(from, to), { message: 'INVALID_STATUS_TRANSITION' }, `${from} -> ${to}`);
      }
    }
    assert.throws(() => decideCertificateTransition('lost', 'printed'), { message: 'INVALID_STATUS_TRANSITION' });
  });

  it('freezes content and generation from printed onwards', () => {
    assert.equal(isCertificateContentEditable('in_preparation'), true);
    for (const status of CERTIFICATE_LIFECYCLE.slice(1)) assert.equal(isCertificateContentEditable(status), false, status);
  });

  it('ANO-09: a collected certificate is coherent with M7 open (courrier to come) or with M7 closed and the dossier completed', () => {
    const at = new Date('2026-12-04T10:00:00Z');
    const handedOver = { certificateStatus: 'collected', collectedAt: at, phaseStatus: 'open', phaseClosedAt: null, requestStatus: 'in_progress' };
    assert.equal(isCoherentCollection(handedOver), true, 'handed over, closure courrier still to come');
    assert.equal(isCoherentCollection({ ...handedOver, requestStatus: 'completed' }), false, 'completed dossier with M7 open');
    assert.equal(isCoherentCollection({ ...handedOver, phaseClosedAt: at }), false, 'open phase with a closing date');
    const closed = { certificateStatus: 'collected', collectedAt: at, phaseStatus: 'closed', phaseClosedAt: at, requestStatus: 'completed' };
    assert.equal(isCoherentCollection(closed), true, 'historical or closure-completed');
    assert.equal(isCoherentCollection({ ...closed, phaseStatus: null }), false);
    assert.equal(isCoherentCollection({ ...closed, phaseClosedAt: null }), false);
    assert.equal(isCoherentCollection({ ...closed, requestStatus: 'in_progress' }), false);
    assert.equal(isCoherentCollection({ ...closed, requestStatus: 'rejected' }), false);
    assert.equal(isCoherentCollection({ ...closed, collectedAt: null }), false);
    assert.equal(isCoherentCollection({ ...handedOver, collectedAt: null }), false);
    assert.equal(isCoherentCollection({ ...handedOver, certificateStatus: 'notified' }), false);
  });

  it('render snapshot changes with any rendered field', () => {
    const row = {
      status: 'in_preparation', certificateType: 'agreement', approvalReferenceNumber: 'A', expiresAt: null,
      initialIssueDate: null, currentIssueDate: null, dgFullNameOverride: null, scopeDetails: { a: 1 },
    };
    const base = certificateRenderSnapshot(row);
    assert.equal(certificateRenderSnapshot({ ...row }), base);
    for (const change of [{ status: 'printed' }, { certificateType: 'recognition' }, { approvalReferenceNumber: 'B' }, { expiresAt: new Date(0) }, { dgFullNameOverride: 'X' }, { scopeDetails: { a: 2 } }]) {
      assert.notEqual(certificateRenderSnapshot({ ...row, ...change }), base, JSON.stringify(change));
    }
  });
});

describe('applicant certificate projection', () => {
  it('keeps only status, notifiedAt and collectedAt', () => {
    const bundle = {
      phase: { id: 1, status: 'open', openedAt: new Date(0), closedAt: null },
      payment: null,
      certificate: {
        id: 9, reference: 'CERT-2026-1', certificateType: 'agreement', typeOverriddenBy: 4, status: 'signed', createdAt: new Date(0),
        printedAt: new Date(0), signedAt: new Date(0), signedFileUrl: '/api/files/5', currentDocumentUrl: '/api/files/5', archivedAt: null,
        notifiedAt: null, collectedAt: null, approvalReferenceNumber: 'X', expiresAt: null, initialIssueDate: null, currentIssueDate: null,
        dgFullNameOverride: 'DG', scopeDetails: null, daysToDeliver: null, daysToCollect: null,
      },
    } as CertificateBundle;
    const projected = toApplicantCertificateBundle(bundle);
    assert.deepEqual(projected.certificate, { status: 'signed', notifiedAt: null, collectedAt: null });
    assert.equal(projected.phase, bundle.phase);
    assert.equal(toApplicantCertificateBundle({ ...bundle, certificate: null }).certificate, null);
  });
});

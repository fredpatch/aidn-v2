import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { OPERATIONAL_OWNERS } from '@aidn/shared';
import { buildChecklist, certificateWorkflowSummary } from './helpers';
import type { CertificateBundle } from './types';
import { APPLICANT_OWNER, ASSISTANT_DG_OWNER, DN_OWNER, FINANCE_OWNER, RECEPTION_OWNER } from '../owners';

const payment = (over: Record<string, unknown>) => ({
  id: 1,
  status: 'awaiting_proof',
  invoiceFileUrl: '/inv.pdf',
  invoiceUploadedAt: null,
  proofFileUrl: null,
  proofUploadedAt: null,
  validatedAt: null,
  rejectionReason: null,
  rejectionAction: null,
  ...over,
});
const certificate = (over: Record<string, unknown>) => ({
  id: 1,
  reference: 'C-1',
  status: 'in_preparation',
  approvalReferenceNumber: 'REF',
  authoritativeApprovalNumber: null,
  effectiveApprovalNumber: 'REF',
  approvalNumberMismatch: null,
  scopeDetails: 'scope',
  printedAt: null,
  signedAt: null,
  signedFileUrl: null,
  archivedAt: null,
  notifiedAt: null,
  collectedAt: null,
  ...over,
});
const bundle = (over: Record<string, unknown>): CertificateBundle =>
  ({
    phase: { id: 1, status: 'open', openedAt: '2026-01-01', closedAt: null },
    payment: payment({ status: 'validated' }),
    certificate: null,
    ...over,
  }) as unknown as CertificateBundle;

describe('certificateWorkflowSummary (SESSION1-UX-1 §7.6)', () => {
  it('awaiting_proof: Preuve de paiement attendue du postulant, applicant, waiting', () => {
    const s = certificateWorkflowSummary(bundle({ payment: payment({}) }));
    expect(s.title).toBe('Preuve de paiement attendue du postulant');
    expect(s.owner).toEqual(APPLICANT_OWNER);
    expect(s.state).toBe('waiting');
  });

  it('pending_validation: Paiement à valider, Finance', () => {
    const s = certificateWorkflowSummary(
      bundle({ payment: payment({ status: 'pending_validation', proofFileUrl: '/p.pdf' }) })
    );
    expect(s.title).toBe('Paiement à valider');
    expect(s.owner).toEqual(FINANCE_OWNER);
  });

  it('no invoice: Facture à envoyer, Finance', () => {
    const s = certificateWorkflowSummary(bundle({ payment: payment({ invoiceFileUrl: null }) }));
    expect(s.title).toBe('Facture à envoyer');
    expect(s.owner).toEqual(FINANCE_OWNER);
  });

  it('lifecycle titles carry their accents and DN owns the steps', () => {
    const done = { status: 'generated', printedAt: 'x' };
    const signed = { ...done, signedAt: 'x', signedFileUrl: 'u' };
    const archived = { ...signed, archivedAt: 'x' };
    const notified = { ...archived, notifiedAt: 'x' };
    const title = (cert: Record<string, unknown> | null) =>
      certificateWorkflowSummary(bundle({ certificate: cert === null ? null : certificate(cert) })).title;
    expect([title(null), title({}), title(done), title(signed), title(archived), title(notified)]).toEqual([
      'Certificat à créer',
      'Document à générer',
      'Retour signé à enregistrer',
      'Archivage à effectuer',
      // INSPECTION-V2H-H2C - without the server's M7 view: a neutral state;
      // the invitation is never offered by default.
      'Suivi de la délivrance indisponible',
      'Remise du certificat à enregistrer',
    ]);
    expect(certificateWorkflowSummary(bundle({ certificate: certificate({}) })).owner).toEqual(DN_OWNER);
  });
});

describe('certificate collection ruling (final review I2)', () => {
  it('Remise du certificat à enregistrer stays DN action_required on the phase page (the cockpit says the applicant is awaited)', () => {
    const notified = certificate({
      status: 'notified',
      printedAt: 'x',
      signedAt: 'x',
      signedFileUrl: 'u',
      archivedAt: 'x',
      notifiedAt: 'x',
    });
    const s = certificateWorkflowSummary(bundle({ certificate: notified }));
    expect(s.title).toBe('Remise du certificat à enregistrer');
    expect(s.owner).toEqual(DN_OWNER);
    expect(s.state).toBe('action_required');
  });
});

describe('accents in phase helpers', () => {
  it('no text uses a bare infinitive after "a" instead of "à"', () => {
    for (const dir of ['preliminary', 'formal', 'deep-evaluation', 'site-inspection', 'certificates']) {
      const src = readFileSync(resolve(process.cwd(), 'src/pages/phases', dir, 'helpers.ts'), 'utf-8');
      expect(src).not.toMatch(/ a (résoudre|clôturer|créer|générer|enregistrer|effectuer|notifier)\b/);
    }
  });
});

describe('ANO-09 - M7 summary and checklist from the server view', () => {
  const archivedFields = { printedAt: 'x', signedAt: 'x', signedFileUrl: 'u', archivedAt: 'x' };
  const archived = certificate({ status: 'archived', ...archivedFields });
  const collected = certificate({ status: 'collected', ...archivedFields, notifiedAt: 'x', collectedAt: 'x' });
  const m7 = (o: { state?: string; canInvite?: boolean; deliveryBlocker?: string; closureBlocker?: string; basis?: string | null } = {}) =>
    ({
      available: true,
      deliverables: [],
      deliveryReadiness: { ready: !o.deliveryBlocker, blockers: o.deliveryBlocker ? [{ code: o.deliveryBlocker }] : [] },
      readiness: { ready: !o.closureBlocker, blockers: o.closureBlocker ? [{ code: o.closureBlocker }] : [] },
      closure: { state: o.state ?? 'not_ready', submittedAt: null, signatureSentAt: null, signedReturnedAt: null, canInvite: !!o.canInvite, invitationBasis: o.basis ?? null },
    }) as never;

  it('before the invitation: the documentary approval blockers, then the invitation; never a closure courrier', () => {
    const blocked = certificateWorkflowSummary(bundle({ certificate: archived }), m7({ deliveryBlocker: 'M7_DELIVERABLE_NOT_FINALIZED', closureBlocker: 'M7_DELIVERABLE_NOT_FINALIZED' }));
    expect([blocked.title, blocked.description]).toEqual(['Approbation documentaire à finaliser', 'Des courriers d’acceptation ou d’approbation restent à finaliser.']);
    const ready = certificateWorkflowSummary(bundle({ certificate: archived }), m7({ canInvite: true, closureBlocker: 'M7_CERTIFICATE_NOT_COLLECTED' }));
    expect([ready.title, ready.state, ready.owner]).toEqual(['Postulant à inviter au retrait', 'action_required', DN_OWNER]);
    expect(ready.description).not.toMatch(/courrier de clôture/i);
  });

  it('after the handover, before the signed return: « Courrier de clôture à traiter », then the courrier states; the phase is not done', () => {
    const summary = (o: Parameters<typeof m7>[0]) => certificateWorkflowSummary(bundle({ certificate: collected }), m7(o));
    const toProcess = summary({ state: 'ready', basis: 'documentary_approval' });
    expect(toProcess).toMatchObject({
      title: 'Courrier de clôture à traiter',
      description: 'Le certificat a été remis au postulant. Déposer puis faire signer le courrier de clôture pour terminer la phase.',
      state: 'action_required',
      owner: OPERATIONAL_OWNERS.dnSupervisor,
    });
    expect(summary({ state: 'submitted' })).toMatchObject({ title: 'Courrier de clôture à mettre en circuit', owner: RECEPTION_OWNER });
    expect(summary({ state: 'in_signature' })).toMatchObject({ title: 'Retour DG du courrier de clôture attendu', owner: ASSISTANT_DG_OWNER, state: 'waiting' });
    expect(summary({ state: 'anomaly' }).state).toBe('blocked');
    for (const state of ['ready', 'submitted', 'in_signature']) {
      expect(summary({ state }).state, state).not.toBe('done');
      expect(summary({ state }).title, state).not.toMatch(/terminée|clôturée/);
    }
  });

  it('only the closed phase (closure courrier signed return) is done', () => {
    const closedBundle = bundle({ certificate: collected, phase: { id: 1, status: 'closed', openedAt: '2026-01-01', closedAt: '2026-02-01' } });
    expect(certificateWorkflowSummary(closedBundle, m7({ state: 'signed_returned' })).state).toBe('done');
  });

  it('checklist: business order; the handover is not the completion', () => {
    const labels = buildChecklist(bundle({ certificate: collected }), m7({ state: 'ready' })).map((item) => item.label);
    expect(labels).toEqual([
      'Facture envoyée au postulant',
      'Preuve de paiement soumise',
      'Paiement validé (certificat créé)',
      'Champs du certificat renseignés',
      'Document généré',
      'Imprimé',
      'Retour signé enregistré',
      'Archivé',
      'Approbation documentaire finalisée',
      'Postulant invité au retrait',
      'Certificat remis',
      'Courrier de clôture signé reçu',
      'Phase clôturée / dossier terminé',
    ]);
    const open = buildChecklist(bundle({ certificate: collected }), m7({ state: 'ready' }));
    const done = (items: typeof open, label: string) => items.find((item) => item.label === label)?.done;
    expect([done(open, 'Certificat remis'), done(open, 'Courrier de clôture signé reçu'), done(open, 'Phase clôturée / dossier terminé')]).toEqual([true, false, false]);
    const closed = buildChecklist(
      bundle({ certificate: collected, phase: { id: 1, status: 'closed', openedAt: '2026-01-01', closedAt: '2026-02-01' } }),
      m7({ state: 'signed_returned' })
    );
    expect([done(closed, 'Courrier de clôture signé reçu'), done(closed, 'Phase clôturée / dossier terminé')]).toEqual([true, true]);
  });

  it('grandfathered pre-H2: history (optional rows) only once M7 is closed', () => {
    const optional = (phaseStatus: string) =>
      buildChecklist(bundle({ certificate: collected, phase: { id: 1, status: phaseStatus, openedAt: '2026-01-01', closedAt: null } }), m7({ basis: 'pre_h2' }))
        .filter((item) => item.optional)
        .map((item) => item.label);
    expect(optional('open')).toEqual([]);
    expect(optional('closed')).toEqual(['Approbation documentaire finalisée', 'Courrier de clôture signé reçu']);
  });
});

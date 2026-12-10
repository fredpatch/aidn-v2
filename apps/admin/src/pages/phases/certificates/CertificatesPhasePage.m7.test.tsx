/** INSPECTION-V2H-H2C / ANO-09 - the M7 delivery page: payment, certificate,
 *  « Approbation documentaire », invitation, handover, closure courrier.
 *  Every action follows the server's capabilities (deliverables view and
 *  closure state seeded here), never a client-side lifecycle. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { AxiosError, AxiosHeaders } from 'axios';
import type { PhaseClosureState } from '@aidn/shared';
import { api } from '../../../lib/axios';
import type {
  CertificateBundle,
  CertificateView,
  M7DeliverableView,
  M7DeliverablesView,
} from '../../../lib/api/certificates.types';
import type { DossierState } from '../../../lib/api/phases.types';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import { uploadFile } from '../../../lib/uploads';
import { renderWithProviders } from '../../../test/render';
import CertificatesPhasePage from './CertificatesPhasePage';
import { FINALIZE_CONFIRMATION } from './components/DeliverablesCard';
import { INVITATION_GATE_NOTICE } from './components/CollectionCards';

const auth = vi.hoisted(() => ({ roles: ['dn_supervisor'] as string[] }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { roles: auth.roles } }) }));
vi.mock('../../../lib/uploads', () => ({ uploadFile: vi.fn() }));

const PHASE_ID = 7;
const LABELS: Record<string, string> = {
  responsible_manager_acceptance: 'Courrier d’acceptation du Dirigeant responsable',
  maintenance_manager_acceptance: 'Courrier d’acceptation du Responsable entretien',
  sms_manager_acceptance: 'Courrier d’acceptation du Responsable SGS',
  quality_manager_acceptance: 'Courrier d’acceptation du Responsable qualité',
  mpm_acceptance: 'Courrier d’acceptation du MPM',
  quality_manual_acceptance: 'Courrier d’acceptation du Manuel Qualité',
  quality_manual_approval: 'Courrier d’approbation du Manuel Qualité',
  capability_list_approval: 'Courrier d’approbation de la liste des capacités',
};
const ALWAYS = Object.keys(LABELS).slice(0, 5);

const row = (type: string, over: Partial<M7DeliverableView> = {}): M7DeliverableView => ({
  type: type as M7DeliverableView['type'],
  label: LABELS[type],
  alwaysRequired: ALWAYS.includes(type),
  applicability: ALWAYS.includes(type) ? 'required' : null,
  applicabilityReason: null,
  hasDocument: false,
  fileUrl: null,
  finalizedAt: null,
  canSetApplicability: !ALWAYS.includes(type),
  canUpload: ALWAYS.includes(type),
  canFinalize: false,
  ...over,
});

function view(over: Partial<M7DeliverablesView> = {}, rows: Partial<Record<string, Partial<M7DeliverableView>>> = {}): M7DeliverablesView {
  return {
    available: true,
    deliverables: Object.keys(LABELS).map((type) => row(type, rows[type])),
    readiness: {
      ready: false,
      blockers: [
        { code: 'M7_CERTIFICATE_NOT_ARCHIVED' },
        { code: 'M7_DELIVERABLE_APPLICABILITY_PENDING', deliverableTypes: ['quality_manual_acceptance'] },
        { code: 'M7_CERTIFICATE_NOT_COLLECTED' },
      ],
    },
    deliveryReadiness: {
      ready: false,
      blockers: [
        { code: 'M7_CERTIFICATE_NOT_ARCHIVED' },
        { code: 'M7_DELIVERABLE_APPLICABILITY_PENDING', deliverableTypes: ['quality_manual_acceptance'] },
      ],
    },
    closure: {
      state: 'not_ready',
      submittedAt: null,
      signatureSentAt: null,
      signedReturnedAt: null,
      canInvite: false,
      invitationBasis: null,
    },
    ...over,
  };
}

const certificate = (over: Partial<CertificateView> = {}): CertificateView => ({
  id: 5,
  reference: 'CERT-1',
  certificateType: 'agreement',
  typeOverriddenBy: null,
  status: 'archived',
  createdAt: '2026-11-01T09:00:00.000Z',
  printedAt: '2026-11-02T09:00:00.000Z',
  signedAt: '2026-11-03T09:00:00.000Z',
  signedFileUrl: '/api/files/50',
  currentDocumentUrl: '/api/files/50',
  archivedAt: '2026-11-04T09:00:00.000Z',
  notifiedAt: null,
  collectedAt: null,
  approvalReferenceNumber: 'REF-1',
  authoritativeApprovalNumber: null,
  effectiveApprovalNumber: 'REF-1',
  approvalNumberMismatch: null,
  expiresAt: null,
  initialIssueDate: null,
  currentIssueDate: null,
  dgFullNameOverride: null,
  scopeDetails: null,
  daysToDeliver: null,
  daysToCollect: null,
  ...over,
});

const bundle = (cert: CertificateView | null = certificate(), phaseStatus = 'open'): CertificateBundle => ({
  phase: { id: PHASE_ID, status: phaseStatus, openedAt: '2026-11-01T09:00:00.000Z', closedAt: null },
  payment: {
    id: 1,
    status: 'validated',
    invoiceFileUrl: '/api/files/1',
    invoiceUploadedAt: '2026-11-01T09:00:00.000Z',
    proofFileUrl: '/api/files/2',
    proofUploadedAt: '2026-11-01T10:00:00.000Z',
    validatedAt: '2026-11-01T11:00:00.000Z',
    rejectionReason: null,
    rejectionAction: null,
  },
  certificate: cert,
});

const closureState = (over: Partial<PhaseClosureState> = {}): PhaseClosureState => ({
  phaseId: PHASE_ID,
  phaseStatus: 'open',
  closure: null,
  history: [],
  readiness: { ready: false, blockerCode: 'M7_CERTIFICATE_NOT_ARCHIVED', blockerMessage: 'x' },
  ...over,
});
const circuit = (status: 'submitted' | 'in_signature_circuit' | 'signed_returned' | 'cancelled') => ({
  id: 3,
  phaseId: PHASE_ID,
  requestId: 42,
  status,
  draftDocumentUrl: '/api/files/60',
  signedDocumentUrl: status === 'signed_returned' ? '/api/files/61' : null,
  submittedAt: '2026-11-05T09:00:00.000Z',
  signatureSentAt: status === 'submitted' ? null : '2026-11-06T09:00:00.000Z',
  signedAt: status === 'signed_returned' ? '2026-11-07T09:00:00.000Z' : null,
});

const dossier: DossierState = {
  status: 'in_progress',
  closed: false,
  closedAt: null,
  rejectionReason: null,
  identity: {
    reference: 'DEM-42',
    organisationName: 'OMA 42',
    applicantName: 'Jean',
    statusLabel: 'En cours',
    requestType: 'issuance',
  },
};

const forbidden = () =>
  new AxiosError('Forbidden', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 403,
    statusText: 'Forbidden',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: { code: 'FORBIDDEN', message: 'Accès refusé.' },
  });

interface Seed {
  bundle?: CertificateBundle;
  m7?: M7DeliverablesView | null;
  closure?: PhaseClosureState | null;
}

function renderPage({ bundle: b = bundle(), m7 = view(), closure = closureState() }: Seed = {}) {
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url.endsWith('/deliverables')) {
      if (!m7) throw forbidden();
      return { data: m7 };
    }
    if (url.startsWith('/phase-closures/')) {
      if (!closure) throw forbidden();
      return { data: closure };
    }
    if (url.startsWith('/certificates/by-request/')) return { data: b };
    return { data: null };
  });
  const seed: Array<[readonly unknown[], unknown]> = [
    [queryKeys.phases.dossierState('42'), dossier],
    [queryKeys.phases.summary('42'), []],
    [queryKeys.certificates.bundle('42'), b],
  ];
  if (m7) seed.push([queryKeys.certificates.deliverables('42'), m7]);
  if (closure) seed.push([queryKeys.phaseClosure.byPhase(PHASE_ID), closure]);
  return renderWithProviders(
    <Routes>
      <Route path="/demandes/:requestId/delivrance" element={<CertificatesPhasePage />} />
    </Routes>,
    { route: '/demandes/42/delivrance', seed }
  );
}

const section = (name: string | RegExp) => screen.getByRole('region', { name });
const rowOf = (label: string) => screen.getByRole('listitem', { name: label });

beforeEach(() => {
  auth.roles = ['dn_supervisor'];
  vi.restoreAllMocks();
  vi.mocked(uploadFile).mockReset().mockResolvedValue({ uploadAssetId: 77 } as never);
});

describe('M7 page order and deliverables', () => {
  it('ANO-09: renders payment, certificate, documentary approval, invitation, handover, closure courrier - in that order', async () => {
    renderPage();
    const order = [
      await screen.findByText('Génération et cycle de délivrance'),
      section('Approbation documentaire'),
      section('Invitation au retrait'),
      section('Remise du certificat'),
      section('Courrier de clôture de la phase de délivrance'),
    ];
    const payment = screen.getAllByText(/Paiement/).find((node) => node.closest('.card'));
    expect(payment).toBeDefined();
    const nodes = [payment!, ...order];
    for (let index = 1; index < nodes.length; index += 1) {
      expect(nodes[index - 1].compareDocumentPosition(nodes[index]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('shows the eight deliverables with the workshop labels; the five always-required ones are « Requis » with no selector', () => {
    renderPage();
    const card = section('Approbation documentaire');
    for (const label of Object.values(LABELS)) expect(within(card).getByText(label)).toBeInTheDocument();
    const required = within(card).getByRole('list', { name: 'Courriers requis' });
    expect(within(required).getAllByRole('listitem')).toHaveLength(5);
    expect(within(required).getAllByText('Requis')).toHaveLength(5);
    expect(within(required).queryByRole('radio')).toBeNull();
    expect(within(required).getAllByText('Document attendu')).toHaveLength(5);
  });

  it('the Quality Manual is one coupled decision; « Oui » requires a reason and sends one PATCH', async () => {
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({ data: view() });
    renderPage();
    expect(screen.getAllByText('Le Manuel Qualité est-il intégré au MPM ?')).toHaveLength(1);
    const group = screen.getByRole('group', { name: 'Le Manuel Qualité est-il intégré au MPM ?' });
    expect(within(group).getAllByRole('radio')).toHaveLength(2);
    fireEvent.click(within(group).getByLabelText('Oui'));
    const save = within(group).getByRole('button', { name: 'Enregistrer la décision' });
    expect(save).toBeDisabled();
    fireEvent.change(within(group).getByLabelText(/Motif/), { target: { value: 'Intégré au chapitre 2' } });
    fireEvent.click(save);
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/certificates/requests/42/deliverables/applicability/quality_manual', {
        integratedInMpm: true,
        reason: 'Intégré au chapitre 2',
      })
    );
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('« Non » on the capability list sends integratedInMpm false without a reason', async () => {
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({ data: view() });
    renderPage();
    const group = screen.getByRole('group', { name: 'La liste des capacités est-elle intégrée au MPM ?' });
    fireEvent.click(within(group).getByLabelText('Non'));
    expect(within(group).queryByLabelText(/Motif/)).toBeNull();
    fireEvent.click(within(group).getByRole('button', { name: 'Enregistrer la décision' }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/certificates/requests/42/deliverables/applicability/capability_list', {
        integratedInMpm: false,
      })
    );
  });

  it('integrated subjects read « Non applicable » with the internal reason; frozen subjects have no selector', () => {
    const notApplicable = { applicability: 'not_applicable' as const, applicabilityReason: 'Intégré au MPM', canUpload: false };
    renderPage({
      m7: view({}, {
        quality_manual_acceptance: { ...notApplicable, canSetApplicability: false },
        quality_manual_approval: { ...notApplicable, canSetApplicability: false },
        capability_list_approval: { ...notApplicable },
      }),
    });
    expect(within(rowOf(LABELS.quality_manual_acceptance)).getByText('Non applicable')).toBeInTheDocument();
    expect(within(rowOf(LABELS.quality_manual_approval)).getByText('Non applicable')).toBeInTheDocument();
    expect(within(rowOf(LABELS.capability_list_approval)).getByText('Non applicable')).toBeInTheDocument();
    const qm = screen.getByRole('group', { name: 'Le Manuel Qualité est-il intégré au MPM ?' });
    expect(within(qm).queryByRole('radio')).toBeNull();
    expect(within(qm).getByText('Oui')).toBeInTheDocument();
    expect(within(qm).getByText('Motif enregistré : Intégré au MPM')).toBeInTheDocument();
    expect(within(rowOf(LABELS.quality_manual_acceptance)).queryByLabelText(/Déposer/)).toBeNull();
  });

  it('upload and replace follow canUpload; the PDF goes through the shared upload flow', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: view() });
    renderPage({
      m7: view({}, {
        mpm_acceptance: { hasDocument: true, fileUrl: '/api/files/70', canFinalize: true },
        sms_manager_acceptance: { canUpload: false },
      }),
    });
    expect(within(rowOf(LABELS.sms_manager_acceptance)).queryByLabelText(/Déposer le courrier/)).toBeNull();
    expect(within(rowOf(LABELS.mpm_acceptance)).getByText('Document déposé')).toBeInTheDocument();
    const replace = screen.getByLabelText(`Remplacer le courrier - ${LABELS.mpm_acceptance}`);
    expect(replace).toHaveAttribute('accept', 'application/pdf,.pdf');
    const file = new File(['%PDF'], 'mpm.pdf', { type: 'application/pdf' });
    fireEvent.change(replace, { target: { files: [file] } });
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/certificates/requests/42/deliverables/mpm_acceptance/document', { uploadAssetId: 77 })
    );
    expect(uploadFile).toHaveBeenCalledWith(file);
    expect(screen.getByLabelText(`Déposer le courrier - ${LABELS.responsible_manager_acceptance}`)).toBeInTheDocument();
  });

  it('finalization is one confirmed operation: nothing is sent before « Confirmer et retourner »', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: view() });
    renderPage({ m7: view({}, { mpm_acceptance: { hasDocument: true, fileUrl: '/api/files/70', canFinalize: true } }) });
    fireEvent.click(within(rowOf(LABELS.mpm_acceptance)).getByRole('button', { name: 'Valider et retourner au postulant' }));
    expect(screen.getByText(FINALIZE_CONFIRMATION)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^(Valider|Publier|Envoyer)$/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer et retourner' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/certificates/requests/42/deliverables/mpm_acceptance/finalize'));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('a finalized letter is frozen: returned date and download, no replace or correction action', () => {
    renderPage({
      m7: view({}, {
        mpm_acceptance: { hasDocument: true, fileUrl: '/api/files/70', finalizedAt: '2026-11-10T09:00:00.000Z', canUpload: false },
      }),
    });
    const finalized = rowOf(LABELS.mpm_acceptance);
    expect(within(finalized).getByText('Retourné au postulant')).toBeInTheDocument();
    expect(within(finalized).getByText(/Retourné le 10\/11\/2026/)).toBeInTheDocument();
    expect(within(finalized).getByRole('button', { name: 'Télécharger' })).toBeInTheDocument();
    expect(within(finalized).queryByLabelText(/Remplacer|Déposer/)).toBeNull();
    expect(within(finalized).queryByRole('button', { name: /Valider|Annuler|Corriger|Réouvrir|Remplacer/ })).toBeNull();
  });

  it('a finalized letter whose file is no longer intact reads « Document indisponible » (server blocker), with no download', () => {
    renderPage({
      m7: view(
        { readiness: { ready: false, blockers: [{ code: 'M7_DELIVERABLE_FILE_INVALID', deliverableTypes: ['mpm_acceptance'] }] } },
        { mpm_acceptance: { hasDocument: true, fileUrl: '/api/files/70', finalizedAt: '2026-11-10T09:00:00.000Z', canUpload: false } }
      ),
    });
    const broken = rowOf(LABELS.mpm_acceptance);
    expect(within(broken).getByText('Document indisponible')).toBeInTheDocument();
    expect(within(broken).queryByRole('button', { name: 'Télécharger' })).toBeNull();
  });
});

describe('M7 closure courrier', () => {
  it('not ready: the server blockers in business wording, never raw codes, and no deposit', () => {
    renderPage();
    const card = section('Courrier de clôture de la phase de délivrance');
    expect(within(card).getByText('Le courrier de clôture ne peut pas encore être engagé.')).toBeInTheDocument();
    expect(within(card).getByText('Certificat non finalisé')).toBeInTheDocument();
    expect(within(card).getByText('Applicabilité de certains courriers à préciser')).toBeInTheDocument();
    expect(within(card).getByText('Le certificat doit avoir été remis au postulant avant le dépôt du courrier de clôture')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/M7_[A-Z_]+/);
    expect(within(card).queryByRole('button', { name: 'Déposer le courrier de clôture' })).toBeNull();
  });

  it('ready: the DN supervisor deposits the DN-signed PDF prepared outside AIDN', () => {
    renderPage({ m7: view({ readiness: { ready: true, blockers: [] }, closure: { ...view().closure, state: 'ready' } }) });
    const card = section('Courrier de clôture de la phase de délivrance');
    expect(within(card).getByText('Prêt pour le courrier de clôture')).toBeInTheDocument();
    expect(within(card).getByText(/signé par la DN et préparé hors AIDN/)).toBeInTheDocument();
    expect(within(card).getByLabelText('Courrier de clôture')).toHaveAttribute('accept', 'application/pdf,.pdf');
    expect(within(card).getByRole('button', { name: 'Déposer le courrier de clôture' })).toBeInTheDocument();
  });

  it('ready, but a DN agent: no deposit action', () => {
    auth.roles = ['dn_agent'];
    renderPage({ m7: view({ readiness: { ready: true, blockers: [] }, closure: { ...view().closure, state: 'ready' } }) });
    const card = section('Courrier de clôture de la phase de délivrance');
    expect(within(card).queryByRole('button', { name: 'Déposer le courrier de clôture' })).toBeNull();
  });

  it.each([
    ['submitted', 'submitted', 'Courrier déposé'],
    ['in_signature_circuit', 'in_signature', 'En signature DG'],
  ] as const)('%s reads « %s »', (status, state, title) => {
    renderPage({ m7: view({ closure: { ...view().closure, state } }), closure: closureState({ closure: circuit(status), readiness: null }) });
    expect(within(section('Courrier de clôture de la phase de délivrance')).getByText(title)).toBeInTheDocument();
  });

  it('signed return: « Courrier signé reçu », its date and document; M7 closed and the dossier completed', () => {
    renderPage({
      bundle: bundle(certificate({ status: 'collected', notifiedAt: '2026-11-05T09:00:00.000Z', collectedAt: '2026-11-06T09:00:00.000Z' }), 'closed'),
      m7: view({ closure: { ...view().closure, state: 'signed_returned', signedReturnedAt: '2026-11-07T09:00:00.000Z', invitationBasis: 'documentary_approval' } }),
      closure: closureState({ phaseStatus: 'closed', closure: circuit('signed_returned'), readiness: null }),
    });
    const card = section('Courrier de clôture de la phase de délivrance');
    expect(within(card).getByText('Courrier signé reçu')).toBeInTheDocument();
    expect(within(card).getByText(/Reçu le 07\/11\/2026/)).toBeInTheDocument();
    expect(within(card).getByText(/Phase de délivrance clôturée, dossier terminé\./)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Voir le courrier signé' })).toBeInTheDocument();
  });

  it('anomaly: a safe notice, no download of the broken evidence', () => {
    renderPage({
      m7: view({ closure: { ...view().closure, state: 'anomaly' } }),
      closure: closureState({ closure: circuit('signed_returned'), readiness: null }),
    });
    const card = section('Courrier de clôture de la phase de délivrance');
    expect(within(card).getByText('Anomalie de clôture')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Voir le courrier signé' })).toBeNull();
  });

  it('a cancelled attempt is recorded as « Courrier annulé »', () => {
    renderPage({ closure: closureState({ history: [circuit('cancelled')] }) });
    expect(within(section('Courrier de clôture de la phase de délivrance')).getByText(/Courrier annulé/)).toBeInTheDocument();
  });
});

describe('Invitation and handover (ANO-09: before the closure courrier)', () => {
  it('documentary approval incomplete: the gate notice and its blockers, no invitation or handover action', () => {
    renderPage();
    const card = section('Invitation au retrait');
    expect(within(card).getByText(INVITATION_GATE_NOTICE)).toBeInTheDocument();
    expect(within(card).getByText('Certificat non finalisé')).toBeInTheDocument();
    expect(within(card).getByText('Applicabilité de certains courriers à préciser')).toBeInTheDocument();
    expect(within(card).queryByText(/remis au postulant/)).toBeNull();
    expect(within(card).queryByRole('button')).toBeNull();
    expect(within(section('Remise du certificat')).queryByRole('button')).toBeNull();
  });

  it('documentary approval finalized (canInvite): the invitation is sent before any closure courrier, which stays blocked', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: null });
    renderPage({
      m7: view({
        deliveryReadiness: { ready: true, blockers: [] },
        readiness: { ready: false, blockers: [{ code: 'M7_CERTIFICATE_NOT_COLLECTED' }] },
        closure: { ...view().closure, state: 'not_ready', canInvite: true },
      }),
    });
    const courrier = section('Courrier de clôture de la phase de délivrance');
    expect(within(courrier).getByText('Le certificat doit avoir été remis au postulant avant le dépôt du courrier de clôture')).toBeInTheDocument();
    expect(within(courrier).queryByRole('button', { name: 'Déposer le courrier de clôture' })).toBeNull();
    fireEvent.click(within(section('Invitation au retrait')).getByRole('button', { name: 'Inviter le postulant à retirer le certificat' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/certificates/5/notify'));
  });

  it('invited: « Postulant invité au retrait » with its date; the handover is recorded without claiming the phase closed', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: null });
    renderPage({
      bundle: bundle(certificate({ status: 'notified', notifiedAt: '2026-11-08T09:00:00.000Z' })),
      m7: view({
        readiness: { ready: false, blockers: [{ code: 'M7_CERTIFICATE_NOT_COLLECTED' }] },
        closure: { ...view().closure, state: 'not_ready', invitationBasis: 'documentary_approval' },
      }),
    });
    const invitation = section('Invitation au retrait');
    expect(within(invitation).getByText('Postulant invité au retrait')).toBeInTheDocument();
    expect(within(invitation).getByText(/08\/11\/2026/)).toBeInTheDocument();
    const handover = section('Remise du certificat');
    expect(
      within(handover).getByText('Enregistrez la remise physique du certificat au postulant. Le courrier de clôture pourra ensuite être déposé.')
    ).toBeInTheDocument();
    expect(handover.textContent).not.toMatch(/clôturée|terminé/);
    fireEvent.click(within(handover).getByRole('button', { name: 'Enregistrer la remise du certificat' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/certificates/5/collected'));
  });

  it('handed over, M7 open: « Certificat remis le », the closure courrier becomes actionable; nothing reads closed or completed', () => {
    const scope = { qualification: 'Q', qualificationEn: 'Q', limitations: 'Nil' };
    renderPage({
      bundle: bundle(certificate({
        status: 'collected', notifiedAt: '2026-11-08T09:00:00.000Z', collectedAt: '2026-11-09T09:00:00.000Z',
        scopeDetails: { aeronefs: scope, moteurs: scope, composants: scope, specialisee: scope },
      })),
      m7: view({
        readiness: { ready: true, blockers: [] },
        deliveryReadiness: { ready: true, blockers: [] },
        closure: { ...view().closure, state: 'ready', invitationBasis: 'documentary_approval' },
      }),
      closure: closureState({ readiness: { ready: true, blockerCode: null, blockerMessage: null } }),
    });
    const handover = section('Remise du certificat');
    expect(within(handover).getByText(/Certificat remis le/)).toBeInTheDocument();
    expect(within(handover).getByText('Le courrier de clôture peut maintenant être traité.')).toBeInTheDocument();
    expect(within(handover).queryByText('Phase de délivrance clôturée')).toBeNull();
    expect(within(handover).queryByText('Dossier terminé')).toBeNull();
    expect(within(handover).queryByRole('button')).toBeNull();
    const courrier = section('Courrier de clôture de la phase de délivrance');
    expect(within(courrier).getByText('Prêt pour le courrier de clôture')).toBeInTheDocument();
    expect(within(courrier).getByRole('button', { name: 'Déposer le courrier de clôture' })).toBeInTheDocument();
    // The cockpit's next action (helpers certificateWorkflowSummary).
    const next = screen.getByRole('region', { name: 'Prochaine action' });
    expect(within(next).getByText('Courrier de clôture à traiter')).toBeInTheDocument();
    expect(next.textContent).not.toMatch(/terminé|clôturée/);
    expect(screen.queryByText('Dossier terminé')).toBeNull();
    expect(screen.queryByText('Phase de délivrance clôturée')).toBeNull();
  });

  it('after the closure courrier signed return (M7 closed): the handover card reads phase closed and dossier completed', () => {
    renderPage({
      bundle: bundle(
        certificate({ status: 'collected', notifiedAt: '2026-11-08T09:00:00.000Z', collectedAt: '2026-11-09T09:00:00.000Z' }),
        'closed'
      ),
      m7: view({ closure: { ...view().closure, state: 'signed_returned', invitationBasis: 'documentary_approval' } }),
      closure: closureState({ phaseStatus: 'closed', closure: circuit('signed_returned'), readiness: null }),
    });
    const handover = section('Remise du certificat');
    expect(within(handover).getByText(/Certificat remis le/)).toBeInTheDocument();
    expect(within(handover).getByText('Phase de délivrance clôturée')).toBeInTheDocument();
    expect(within(handover).getByText('Dossier terminé')).toBeInTheDocument();
    expect(within(handover).queryByText('Le courrier de clôture peut maintenant être traité.')).toBeNull();
    expect(within(handover).queryByRole('button')).toBeNull();
  });

  it('grandfathered pre-H2 invitation, M7 open: historical invitation notice; the letters and the courrier follow the current rules', () => {
    renderPage({
      bundle: bundle(certificate({ status: 'notified', notifiedAt: '2026-10-08T09:00:00.000Z' })),
      m7: view({ closure: { ...view().closure, state: 'not_ready', invitationBasis: 'pre_h2' } }),
    });
    expect(within(section('Invitation au retrait')).getByText('Invitation enregistrée selon le circuit antérieur.')).toBeInTheDocument();
    const letters = section('Approbation documentaire');
    expect(within(letters).queryByText(/aucun courrier d’approbation documentaire n’a été suivi/)).toBeNull();
    expect(within(letters).getByText(LABELS.mpm_acceptance)).toBeInTheDocument();
    const courrier = section('Courrier de clôture de la phase de délivrance');
    expect(within(courrier).getByText('Le courrier de clôture ne peut pas encore être engagé.')).toBeInTheDocument();
    expect(within(courrier).queryByText(/aucun courrier de clôture n’est attendu/)).toBeNull();
    expect(within(section('Remise du certificat')).getByRole('button', { name: 'Enregistrer la remise du certificat' })).toBeInTheDocument();
  });

  it('grandfathered pre-H2, M7 closed: history only, no letter row or closure blocker', () => {
    renderPage({
      bundle: bundle(certificate({ status: 'collected', notifiedAt: '2026-10-08T09:00:00.000Z', collectedAt: '2026-10-09T09:00:00.000Z' }), 'closed'),
      m7: view({ closure: { ...view().closure, state: 'not_ready', invitationBasis: 'pre_h2' } }),
      closure: closureState({ phaseStatus: 'closed', readiness: null }),
    });
    const letters = section('Approbation documentaire');
    expect(within(letters).getByText(/aucun courrier d’approbation documentaire n’a été suivi/)).toBeInTheDocument();
    expect(within(letters).queryByRole('listitem')).toBeNull();
    expect(within(letters).queryByRole('radio')).toBeNull();
    const courrier = section('Courrier de clôture de la phase de délivrance');
    expect(within(courrier).getByText(/aucun courrier de clôture n’est attendu/)).toBeInTheDocument();
    expect(within(courrier).queryByText(/ne peut pas encore être engagé/)).toBeNull();
    expect(within(section('Remise du certificat')).getByText('Dossier terminé')).toBeInTheDocument();
  });

  it('closure anomaly after a legacy invitation: an internal notice, the handover stays available', () => {
    renderPage({
      bundle: bundle(certificate({ status: 'notified', notifiedAt: '2026-11-08T09:00:00.000Z' })),
      m7: view({ closure: { ...view().closure, state: 'anomaly', invitationBasis: 'closure_anomaly' } }),
    });
    expect(
      within(section('Invitation au retrait')).getByText('Anomalie sur le courrier de clôture - invitation déjà enregistrée.')
    ).toBeInTheDocument();
    expect(within(section('Remise du certificat')).getByRole('button', { name: 'Enregistrer la remise du certificat' })).toBeInTheDocument();
  });
});

describe('Review fixes', () => {
  it('a failed deliverables view reads « Documents indisponibles. » instead of vanishing', async () => {
    renderPage({ m7: null });
    expect(await screen.findByText('Documents indisponibles.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Inviter|Valider et retourner|Déposer/ })).toBeNull();
  });

  it('the closure branch follows the server state even while the courrier view is not loaded', () => {
    renderPage({ m7: view({ closure: { ...view().closure, state: 'in_signature' } }), closure: closureState({ closure: null }) });
    const card = section('Courrier de clôture de la phase de délivrance');
    expect(within(card).getByText('En signature DG')).toBeInTheDocument();
    expect(within(card).queryByText(/ne peut pas encore être engagé/)).toBeNull();
  });

  it('after a saved decision the form restarts from the recorded (trimmed) reason', async () => {
    const saved = view({}, {
      quality_manual_acceptance: { applicability: 'not_applicable', applicabilityReason: 'Intégré', canUpload: false },
      quality_manual_approval: { applicability: 'not_applicable', applicabilityReason: 'Intégré', canUpload: false },
    });
    vi.spyOn(api, 'patch').mockResolvedValue({ data: saved });
    renderPage();
    const group = () => screen.getByRole('group', { name: 'Le Manuel Qualité est-il intégré au MPM ?' });
    fireEvent.click(within(group()).getByLabelText('Oui'));
    fireEvent.change(within(group()).getByLabelText(/Motif/), { target: { value: 'Intégré  ' } });
    fireEvent.click(within(group()).getByRole('button', { name: 'Enregistrer la décision' }));
    await waitFor(() => expect(within(group()).getByText('Motif enregistré : Intégré')).toBeInTheDocument());
    expect(within(group()).getByLabelText(/Motif/)).toHaveValue('Intégré');
    expect(within(group()).getByRole('button', { name: 'Enregistrer la décision' })).toBeDisabled();
  });
});

describe('Access boundaries', () => {
  it('Finance sees only its payment view: no documentary approval, courrier, invitation or handover, never fetched', async () => {
    auth.roles = ['s5_agent'];
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Paiement - Délivrance' })).toBeInTheDocument();
    for (const name of ['Approbation documentaire', 'Courrier de clôture de la phase de délivrance', 'Invitation au retrait', 'Remise du certificat']) {
      expect(screen.queryByRole('region', { name })).toBeNull();
    }
    const urls = vi.mocked(api.get).mock.calls.map(([url]) => url);
    expect(urls.some((url) => url.endsWith('/deliverables') || url.startsWith('/phase-closures/'))).toBe(false);
  });

  it('a role the API refuses (Cellule Inspection) gets no M7 document or action, whatever the frontend role list', async () => {
    auth.roles = ['r3_agent'];
    renderPage({ m7: null, closure: null });
    await waitFor(() => expect(vi.mocked(api.get).mock.calls.some(([url]) => url.endsWith('/deliverables'))).toBe(true));
    // Refused view: an unavailable notice, never a letter, a decision or a document.
    const letters = await screen.findByRole('region', { name: 'Approbation documentaire' });
    await waitFor(() => expect(within(letters).getByText('Documents indisponibles.')).toBeInTheDocument());
    expect(within(letters).queryByRole('listitem')).toBeNull();
    expect(within(letters).queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Courrier de clôture de la phase de délivrance' })).toBeNull();
    expect(within(section('Invitation au retrait')).getByText(INVITATION_GATE_NOTICE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Inviter|Enregistrer la remise|Valider et retourner|Déposer/ })).toBeNull();
  });
});

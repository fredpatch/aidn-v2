/** M6-EXT-05 - Admin monitoring of an M6 treated in the dedicated inspection
 *  application. Rendered through the real phase page and cockpit; the 04D
 *  projection (bundle + generic closure state) is the only source of states
 *  and capabilities. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { AxiosError, AxiosHeaders } from 'axios';
import type { PhaseClosureState, PhaseClosureView } from '@aidn/shared';
import { api } from '../../../../lib/axios';
import type { DossierState } from '../../../../lib/api/phases.types';
import type { ExternalTrackingView, SiteInspectionBundle } from '../../../../lib/api/site-inspection.types';
import { queryKeys } from '../../../../lib/react-query/queryKeys';
import { renderWithProviders } from '../../../../test/render';
import SiteInspectionPhasePage from '../SiteInspectionPhasePage';
import { externalChecklist, formatCalendarDay, treatmentDuration } from './externalM6';

const auth = vi.hoisted(() => ({ roles: ['dn_supervisor'] as string[] }));
vi.mock('../../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { roles: auth.roles } }) }));

const PHASE_ID = 6;
const OPENED = '2026-12-01T08:00:00.000Z';
const NO_CAPABILITIES = {
  canUploadPlan: false, canConfirmPlan: false, canRequestRevision: false, canSendInvoice: false,
  canMarkInspectionPerformed: false, canSubmitLegacyVerdict: false,
  canConfirmExternalCompletion: false, canRevokeExternalCompletion: false, canDeposit: false,
  canSendToDg: false, canRecordSignedReturn: false, canCancel: false, canOpenM7: false,
};
type Capabilities = typeof NO_CAPABILITIES;

const tracking = (over: Partial<ExternalTrackingView> = {}): ExternalTrackingView => ({
  confirmedAt: null, closureState: 'not_started', officialClosureTrusted: false, signedCourrier: null,
  confirmationId: null, externalReference: null, externalCompletedOn: null, hasHistoricalDeposit: false,
  closure: null, history: [],
  ...over,
});
const confirmed = (over: Partial<ExternalTrackingView> = {}) => tracking({ confirmedAt: '2026-12-09T10:00:00.000Z', confirmationId: 987, ...over });

function external(t: ExternalTrackingView = tracking(), capabilities: Partial<Capabilities> | null = {}, phase: Partial<NonNullable<SiteInspectionBundle['phase']>> = {}): SiteInspectionBundle {
  return {
    managementMode: 'external',
    externalTracking: t,
    phase: { id: PHASE_ID, status: 'open', openedAt: OPENED, closedAt: null, ...phase },
    payment: null, siteVisit: null, inspection: null,
    ...(capabilities ? { capabilities: { ...NO_CAPABILITIES, ...capabilities } } : {}),
  } as SiteInspectionBundle;
}

const circuit = (status: PhaseClosureView['status'], over: Partial<PhaseClosureView> = {}): PhaseClosureView => ({
  id: 31, phaseId: PHASE_ID, requestId: 42, status, draftDocumentUrl: '/api/files/50',
  signedDocumentUrl: status === 'signed_returned' ? '/api/files/55' : null,
  submittedAt: '2026-12-10T09:00:00.000Z', signatureSentAt: status === 'submitted' ? null : '2026-12-11T09:00:00.000Z',
  signedAt: status === 'signed_returned' ? '2026-12-12T09:00:00.000Z' : null, ...over,
});
const closureState = (over: Partial<PhaseClosureState> = {}): PhaseClosureState => ({
  phaseId: PHASE_ID, phaseStatus: 'open', closure: null, history: [],
  readiness: { ready: false, blockerCode: 'EXTERNAL_COMPLETION_NOT_CONFIRMED', blockerMessage: 'Une confirmation administrative active est requise.' },
  ...over,
});

const open: DossierState = {
  status: 'in_progress', closed: false, closedAt: null, rejectionReason: null,
  identity: { reference: 'DEM-42', organisationName: 'OMA 42', applicantName: 'Jean', statusLabel: 'En cours', requestType: 'issuance' },
};

function renderPage(bundle: SiteInspectionBundle | (() => Promise<never>), { closure = closureState(), dossier = open }: { closure?: PhaseClosureState; dossier?: DossierState } = {}) {
  const get = vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === '/site-inspection/by-request/42') return typeof bundle === 'function' ? bundle() : { data: bundle };
    if (url === `/phase-closures/phases/${PHASE_ID}`) return { data: closure };
    return { data: [] };
  });
  const view = renderWithProviders(
    <Routes>
      <Route path="/demandes/:requestId/demonstration-inspection" element={<SiteInspectionPhasePage />} />
      <Route path="/demandes/:requestId/delivrance" element={<p>Page délivrance</p>} />
      <Route path="/courriers" element={<p>Page courriers</p>} />
    </Routes>,
    {
      route: '/demandes/42/demonstration-inspection',
      // Server reads seeded like the other phase-page tests, so the first
      // render is the projection itself; the GET mocks serve the refetches.
      seed: [
        [queryKeys.phases.dossierState('42'), dossier],
        [queryKeys.phases.summary('42'), []],
        ...(typeof bundle === 'function' ? [] : [[queryKeys.siteInspection.bundle('42'), bundle] as [readonly unknown[], unknown]]),
        ...(typeof bundle !== 'function' && bundle.capabilities ? [[queryKeys.phaseClosure.byPhase(PHASE_ID), closure] as [readonly unknown[], unknown]] : []),
      ],
    }
  );
  return { ...view, get };
}

const card = () => screen.getByRole('region', { name: 'Traitement externe de la phase' });
const rail = () => screen.getByRole('region', { name: 'Prochaine action' });
const details = () => Object.fromEntries(within(card()).getAllByRole('term').map((term) => [term.textContent, term.nextElementSibling?.textContent]));
const conflict = (code: string, message: string) => new AxiosError('Conflict', 'ERR_BAD_REQUEST', undefined, undefined, {
  status: 409, statusText: 'Conflict', headers: {}, config: { headers: new AxiosHeaders() }, data: { code, message },
});

beforeEach(() => { auth.roles = ['dn_supervisor']; });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('M6-EXT-05 external monitoring view', () => {
  it('renders the administrative monitoring view, the French wording and the checklist', async () => {
    renderPage(external());
    expect(await screen.findByRole('heading', { level: 1, name: 'Phase - Démonstration / Inspection' })).toBeInTheDocument();
    expect(within(card()).getByText('Les activités d’inspection sont réalisées sur l’application dédiée. Le suivi administratif et la clôture de la phase restent assurés dans AIDN.')).toBeInTheDocument();
    for (const label of ['Phase ouverte', 'Traitement externe en cours', 'Fin de traitement confirmée', 'Courrier de clôture', 'Retour du courrier signé DG']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
  });

  it('no application address in the contract: an informative, inactive control and no hard-coded link', async () => {
    renderPage(external());
    const button = await within(await screen.findByRole('region', { name: 'Traitement externe de la phase' })).findByRole('button', { name: 'Accéder à l’application Inspection' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('Adresse de l’application non configurée dans AIDN.');
    expect(within(card()).queryByRole('link')).toBeNull();
    expect(document.querySelector('a[href^="http"]')).toBeNull();
  });

  it('hides every operational inspection component and action', async () => {
    renderPage(external(confirmed(), { canConfirmExternalCompletion: false, canDeposit: true }));
    await screen.findByRole('region', { name: 'Traitement externe de la phase' });
    expect(screen.queryByText(/Plan d’audit|plan d'audit/i)).toBeNull();
    expect(screen.queryByText(/Facture|Quittance|Paiement/)).toBeNull();
    expect(screen.queryByText(/Visite|Planifier/)).toBeNull();
    expect(screen.queryByText(/\bFNC\b|\bPAC\b|Résultat de l’inspection|rapport de supervision/i)).toBeNull();
    expect(screen.queryByText(/Avis d’inspection|Enregistrer l’inspection réalisée|Soumettre l'avis|compte rendu/i)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Courrier de clôture M6' })).toBeNull();
  });

  it('shows no misleading missing-operational-record warning', async () => {
    renderPage(external());
    await screen.findByRole('region', { name: 'Traitement externe de la phase' });
    expect(screen.queryByText(/Aucune inspection|Aucun paiement|Non planifiée|Facture attendue|Non rendu|Attendu$|manquant/)).toBeNull();
  });

  it('open phase: status, opening date and the duration up to now from the server dates', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T08:00:00.000Z'));
    renderPage(external());
    await screen.findByRole('region', { name: 'Traitement externe de la phase' });
    expect(screen.getByText('Durée de traitement')).toBeInTheDocument();
    expect(screen.getByText('10 j')).toBeInTheDocument();
    expect(screen.getByText('01/12/2026')).toBeInTheDocument();
    expect(screen.queryByText('Date de clôture officielle')).toBeNull();
  });

  it('closed phase: official closure date and duration from openedAt / closedAt, never the declared completion day', async () => {
    renderPage(
      external(confirmed({ closureState: 'closed', officialClosureTrusted: true, externalCompletedOn: '2026-12-02', closure: circuit('signed_returned') }), {}, { status: 'closed', closedAt: '2026-12-05T20:00:00.000Z' }),
      { closure: closureState({ phaseStatus: 'closed', readiness: null, closure: circuit('signed_returned') }) }
    );
    await screen.findByRole('region', { name: 'Traitement externe de la phase' });
    expect(screen.getByText('Date de clôture officielle')).toBeInTheDocument();
    expect(screen.getByText('05/12/2026')).toBeInTheDocument();
    expect(screen.getByText('4 j 12 h')).toBeInTheDocument();
    expect(details()['Date de fin du traitement externe']).toBe('02/12/2026');
    expect(details()['Clôture officielle']).toBe('Clôture officielle vérifiée');
  });

  it('optional metadata absent: no row, no placeholder', async () => {
    renderPage(external(confirmed()));
    await screen.findByRole('region', { name: 'Traitement externe de la phase' });
    expect(details()).toEqual({
      'Statut de la confirmation': 'Fin de traitement confirmée',
      'Date de confirmation': '09/12/2026',
      'Circuit de clôture': 'Courrier de clôture non déposé',
    });
  });

  it('metadata present: reference, declared day and observation as the server sent them', async () => {
    renderPage(external(confirmed({ externalReference: 'EXT-2026-12', externalCompletedOn: '2026-12-08', confirmationNote: 'Rapport transmis.' })));
    await screen.findByRole('region', { name: 'Traitement externe de la phase' });
    expect(details()).toMatchObject({
      'Référence du dossier externe': 'EXT-2026-12',
      'Date de fin du traitement externe': '08/12/2026',
      Observation: 'Rapport transmis.',
    });
  });

  it('the observation is not shown when the server does not grant it (field absent)', async () => {
    const restricted = confirmed({ externalReference: 'EXT-2026-12' });
    delete restricted.confirmationNote;
    renderPage(external(restricted));
    await screen.findByRole('region', { name: 'Traitement externe de la phase' });
    expect(details()).not.toHaveProperty('Observation');
  });

  it('anomaly: a safe notice, no deposit and no document link', async () => {
    renderPage(external(confirmed({ closureState: 'anomaly' }), { canDeposit: false }), { closure: closureState({ closure: circuit('submitted'), readiness: null }) });
    expect(within(await screen.findByRole('region', { name: 'Courrier de clôture' })).getByText(/Signalez-la à l’administrateur\.$/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Déposer le courrier de clôture' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Voir le courrier/ })).toBeNull();
  });
});

describe('M6-EXT-05 confirmation and revocation', () => {
  it('the confirmation action appears only when the server capability allows it', async () => {
    const view = renderPage(external(tracking(), { canConfirmExternalCompletion: false }));
    await screen.findByRole('region', { name: 'Traitement externe de la phase' });
    expect(screen.queryByRole('button', { name: 'Confirmer la fin du traitement' })).toBeNull();
    view.unmount();
    renderPage(external(tracking(), { canConfirmExternalCompletion: true }));
    expect(await within(await screen.findByRole('region', { name: 'Traitement externe de la phase' })).findByRole('button', { name: 'Confirmer la fin du traitement' })).toBeEnabled();
    expect(within(rail()).getByText('Confirmer la fin du traitement de l’inspection lorsque toutes les activités externes sont terminées.')).toBeInTheDocument();
  });

  it('submits the accepted payload, trimmed; then reads the bundle again', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { phaseId: PHASE_ID, confirmationId: 987 } });
    const { get } = renderPage(external(tracking(), { canConfirmExternalCompletion: true }));
    fireEvent.click(await within(await screen.findByRole('region', { name: 'Traitement externe de la phase' })).findByRole('button', { name: 'Confirmer la fin du traitement' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Référence du dossier externe'), { target: { value: '  EXT-12 ' } });
    fireEvent.change(within(dialog).getByLabelText('Date de fin du traitement externe'), { target: { value: '2026-12-08' } });
    fireEvent.change(within(dialog).getByLabelText('Observation'), { target: { value: ' RAS ' } });
    const reads = get.mock.calls.filter(([url]) => url === '/site-inspection/by-request/42').length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmer la fin du traitement' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/site-inspection/phases/${PHASE_ID}/external-completion/confirm`, {
      externalReference: 'EXT-12', externalCompletedOn: '2026-12-08', confirmationNote: 'RAS',
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(get.mock.calls.filter(([url]) => url === '/site-inspection/by-request/42').length).toBeGreaterThan(reads));
  });

  it('all fields are optional: an empty form sends an empty command', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: {} });
    renderPage(external(tracking(), { canConfirmExternalCompletion: true }));
    fireEvent.click(await within(await screen.findByRole('region', { name: 'Traitement externe de la phase' })).findByRole('button', { name: 'Confirmer la fin du traitement' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirmer la fin du traitement' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/site-inspection/phases/${PHASE_ID}/external-completion/confirm`, {}));
  });

  it('a refused confirmation shows the API French message and keeps the dialog', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(conflict('EXTERNAL_COMPLETION_DATE_INVALID', 'La date déclarée doit être comprise entre l’ouverture de la phase et la confirmation.'));
    renderPage(external(tracking(), { canConfirmExternalCompletion: true }));
    fireEvent.click(await within(await screen.findByRole('region', { name: 'Traitement externe de la phase' })).findByRole('button', { name: 'Confirmer la fin du traitement' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirmer la fin du traitement' }));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('La date déclarée doit être comprise entre l’ouverture de la phase et la confirmation.');
  });

  it('revocation sends the server-provided expectedConfirmationId and the trimmed reason', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { phaseId: PHASE_ID, confirmationId: null } });
    renderPage(external(confirmed({ confirmationId: 4242 }), { canRevokeExternalCompletion: true }));
    fireEvent.click(await within(await screen.findByRole('region', { name: 'Traitement externe de la phase' })).findByRole('button', { name: 'Révoquer la confirmation' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Motif de la révocation'), { target: { value: '  Rapport incomplet  ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmer la révocation' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/site-inspection/phases/${PHASE_ID}/external-completion/revoke`, {
      reason: 'Rapport incomplet', expectedConfirmationId: 4242,
    }));
  });

  it('revocation requires a non-blank reason: nothing is sent', async () => {
    const post = vi.spyOn(api, 'post');
    renderPage(external(confirmed(), { canRevokeExternalCompletion: true }));
    fireEvent.click(await within(await screen.findByRole('region', { name: 'Traitement externe de la phase' })).findByRole('button', { name: 'Révoquer la confirmation' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Motif de la révocation'), { target: { value: '   ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmer la révocation' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Le motif de la révocation est obligatoire.');
    expect(within(dialog).getByLabelText('Motif de la révocation')).toHaveAttribute('aria-invalid', 'true');
    expect(post).not.toHaveBeenCalled();
  });

  it('no revocation control without the capability, even when a confirmation exists', async () => {
    renderPage(external(confirmed(), { canRevokeExternalCompletion: false }));
    await screen.findByRole('region', { name: 'Traitement externe de la phase' });
    expect(screen.queryByRole('button', { name: 'Révoquer la confirmation' })).toBeNull();
  });

  it('keyboard: the dialog takes the focus on its first field and Escape closes it', async () => {
    renderPage(external(tracking(), { canConfirmExternalCompletion: true }));
    fireEvent.click(await within(await screen.findByRole('region', { name: 'Traitement externe de la phase' })).findByRole('button', { name: 'Confirmer la fin du traitement' }));
    const dialog = screen.getByRole('dialog', { name: 'Confirmer la fin du traitement' });
    // Shared Modal convention: focus moves into the dialog (its first control) and stays there.
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
    expect(within(dialog).getByLabelText('Référence du dossier externe')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('M6-EXT-05 official closure (generic infrastructure)', () => {
  it('deposit: offered through the generic closure card only with canDeposit', async () => {
    const view = renderPage(external(confirmed(), { canDeposit: false }), { closure: closureState({ readiness: { ready: true, blockerCode: null, blockerMessage: null } }) });
    expect(await screen.findByRole('region', { name: 'Courrier de clôture' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Déposer le courrier de clôture' })).toBeNull();
    view.unmount();
    renderPage(external(confirmed(), { canDeposit: true }), { closure: closureState({ readiness: { ready: true, blockerCode: null, blockerMessage: null } }) });
    expect(await screen.findByRole('button', { name: 'Déposer le courrier de clôture' })).toBeInTheDocument();
    expect(screen.getByLabelText('Courrier de clôture', { selector: 'input' })).toHaveAttribute('type', 'file');
  });

  it('not ready: the server blocker wording of the generic readiness', async () => {
    renderPage(external(tracking(), { canDeposit: false }));
    expect(await screen.findByText('Une confirmation administrative active est requise.')).toBeInTheDocument();
  });

  it('submitted, DG circuit reader: the step is run from the Courriers inbox', async () => {
    auth.roles = ['reception'];
    renderPage(external(confirmed({ closureState: 'submitted', closure: circuit('submitted') }), { canSendToDg: true }), { closure: closureState({ closure: circuit('submitted'), readiness: null }) });
    expect(await screen.findByText('Courrier déposé')).toBeInTheDocument();
    expect(screen.getByText('La mise en circuit DG du courrier de clôture se fait depuis la corbeille Courriers.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir les courriers' }));
    expect(await screen.findByText('Page courriers')).toBeInTheDocument();
  });

  it('in DG circuit without capability: no circuit or cancellation control', async () => {
    renderPage(external(confirmed({ closureState: 'in_signature_circuit', closure: circuit('in_signature_circuit') })), { closure: closureState({ closure: circuit('in_signature_circuit'), readiness: null }) });
    expect(within(await screen.findByRole('region', { name: 'Courrier de clôture' })).getByText('En circuit DG')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ouvrir les courriers' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Annuler le courrier de clôture' })).toBeNull();
  });

  it('cancellation: capability-gated, mandatory reason, generic command on the server circuit id', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: circuit('cancelled') });
    renderPage(external(confirmed({ closureState: 'submitted', closure: circuit('submitted', { id: 77 }) }), { canCancel: true }), { closure: closureState({ closure: circuit('submitted', { id: 77 }), readiness: null }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler le courrier de clôture' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmer l’annulation' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Le motif de l’annulation est obligatoire.');
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('Motif de l’annulation'), { target: { value: 'Mauvais fichier' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmer l’annulation' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/phase-closures/77/cancel', { reason: 'Mauvais fichier' }));
  });

  it('closed: the official signed courrier stays downloadable; M7 is reached only with canOpenM7', async () => {
    const closed = (canOpenM7: boolean) => external(confirmed({ closureState: 'closed', officialClosureTrusted: true, closure: circuit('signed_returned') }), { canOpenM7 }, { status: 'closed', closedAt: '2026-12-12T09:00:00.000Z' });
    const state = { closure: closureState({ phaseStatus: 'closed', readiness: null, closure: circuit('signed_returned') }) };
    const view = renderPage(closed(false), state);
    expect(await screen.findByRole('button', { name: 'Voir le courrier signé' })).toBeInTheDocument();
    expect(within(rail()).queryByRole('button', { name: 'Accéder à la phase de délivrance' })).toBeNull();
    view.unmount();
    renderPage(closed(true), state);
    fireEvent.click(await within(await screen.findByRole('region', { name: 'Prochaine action' })).findByRole('button', { name: 'Accéder à la phase de délivrance' }));
    expect(await screen.findByText('Page délivrance')).toBeInTheDocument();
  });

  it('shows the server’s proven circuit, never another one of the generic state', async () => {
    renderPage(external(confirmed({ closureState: 'cancelled', closure: null })), { closure: closureState({ closure: circuit('submitted', { draftDocumentUrl: '/api/files/99' }), readiness: { ready: true, blockerCode: null, blockerMessage: null } }) });
    await screen.findByRole('region', { name: 'Courrier de clôture' });
    expect(screen.queryByRole('button', { name: 'Voir le courrier déposé' })).toBeNull();
  });
});

describe('M6-EXT-05 authorization and states', () => {
  it('a reader without capabilities (Finance) monitors only: no control, no closure state request, no payment view', async () => {
    auth.roles = ['s5_agent'];
    const { get } = renderPage(external(confirmed({ closureState: 'submitted' }), null));
    expect(await screen.findByRole('region', { name: 'Traitement externe de la phase' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Courrier de clôture' })).getByText('Courrier de clôture déposé')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirmer|Révoquer|Déposer|Annuler|Ouvrir les courriers|délivrance/ })).toBeNull();
    expect(screen.queryByText(/Paiement - Demonstration|Retour aux paiements/)).toBeNull();
    expect(get.mock.calls.some(([url]) => String(url).startsWith('/phase-closures/'))).toBe(false);
  });

  it('a closed dossier hides the administrative mutations even with capabilities', async () => {
    renderPage(
      external(confirmed(), { canRevokeExternalCompletion: true, canCancel: true }),
      { dossier: { ...open, status: 'rejected', closed: true, closedAt: '2026-12-15T09:00:00.000Z' } }
    );
    await screen.findByRole('region', { name: 'Traitement externe de la phase' });
    expect(screen.queryByRole('button', { name: 'Révoquer la confirmation' })).toBeNull();
  });

  it('internal (or unspecified) mode keeps the existing operational view', async () => {
    renderPage({ phase: { id: PHASE_ID, status: 'open', openedAt: OPENED, closedAt: null }, payment: null, siteVisit: null, inspection: null, managementMode: 'internal' } as SiteInspectionBundle);
    expect(await screen.findByText('Facture attendue')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Traitement externe de la phase' })).toBeNull();
  });

  it('loading then API error keep the page usable', async () => {
    renderPage(() => Promise.reject(conflict('PHASE_NOT_FOUND', 'Phase introuvable.')));
    expect(screen.getByText('Chargement...')).toBeInTheDocument();
    expect(await screen.findByText('Phase introuvable.')).toBeInTheDocument();
  });

  it('empty bundle (phase not started) keeps the existing empty state', async () => {
    renderPage({ phase: null, payment: null, siteVisit: null, inspection: null } as SiteInspectionBundle);
    expect(await screen.findByRole('button', { name: 'Démarrer la Phase - Demonstration/Inspection' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Traitement externe de la phase' })).toBeNull();
  });
});

describe('M6-EXT-05 helpers', () => {
  it('duration: opening to official closure, or now; « - » on inconsistent dates', () => {
    expect(treatmentDuration({ openedAt: OPENED, closedAt: '2026-12-05T20:00:00.000Z' })).toBe('4 j 12 h');
    expect(treatmentDuration({ openedAt: OPENED, closedAt: null }, new Date('2026-12-01T10:30:00.000Z').getTime())).toBe('2 h 30 min');
    expect(treatmentDuration({ openedAt: OPENED, closedAt: '2026-11-30T00:00:00.000Z' })).toBe('-');
  });

  it('calendar day without time-zone shift', () => {
    expect(formatCalendarDay('2026-12-08')).toBe('08/12/2026');
  });

  it('checklist follows the server states', () => {
    const done = (t: ExternalTrackingView) => externalChecklist(t).filter((item) => item.done).map((item) => item.label);
    expect(done(tracking())).toEqual(['Phase ouverte', 'Traitement externe en cours']);
    expect(done(confirmed({ closureState: 'in_signature_circuit' }))).toEqual(['Phase ouverte', 'Traitement externe en cours', 'Fin de traitement confirmée', 'Courrier de clôture']);
    expect(done(confirmed({ closureState: 'closed' }))).toHaveLength(5);
    expect(done(confirmed({ closureState: 'cancelled' }))).not.toContain('Courrier de clôture');
  });
});

describe('M6-EXT-07A inspection application link (inspection_admin_url)', () => {
  // Reserved test domain (RFC 2606): no real address is used anywhere.
  const SAMPLE = 'https://inspection.example.test/agents';

  it('keeps the informative non-clickable state while no address is configured', async () => {
    renderPage(external(tracking({ applicationUrl: null }), { canConfirmExternalCompletion: true }));
    const button = await within(await screen.findByRole('region', { name: 'Traitement externe de la phase' })).findByRole('button', { name: 'Accéder à l’application Inspection' });
    expect(button).toBeDisabled();
    expect(within(card()).queryByRole('link')).toBeNull();
    expect(within(card()).getByText('Adresse de l’application non configurée dans AIDN.')).toBeInTheDocument();
  });

  it('renders the configured address as a safe new-tab link and no disabled button', async () => {
    renderPage(external(tracking({ applicationUrl: SAMPLE }), { canConfirmExternalCompletion: true }));
    const link = await within(await screen.findByRole('region', { name: 'Traitement externe de la phase' })).findByRole('link', { name: /Accéder à l’application Inspection/ });
    expect(link).toHaveAttribute('href', SAMPLE);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAccessibleName('Accéder à l’application Inspection (nouvel onglet)');
    expect(within(card()).queryByRole('button', { name: 'Accéder à l’application Inspection' })).toBeNull();
    expect(within(card()).queryByText('Adresse de l’application non configurée dans AIDN.')).toBeNull();
  });

  it.each([
    ['the reserved placeholder', 'https://inspection-url-not-configured.invalid'],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:text/html,x'],
    ['file:', 'file:///etc/passwd'],
    ['plain http', 'http://inspection.example.test'],
    ['credentials', 'https://user:secret@inspection.example.test'],
    ['a relative path', '/redirect?to=https://inspection.example.test'],
    ['an empty value', ''],
  ])('never turns %s into a link', async (_name, value) => {
    renderPage(external(tracking({ applicationUrl: value }), { canConfirmExternalCompletion: true }));
    await within(await screen.findByRole('region', { name: 'Traitement externe de la phase' })).findByRole('button', { name: 'Accéder à l’application Inspection' });
    expect(within(card()).queryByRole('link')).toBeNull();
    expect(document.querySelector(`a[href]`)?.getAttribute('href') ?? '').not.toContain('inspection');
  });

  it('shows no inspection application link for an internal M6', async () => {
    renderPage({
      managementMode: 'internal',
      phase: { id: PHASE_ID, status: 'open', openedAt: OPENED, closedAt: null },
      payment: null, siteVisit: null, inspection: null,
      externalTracking: tracking({ applicationUrl: SAMPLE }),
    } as SiteInspectionBundle);
    expect(await screen.findByText('Facture attendue')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /application Inspection/ })).toBeNull();
    expect(screen.queryByText('Traitement externe de la phase')).toBeNull();
  });
});

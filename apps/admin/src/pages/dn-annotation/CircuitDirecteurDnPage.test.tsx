/** SESSION1-COCKPIT-1 - Circuit Directeur DN cockpit (Assistante DN home): the
 *  default tab with its CTA, a closed dossier only under « Tous », no CTA for
 *  a role that cannot act, waiting grouping, the annotated-return upload. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { api } from '../../lib/axios';
import { uploadFile } from '../../lib/uploads';
import { queryKeys } from '../../lib/react-query/queryKeys';
import type { DnAnnotationTask } from '../../lib/api/dn-annotation';
import { renderWithProviders } from '../../test/render';
import { dnInactive, dnReturned, dnTask, dnWithDirector } from '../../test/dnFixtures';
import CircuitDirecteurDnPage from './CircuitDirecteurDnPage';

let roles = ['assistant_dn'];
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { roles } }) }));
vi.mock('../../lib/uploads', () => ({ uploadFile: vi.fn() }));

const id = (n: number) => `dn_director_annotation:${n}`;
const ITEMS: DnAnnotationTask[] = [
  dnTask({ id: id(1), requestId: 1, requestReference: 'DEM-DN-01', organisationName: 'OMA 1' }),
  dnWithDirector({
    id: id(2),
    requestId: 2,
    requestReference: 'DEM-DN-02',
    organisationName: 'OMA 2',
  }),
  dnReturned({ id: id(3), requestId: 3, requestReference: 'DEM-DN-03', organisationName: 'OMA 3' }),
  dnInactive({ id: id(4), requestId: 4, requestReference: 'DEM-DN-04', organisationName: 'OMA 4' }),
];
const COUNTS = { to_send: 1, with_director: 1, returned: 1, inactive: 1 };
const proposalTask = (over: Partial<DnAnnotationTask> = {}) => dnTask({
  id: 'pre_evaluation_proposal:59', requestId: 59, requestReference: 'DEM-T059',
  source: 'pre_evaluation_proposal', actionKey: 'send_proposal_to_dg',
  phaseHref: '/demandes/59/phase-preliminaire', availableActions: [], ...over,
});

const renderPage = (route = '/circuit-directeur-dn') =>
  renderWithProviders(<CircuitDirecteurDnPage />, { route });
const formalTask = (over: Partial<DnAnnotationTask> = {}) => dnTask({
  id: 'formal_request_dn_annotation:64', requestId: 64, requestReference: 'DEM-FORMAL-64',
  source: 'formal_request_dn_annotation', sourceLabel: 'Demande formelle - retour DG reçu',
  phaseHref: '/demandes/64/phase-formelle', ...over,
});
const tabBtn = (name: RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  roles = ['assistant_dn'];
  vi.spyOn(api, 'get').mockResolvedValue({ data: { items: ITEMS, counts: COUNTS } });
  vi.spyOn(api, 'post').mockResolvedValue({ data: null });
  vi.mocked(uploadFile).mockResolvedValue({ uploadAssetId: 42 } as Awaited<
    ReturnType<typeof uploadFile>
  >);
});
afterEach(() => vi.restoreAllMocks());

describe('<CircuitDirecteurDnPage> cockpit', () => {
  it.each(['assistant_dn', 'SU'])('%s sends the Formal DG return through the existing DN circuit', async (role) => {
    roles = [role];
    vi.mocked(api.get).mockResolvedValue({ data: { items: [formalTask()], counts: COUNTS } });
    renderPage();
    const article = await screen.findByRole('article', { name: /DEM-FORMAL-64/ });
    expect(within(article).getByText('Demande formelle - retour DG reçu')).toBeInTheDocument();
    expect(within(article).getByRole('link', { name: 'Voir le dossier' }))
      .toHaveAttribute('href', '/demandes/64/phase-formelle');
    fireEvent.click(within(article).getByRole('button', { name: 'Marquer transmis au Directeur DN' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/dn-annotation-tasks/formal_request_dn_annotation%3A64/send-to-director'));
  });

  it.each(['dn_agent', 'dn_supervisor', 'reception'])('%s cannot mutate a Formal circuit', async (role) => {
    roles = [role];
    vi.mocked(api.get).mockResolvedValue({ data: { items: [formalTask()], counts: COUNTS } });
    renderPage();
    await screen.findByRole('article', { name: /DEM-FORMAL-64/ });
    expect(screen.queryByRole('button', { name: /Marquer transmis|Préparer le circuit DN|Téléverser le retour/ })).not.toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('prepares a historical Formal return once without claiming completion and refreshes the task', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: { items: [formalTask({
      circuitDocumentId: null, availableActions: ['prepare'],
    })], counts: COUNTS } }).mockResolvedValue({ data: { items: [formalTask()], counts: COUNTS } });
    let complete!: () => void;
    vi.mocked(api.post).mockImplementation(() => new Promise((resolve) => {
      complete = () => resolve({ data: null });
    }));
    renderPage();
    const button = await screen.findByRole('button', { name: 'Préparer le circuit DN' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/dn-annotation-tasks/formal_request_dn_annotation%3A64/prepare');
    expect(screen.queryByText(/La réunion formelle peut être planifiée/)).not.toBeInTheDocument();
    complete();
    expect(await screen.findByRole('button', { name: 'Marquer transmis au Directeur DN' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Préparer le circuit DN' })).not.toBeInTheDocument();
  });

  it.each([
    { dossierClosed: true, blockReason: 'dossier_closed' as const },
    { actionKey: 'handed_to_dn' as const, state: 'done' as const, availableActions: [] },
  ])('keeps a closed or completed Formal circuit read only: %j', async (over) => {
    vi.mocked(api.get).mockResolvedValue({ data: { items: [formalTask(over)], counts: COUNTS } });
    renderPage();
    await screen.findByRole('article', { name: /DEM-FORMAL-64/ });
    expect(screen.queryByRole('button', { name: /Marquer transmis|Préparer le circuit DN|Téléverser le retour/ })).not.toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('records the Formal DN return once and refreshes meeting readiness and circuit caches', async () => {
    const task = formalTask({ bucket: 'with_director', state: 'waiting', actionKey: 'record_director_annotation',
      availableActions: ['upload_annotated_return'] });
    vi.mocked(api.get).mockResolvedValueOnce({ data: { items: [task], counts: COUNTS } })
      .mockResolvedValue({ data: { items: [], counts: { ...COUNTS, with_director: 0 } } });
    let complete!: () => void;
    vi.mocked(api.post).mockImplementation(() => new Promise((resolve) => {
      complete = () => resolve({ data: null });
    }));
    const { queryClient } = renderPage('/circuit-directeur-dn?tab=with_director');
    const keys = [queryKeys.formal.bundle('64'), queryKeys.requests.cockpit(), queryKeys.phases.summary('64'),
      queryKeys.phaseClosure.byPhase(64), queryKeys.courrierTasks.queue(),
      queryKeys.meetings.cockpit('', '', '', '', '', '')];
    keys.forEach((key) => queryClient.setQueryData(key, {}));
    fireEvent.click(await screen.findByRole('button', { name: 'Téléverser le retour annoté' }));
    expect(screen.getByText('Une fois enregistré, la réunion formelle peut être planifiée.')).toBeInTheDocument();
    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files: [new File(['%PDF'], 'retour-dn.pdf', { type: 'application/pdf' })] },
    });
    const button = screen.getByRole('button', { name: 'Enregistrer le retour' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(uploadFile).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/dn-annotation-tasks/formal_request_dn_annotation%3A64/return-annotated', { uploadAssetId: 42 });
    complete();
    await waitFor(() => expect(screen.queryByRole('option')).not.toBeInTheDocument());
    keys.forEach((key) => expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true));
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it.each(['assistant_dn', 'SU'])(
    'T059: %s discovers the validated proposal from the normal home',
    async (role) => {
      roles = [role];
      const task = proposalTask();
      vi.mocked(api.get).mockResolvedValue({ data: { items: [task], counts: COUNTS } });
      renderPage();
      const article = await screen.findByRole('article', { name: /DEM-T059/ });
      expect(within(article).getByText('À transmettre au second circuit DG')).toBeInTheDocument();
      expect(
        within(article).getByRole('button', { name: 'Transmettre la proposition validée au DG' })
      ).toBeEnabled();
      expect(within(article).getByRole('link', { name: 'Voir le dossier' }))
        .toHaveAttribute('href', '/demandes/59/phase-preliminaire');
      expect(
        within(article).queryByRole('button', { name: /Directeur DN|retour annoté/ })
      ).not.toBeInTheDocument();
      expect(api.post).not.toHaveBeenCalled();
    }
  );

  it('transmits through the existing command, prevents duplicate clicks and refreshes the inbox and dossier caches', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: { items: [proposalTask()], counts: COUNTS } })
      .mockResolvedValue({ data: { items: [], counts: { ...COUNTS, to_send: 0 } } });
    let complete!: () => void;
    vi.mocked(api.post).mockImplementation(() => new Promise((resolve) => {
      complete = () => resolve({ data: null });
    }));
    const { queryClient } = renderPage();
    const keys = [queryKeys.preliminary.workflow('59'), queryKeys.requests.cockpit(),
      queryKeys.courrierTasks.queue(), queryKeys.phases.summary('59'), queryKeys.phaseClosure.byPhase(59)];
    keys.forEach((key) => queryClient.setQueryData(key, {}));
    const button = await screen.findByRole('button', { name: 'Transmettre la proposition validée au DG' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/preliminary-workflow/requests/59/send-proposal-to-dg');
    expect(uploadFile).not.toHaveBeenCalled();
    complete();
    await waitFor(() => expect(screen.queryByRole('option')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Transmettre la proposition validée au DG' })).not.toBeInTheDocument();
    keys.forEach((key) => expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true));
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it.each(['dn_agent', 'dn_supervisor', 'reception'])('%s has no proposal inbox mutation', async (role) => {
    roles = [role];
    vi.mocked(api.get).mockResolvedValue({ data: { items: [proposalTask()], counts: COUNTS } });
    renderPage();
    await screen.findByRole('article', { name: /DEM-T059/ });
    expect(screen.queryByRole('button', { name: 'Transmettre la proposition validée au DG' })).not.toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each([
    { actionKey: 'none' as const, state: 'blocked' as const },
    { actionKey: 'none' as const, state: 'done' as const },
    { actionKey: 'send_proposal_to_dg' as const, state: 'blocked' as const },
    { dossierClosed: true, blockReason: 'dossier_closed' as const },
  ])('offers no proposal action before CI, after transmission or when blocked/closed: %j', async (over) => {
    vi.mocked(api.get).mockResolvedValue({ data: { items: [proposalTask(over)], counts: COUNTS } });
    renderPage();
    await screen.findByRole('article', { name: /DEM-T059/ });
    expect(screen.queryByRole('button', { name: 'Transmettre la proposition validée au DG' })).not.toBeInTheDocument();
  });

  it('shows a French command failure and retains the task for retry', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { items: [proposalTask()], counts: COUNTS } });
    vi.mocked(api.post).mockRejectedValue(new Error('network unavailable'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Transmettre la proposition validée au DG' }));
    expect(await screen.findByText('Transmission au circuit DG impossible.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Transmettre la proposition validée au DG' })).toBeEnabled();
    expect(screen.getByRole('option')).toHaveTextContent('DEM-T059');
  });

  it('lands on « À transmettre » with its CTA for the Assistante DN', async () => {
    renderPage();
    expect(
      await screen.findByRole('heading', { name: 'Circuit Directeur DN' })
    ).toBeInTheDocument();
    await screen.findAllByRole('option');
    expect(tabBtn(/^À transmettre/)).toHaveClass('border-anac-blue');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    const article = screen.getByRole('article', { name: /DEM-DN-01/ });
    fireEvent.click(
      within(article).getByRole('button', { name: 'Marquer transmis au Directeur DN' })
    );
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/dn-annotation-tasks/dn_director_annotation%3A1/send-to-director'
      )
    );
  });

  it('the closed pending item appears only under « Tous », with the closed badge and no CTA', async () => {
    renderPage();
    await screen.findAllByRole('option');
    expect(screen.queryByText('DEM-DN-04')).not.toBeInTheDocument();
    expect(tabBtn(/^À transmettre/)).toHaveTextContent('1');
    fireEvent.click(tabBtn(/^Tous/));
    expect(await screen.findAllByRole('option')).toHaveLength(4);
    fireEvent.click(
      screen.getAllByRole('option').find((o) => o.textContent?.includes('DEM-DN-04'))!
    );
    const closed = await screen.findByRole('article', { name: /DEM-DN-04/ });
    expect(within(closed).getAllByText('Dossier rejeté').length).toBeGreaterThan(0);
    expect(within(closed).getByText('Dossier clos - consultation uniquement')).toBeInTheDocument();
    expect(
      within(closed).queryByRole('button', { name: /Marquer transmis|Téléverser/ })
    ).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(
      /pending_review|in_signature_circuit|dn_director_annotation/
    );
  });

  it('Réception gets no CTA but keeps the document', async () => {
    roles = ['reception'];
    renderPage();
    const article = await screen.findByRole('article', { name: /DEM-DN-01/ });
    expect(
      within(article).queryByRole('button', { name: 'Marquer transmis au Directeur DN' })
    ).not.toBeInTheDocument();
    expect(within(article).getByRole('button', { name: /Voir le document/ })).toBeInTheDocument();
    expect(
      within(article).queryByRole('link', { name: /Voir le dossier/ })
    ).not.toBeInTheDocument();
  });

  it('« Chez le Directeur DN » groups a normal item under « En attente », never « À traiter »', async () => {
    renderPage('/circuit-directeur-dn?tab=with_director');
    await screen.findAllByRole('option');
    expect(screen.getByText('En attente')).toBeInTheDocument();
    expect(screen.queryByText('À traiter')).not.toBeInTheDocument();
  });

  it('the return modal sends the uploaded asset to return-annotated', async () => {
    renderPage('/circuit-directeur-dn?tab=with_director');
    fireEvent.click(await screen.findByRole('button', { name: 'Téléverser le retour annoté' }));
    expect(
      screen.getByText('Une fois enregistré, la DN peut ouvrir la phase préliminaire du dossier.')
    ).toBeInTheDocument();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['%PDF'], 'retour.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le retour' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/dn-annotation-tasks/dn_director_annotation%3A2/return-annotated',
        { uploadAssetId: 42 }
      )
    );
  });
});

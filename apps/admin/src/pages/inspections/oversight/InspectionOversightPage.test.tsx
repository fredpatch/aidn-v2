/** INSPECTION-V2G-G2 - FB-25 « Pilotage des inspections »: renders the G1
 *  projection only (server stages, counts, PAC aggregate), read-only pane,
 *  oversight vs legacy queue on /mes-inspections. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import type { InspectionOversightCounts, InspectionOversightItem } from '@aidn/shared';
import { api } from '../../../lib/axios';
import { renderWithProviders } from '../../../test/render';
import InspectionsHome from '../InspectionsHome';
import { oversightRetry } from './InspectionOversightPage';

const state = vi.hoisted(() => ({ roles: ['r3_agent'] as string[] }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { roles: state.roles } }) }));

export function oversightItem(over: Partial<InspectionOversightItem> = {}): InspectionOversightItem {
  const requestId = over.requestId ?? 1;
  return {
    id: `m6:${requestId}`, requestId, requestReference: `DEM-G2-0${requestId}`, organisationName: `Org ${requestId}`,
    applicantName: `Postulant ${requestId}`, requestType: 'issuance', managed: true, dossierClosed: false,
    stage: 'scheduled', stepSince: '2026-11-20T09:00:00.000Z',
    phase: { status: 'open', openedAt: '2026-11-01T09:00:00.000Z', closedAt: null },
    auditPlan: { state: 'confirmed', sentAt: '2026-11-02T09:00:00.000Z', confirmedAt: '2026-11-03T09:00:00.000Z' },
    payment: { milestone: 'validated' }, visit: { scheduledAt: '2026-11-25T09:00:00.000Z', status: 'scheduled' },
    performedAt: null, resultCompletedAt: null, fncCount: 0, pac: null, closure: { state: 'not_ready', circuitStatus: null, depositedAt: null, signedAt: null },
    m7: { opened: false, openedAt: null }, legacyOpinionRecordedAt: null, teamMemberNames: ['Agent A', 'Agent B'],
    ...over,
  };
}
const COUNTS: InspectionOversightCounts = { inProgress: 0, pacInProgress: 0, readyForClosure: 0, closureCircuit: 0, closed: 0, anomalies: 0, legacy: 0, all: 0 };
function serve(items: InspectionOversightItem[], counts: Partial<InspectionOversightCounts>) {
  return vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === '/site-inspection/oversight') return { data: { items, counts: { ...COUNTS, ...counts } } };
    if (url === '/site-inspection/my-queue') return { data: { items: [], counts: { to_hold: 0, verdict_due: 0, result_incomplete: 0, awaiting_payment: 0, closed: 0, inactive: 0 } } };
    throw new Error(`unexpected GET ${url}`);
  });
}
const TAB_LABELS = ['En cours', 'PAC en cours', 'Prêt pour clôture', 'Circuit de clôture', 'Clôturés', 'Anomalies', 'Tous'];
const tabs = () => screen.getAllByRole('button').map(button => button.textContent ?? '').filter(text => TAB_LABELS.some(label => text.startsWith(label) && /^\d+$/.test(text.slice(label.length))));
const list = () => within(screen.getByRole('listbox'));

afterEach(() => { vi.restoreAllMocks(); state.roles = ['r3_agent']; });

describe('<InspectionsHome> oversight mode', () => {
  it('a CI reader gets « Pilotage des inspections » from the oversight endpoint only, with server counts', async () => {
    const pac = oversightItem({ requestId: 2, stage: 'pac_in_progress', fncCount: 3, pac: { accepted: 1, awaitingReview: 1, revisionRequested: 1, awaitingSubmission: 0, allRequiredAccepted: false } });
    const get = serve([oversightItem(), pac], { inProgress: 7, pacInProgress: 4, closed: 2, all: 13 });
    renderWithProviders(<InspectionsHome />, { route: '/mes-inspections' });
    expect(await screen.findByRole('heading', { name: 'Pilotage des inspections' })).toBeInTheDocument();
    expect(screen.getByText('Suivi en lecture seule des dossiers en phase d’inspection')).toBeInTheDocument();
    // ANO-04 - oversight wording, never mission ownership; same legacy target.
    expect(screen.getByRole('link', { name: 'Historique des inspections suivies' })).toHaveAttribute('href', '/mes-inspections?vue=missions');
    expect(screen.queryByText(/Mes missions|Mes inspections/)).not.toBeInTheDocument();
    // Read-only: no upload, no submit or record action on the CI page.
    expect(document.querySelector('input[type=file]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Enregistrer|Soumettre|Créer|Valider|Téléverser|Déposer/ })).not.toBeInTheDocument();
    // Server counts are shown as is, never recounted from the loaded subset.
    await waitFor(() => expect(tabs()).toEqual(['En cours7', 'PAC en cours4', 'Prêt pour clôture0', 'Circuit de clôture0', 'Clôturés2', 'Tous13']));
    expect(screen.getByText('inspections en cours').parentElement).toHaveTextContent('7 inspections en cours');
    expect(get.mock.calls.map(call => call[0])).toEqual(['/site-inspection/oversight']);
    expect(list().getByText('Inspection planifiée')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^PAC en cours/ }));
    await waitFor(() => expect(list().getAllByText(/PAC acceptés : 1 \/ 3/).length).toBeGreaterThan(0));
  });

  it('shows « Anomalies » only when the server counts some, with the safe wording', async () => {
    serve([oversightItem({ stage: 'anomaly', closure: { state: 'anomaly', circuitStatus: null, depositedAt: null, signedAt: null } })], { anomalies: 1, all: 1 });
    renderWithProviders(<InspectionsHome />, { route: '/mes-inspections?tab=anomalies' });
    await waitFor(() => expect(tabs()).toContain('Anomalies1'));
    expect(list().getByText('Anomalie de clôture - à signaler à la DN')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/trusted_closure|m6_closed_without|blocker/);
  });

  it('a hidden « Anomalies » tab in the URL falls back to « En cours »', async () => {
    serve([oversightItem({ requestId: 8 })], { inProgress: 1, all: 1 });
    renderWithProviders(<InspectionsHome />, { route: '/mes-inspections?tab=anomalies' });
    await screen.findByRole('listbox');
    expect(tabs()).not.toContain('Anomalies0');
    expect(list().getByText('Org 8')).toBeInTheDocument();
  });

  it('Enter on a row focuses « Ouvrir le dossier »', async () => {
    serve([oversightItem({ requestId: 9 })], { inProgress: 1, all: 1 });
    renderWithProviders(<InspectionsHome />, { route: '/mes-inspections?id=m6:9' });
    const option = await screen.findByRole('option');
    fireEvent.keyDown(option, { key: 'Enter' });
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Ouvrir le dossier'));
  });

  it('M7 and legacy badges; legacy rows show only existing data', async () => {
    serve([
      oversightItem({ requestId: 3, stage: 'closed', m7: { opened: true, openedAt: '2026-12-01T09:00:00.000Z' }, closure: { state: 'closed', circuitStatus: 'signed_returned', depositedAt: '2026-11-28T09:00:00.000Z', signedAt: '2026-11-30T09:00:00.000Z' } }),
      oversightItem({ requestId: 4, stage: 'legacy', managed: false, auditPlan: null, pac: null, closure: null, teamMemberNames: [], legacyOpinionRecordedAt: '2026-10-01T09:00:00.000Z' }),
    ], { closed: 1, legacy: 1, all: 2 });
    renderWithProviders(<InspectionsHome />, { route: '/mes-inspections?tab=all' });
    await screen.findByRole('listbox');
    expect(list().getByText('M7 ouverte')).toBeInTheDocument();
    expect(list().getByText('Historique')).toBeInTheDocument();
    expect(list().getByText('Inspection historique')).toBeInTheDocument();
    fireEvent.click(list().getByText('Org 4'));
    const pane = await screen.findByRole('article', { name: /Suivi du dossier DEM-G2-04/ });
    expect(within(pane).getByText(/Enregistré le/)).toBeInTheDocument();
    expect(within(pane).queryByText('Plan d’audit')).not.toBeInTheDocument();
    expect(within(pane).queryByText('PAC')).not.toBeInTheDocument();
    expect(within(pane).queryByText('Clôture M6')).not.toBeInTheDocument();
  });

  it('reading pane: identity, progress and team names; « Ouvrir le dossier » is the only action', async () => {
    serve([oversightItem({ requestId: 5, stage: 'closure_in_signature', fncCount: 2,
      pac: { accepted: 2, awaitingReview: 0, revisionRequested: 0, awaitingSubmission: 0, allRequiredAccepted: true },
      closure: { state: 'awaiting_dg_signature', circuitStatus: 'in_signature_circuit', depositedAt: '2026-11-28T09:00:00.000Z', signedAt: null } })], { closureCircuit: 1, all: 1 });
    renderWithProviders(<InspectionsHome />, { route: '/mes-inspections?tab=closureCircuit&id=m6:5' });
    const pane = await screen.findByRole('article', { name: /Suivi du dossier DEM-G2-05/ });
    expect(within(pane).getByText('Circuit de clôture')).toBeInTheDocument();
    expect(within(pane).getByText('En signature DG')).toBeInTheDocument();
    expect(within(pane).getByText(/PAC acceptés : 2 \/ 2/)).toBeInTheDocument();
    expect(within(pane).getByText('Agent A')).toBeInTheDocument();
    // WORKSHOP-R1B - the dossier type reads by its canonical label.
    expect(within(pane).getByText(/Postulant 5 · Certification d’un OMA/)).toBeInTheDocument();
    expect(within(pane).queryByText(/Délivrance/)).toBeNull();
    expect(within(pane).queryAllByRole('button')).toHaveLength(0);
    expect(within(pane).getAllByRole('link').map(link => [link.textContent, link.getAttribute('href')])).toEqual([['Ouvrir le dossier', '/demandes/5/demonstration-inspection']]);
    expect(document.querySelector('input[type=file]')).toBeNull();
  });

  it('search filters the loaded rows by reference, organisation and applicant', async () => {
    serve([oversightItem({ requestId: 6 }), oversightItem({ requestId: 7, applicantName: 'Zèbre Aviation' })], { inProgress: 2, all: 2 });
    renderWithProviders(<InspectionsHome />, { route: '/mes-inspections' });
    await screen.findByRole('listbox');
    expect(list().getByText('Org 6')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Rechercher un dossier d’inspection'), { target: { value: 'zebre' } });
    await waitFor(() => expect(list().queryByText('Org 6')).not.toBeInTheDocument());
    expect(list().getByText('Org 7')).toBeInTheDocument();
  });

  it('empty state and a refused read (role removed) are explicit, without retry', async () => {
    serve([], {});
    const view = renderWithProviders(<InspectionsHome />, { route: '/mes-inspections' });
    expect(await screen.findByText('Aucun dossier d’inspection à afficher.')).toBeInTheDocument();
    view.unmount();
    vi.restoreAllMocks();
    const refused = new AxiosError('Forbidden', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 403, statusText: 'Forbidden', headers: {}, config: { headers: new AxiosHeaders() }, data: { code: 'INSPECTION_OVERSIGHT_FORBIDDEN' },
    });
    vi.spyOn(api, 'get').mockRejectedValue(refused);
    renderWithProviders(<InspectionsHome />, { route: '/mes-inspections' });
    expect((await screen.findAllByText(/n’est plus accessible avec votre compte/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Impossible de charger les dossiers d’inspection.')).not.toBeInTheDocument();
    // The predicate itself (the test client disables retries globally).
    expect(oversightRetry(0, refused)).toBe(false);
    expect(oversightRetry(0, new AxiosError('Network Error', 'ERR_NETWORK'))).toBe(true);
    expect(oversightRetry(1, new AxiosError('Network Error', 'ERR_NETWORK'))).toBe(false);
  });

  it('non-oversight roles and ?vue=missions keep the legacy mission queue', async () => {
    const get = serve([], {});
    state.roles = ['reception'];
    const reception = renderWithProviders(<InspectionsHome />, { route: '/mes-inspections' });
    expect(await screen.findByRole('heading', { name: 'Mes inspections' })).toBeInTheDocument();
    reception.unmount();
    state.roles = ['r3_agent'];
    renderWithProviders(<InspectionsHome />, { route: '/mes-inspections?vue=missions' });
    // ANO-04 - same legacy queue, named for what the Cellule does: follow inspections.
    expect(await screen.findByRole('heading', { name: 'Historique des inspections suivies' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Mes inspections' })).not.toBeInTheDocument();
    expect(get.mock.calls.map(call => call[0])).not.toContain('/site-inspection/oversight');
  });
});

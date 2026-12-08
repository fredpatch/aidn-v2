/** INSPECTION-V2H-H2C - the M7 closure courrier in the existing Courriers
 *  inbox: named by its phase, sent to the DG circuit by Réception, recorded
 *  signed by the Assistant DG (PDF only), and never read as a phase closure. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { OPERATIONAL_OWNERS } from '@aidn/shared';
import { api } from '../../lib/axios';
import type { CourrierTask } from '../../lib/api/courrier-tasks';
import { renderWithProviders } from '../../test/render';
import { courrier } from '../../test/courrierFixtures';
import CourrierTasksPage from './CourrierTasksPage';
import { courrierCallout, courrierRowLabel, courrierSourceLabel } from './courrierCopy';

let roles = ['reception'];
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { roles } }) }));

const thresholds = { dgAlertWorkingDays: 3, depositDays: 1 };
const m7 = (over: Partial<CourrierTask> = {}): CourrierTask =>
  courrier({
    id: 'phase_closure:11', source: 'phase_closure', phaseCode: 'M7', requestId: 42, requestReference: 'DEM-H2C-42',
    organisationName: 'OMA 42', circuitDocumentId: 11, fileUrl: '/api/files/60', stepSince: '2026-12-01T09:00:00.000Z',
    depositedAt: '2026-12-01T09:00:00.000Z', availableActions: ['print', 'confirm_signature_circuit'], ...over,
  });
const inSignature = (over: Partial<CourrierTask> = {}) => m7({
  bucket: 'with_dg', actionKey: 'record_dg_annotation', circuitStep: 'with_dg', circuitStatus: 'in_signature_circuit',
  signatureSentAt: '2026-12-02T09:00:00.000Z', availableActions: ['upload_signed_return'], owner: OPERATIONAL_OWNERS.assistantDg,
  state: 'waiting', signatureWorkingDays: 1, ...over,
});
const returned = (over: Partial<CourrierTask> = {}) => m7({
  bucket: 'returned', actionKey: 'handed_to_dn', circuitStep: 'returned', circuitStatus: 'signed_returned', state: 'done',
  owner: null, signatureSentAt: '2026-12-02T09:00:00.000Z', signedAt: '2026-12-03T09:00:00.000Z', fileUrl: '/api/files/61',
  availableActions: [], ...over,
});
const seed = (items: CourrierTask[]) => ({
  data: {
    items,
    counts: {
      to_print: items.filter((item) => item.bucket === 'to_print').length,
      with_dg: items.filter((item) => item.bucket === 'with_dg').length,
      returned: items.filter((item) => item.bucket === 'returned').length,
      inactive: 0,
    },
    thresholds,
  },
});

beforeEach(() => {
  roles = ['reception'];
  vi.spyOn(api, 'post').mockResolvedValue({ data: null });
});
afterEach(() => vi.restoreAllMocks());

describe('M7 closure courrier copy', () => {
  it('is named by the delivery phase and never says the phase closes', () => {
    expect(courrierSourceLabel(m7())).toBe('Courrier de clôture - Phase de délivrance');
    expect(courrierCallout(m7(), thresholds).title).toBe('Envoyer au circuit DG');
    const waiting = courrierCallout(inSignature(), thresholds);
    expect(waiting.description).toMatch(/La phase de délivrance reste ouverte jusqu’à la remise physique du certificat\./);
    expect(waiting.description).not.toMatch(/sera clôturée/);
    const done = courrierCallout(returned(), thresholds);
    expect(done.title).toBe('Courrier de clôture signé enregistré');
    expect(done.description).not.toMatch(/phase est clôturée/);
    expect(courrierRowLabel(returned())).toBe('Courrier signé reçu');
  });

  it('M3/M4 closure copy is unchanged', () => {
    const m4 = returned({ phaseCode: 'M4' });
    expect(courrierRowLabel(m4)).toBe('Phase clôturée');
    expect(courrierCallout(m4, thresholds).description).toBe('Le retour signé est enregistré : la phase est clôturée.');
    expect(courrierCallout(inSignature({ phaseCode: 'M3' }), thresholds).description).toMatch(/la phase sera clôturée/);
  });
});

describe('<CourrierTasksPage> M7 closure courrier', () => {
  it('submitted: Réception opens it, then « Envoyer au circuit DG » confirms', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(seed([m7()]));
    renderWithProviders(<CourrierTasksPage />, { route: '/courriers' });
    const article = await screen.findByRole('article', { name: /DEM-H2C-42/ });
    expect(within(article).getAllByText(/Courrier de clôture - Phase de délivrance/).length).toBeGreaterThan(0);
    expect(within(article).getByText('Envoyer au circuit DG')).toBeInTheDocument();
    fireEvent.click(within(article).getByRole('button', { name: /Ouvrir \/ imprimer/ }));
    const confirm = await screen.findByRole('button', { name: 'Envoyer au circuit DG' });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(expect.stringContaining(`/courrier-tasks/${encodeURIComponent('phase_closure:11')}/confirm-printed`))
    );
  });

  it('in signature: the Assistant DG records the signed return (PDF only)', async () => {
    roles = ['assistant_dg'];
    vi.spyOn(api, 'get').mockResolvedValue(seed([inSignature()]));
    renderWithProviders(<CourrierTasksPage />, { route: '/courriers' });
    const article = await screen.findByRole('article', { name: /DEM-H2C-42/ });
    expect(within(article).getByText('Retour signé du DG attendu')).toBeInTheDocument();
    fireEvent.click(within(article).getByRole('button', { name: /Enregistrer le retour signé/ }));
    expect(await screen.findByLabelText('Courrier de clôture signé par le DG')).toHaveAttribute('accept', '.pdf');
  });

  it('a DN agent cannot act on it, and « Voir le dossier » leads to the delivery page', async () => {
    roles = ['dn_agent'];
    vi.spyOn(api, 'get').mockResolvedValue(seed([inSignature()]));
    renderWithProviders(<CourrierTasksPage />, { route: '/courriers?tab=with_dg' });
    const article = await screen.findByRole('article', { name: /DEM-H2C-42/ });
    expect(within(article).queryByRole('button', { name: /Enregistrer le retour signé/ })).toBeNull();
    expect(within(article).getByRole('link', { name: /Voir le dossier/ })).toHaveAttribute('href', '/demandes/42/delivrance');
  });

  it('returned: « Courrier signé reçu », with no phase-closed wording', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(seed([returned()]));
    renderWithProviders(<CourrierTasksPage />, { route: '/courriers?tab=returned' });
    const article = await screen.findByRole('article', { name: /DEM-H2C-42/ });
    expect(within(article).getByText('Courrier de clôture signé enregistré')).toBeInTheDocument();
    expect(within(article).getByText(/Retour signé reçu/)).toBeInTheDocument();
    expect(screen.getAllByText('Courrier signé reçu').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/Phase clôturée|phase est clôturée/);
  });
});

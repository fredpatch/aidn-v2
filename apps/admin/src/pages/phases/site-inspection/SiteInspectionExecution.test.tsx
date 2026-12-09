import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { api } from '../../../lib/axios';
import { renderWithProviders } from '../../../test/render';
import SiteInspectionPhasePage from './SiteInspectionPhasePage';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({ roles: ['dn_agent'], bundle: {} as Record<string, unknown> }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { roles: state.roles } }) }));
vi.mock('../components/DossierReadOnly', () => ({ useDossierState: () => null, useDossierReadOnly: () => false, ClosedDossierBanner: () => null, ClosedDossierNote: () => null, DossierStateValue: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('../components/WorkflowCockpit', () => ({ default: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('./hooks/useSiteInspectionBundle', () => ({ useSiteInspectionBundle: () => ({ bundle: state.bundle, loading: false, error: null }) }));
vi.mock('./components/PaymentCard', () => ({ default: () => null }));
vi.mock('./components/AuditPlanCard', () => ({ default: () => null }));
const base = () => ({ phase: { id: 8, status: 'open', openedAt: '', closedAt: null }, payment: null, siteVisit: { id: 11, r3AgentId: 7, status: 'scheduled', scheduledAt: '2026-11-20T09:00:00Z', location: 'Hangar' }, inspection: null, managedInspection: true, executionStage: 'audit_ready', currentAuditPlan: { planId: 29, documentVersionId: 42 }, capabilities: { canMarkInspectionPerformed: true } });
afterEach(() => vi.restoreAllMocks());
function show(extra = {}) { state.bundle = { ...base(), ...extra }; vi.spyOn(api, 'get').mockResolvedValue({ data: [] }); return renderWithProviders(<SiteInspectionPhasePage />); }
describe('managed inspection execution', () => {
  it('keeps an already held historical inspection readable without inventing a recording date', () => {
    show({ siteVisit: { ...base().siteVisit, status: 'held' }, capabilities: { canMarkInspectionPerformed: false } });
    expect(screen.getByText('Inspection réalisée (historique)')).toBeInTheDocument();
    expect(screen.queryByText(/Enregistrée dans AIDN le/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enregistrer l’inspection réalisée' })).not.toBeInTheDocument();
  });
  it('allows a capable DN team member and pins the plan when the dialog opens', async () => {
    state.roles = ['dn_agent'];
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({ data: { performedAt: '2026-11-20T08:30:00Z', recordedAt: '2026-11-26T09:00:00Z', performedBy: 9, resultPackageId: 88, executionStage: 'result_incomplete', managedInspection: true, siteVisit: { ...base().siteVisit, status: 'held' } } });
    const view = show();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer l’inspection réalisée' }));
    expect(patch).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Date de réalisation'), { target: { value: '2026-11-20T09:30' } });
    state.bundle = { ...base(), currentAuditPlan: { planId: 30, documentVersionId: 43 } };
    view.rerender(<QueryClientProvider client={view.queryClient}><MemoryRouter><SiteInspectionPhasePage /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/site-inspection/site-visits/11/held', { expectedPlanId: 29, expectedDocumentVersionId: 42, performedAt: new Date('2026-11-20T09:30').toISOString() }));
    expect(await screen.findByText(/Inspection réalisée le/)).toHaveTextContent('20/11/2026');
    expect(screen.getByText(/Enregistrée dans AIDN le/)).toHaveTextContent('26/11/2026');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(/Soumettre l'avis|clôture automatique/)).not.toBeInTheDocument();
  });
  it('uses server time when date is omitted', async () => {
    state.roles = ['dn_agent'];
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({ data: {} });
    show(); fireEvent.click(screen.getByRole('button', { name: 'Enregistrer l’inspection réalisée' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/site-inspection/site-visits/11/held', { expectedPlanId: 29, expectedDocumentVersionId: 42 }));
  });
  it.each([['SU'], ['r3_agent'], ['ci_agent']])('does not grant execution from role %s', role => {
    state.roles = [role];
    show({ capabilities: { canMarkInspectionPerformed: false } });
    expect(screen.queryByRole('button', { name: /inspection réalisée|Marquer comme tenue/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Soumettre l'avis/)).not.toBeInTheDocument();
  });
});

/** ANO-07 - legacy (pre-V2) visits: the actions follow the server capability,
 *  never the r3_agent role alone; historical records stay readable. */
describe('legacy inspection actions (ANO-07)', () => {
  const legacy = (extra = {}) => ({ phase: { id: 8, status: 'open', openedAt: '', closedAt: null }, payment: { id: 1, status: 'validated' }, siteVisit: { ...base().siteVisit }, inspection: null, ...extra });
  const legacyShow = (extra = {}) => { state.bundle = legacy(extra); vi.spyOn(api, 'get').mockResolvedValue({ data: [] }); return renderWithProviders(<SiteInspectionPhasePage />); };
  const NONE = { canUploadPlan: false, canConfirmPlan: false, canRequestRevision: false, canSendInvoice: false, canMarkInspectionPerformed: false, canSubmitLegacyVerdict: false };

  it('an r3_agent without the server capability sees the visit but cannot record it held', () => {
    state.roles = ['r3_agent'];
    legacyShow({ capabilities: NONE });
    expect(screen.getByText(/Hangar/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Marquer comme tenue/ })).not.toBeInTheDocument();
  });

  it('an r3_agent without the server capability sees no opinion form on a held visit', () => {
    state.roles = ['r3_agent'];
    legacyShow({ siteVisit: { ...base().siteVisit, status: 'held' }, capabilities: NONE });
    expect(screen.getByText('L’avis d’inspection n’a pas encore été enregistré.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Soumettre l'avis/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Verdict')).not.toBeInTheDocument();
  });

  it('the operational actor granted by the server keeps both actions', () => {
    state.roles = ['r3_agent'];
    const view = legacyShow({ capabilities: { ...NONE, canMarkInspectionPerformed: true } });
    expect(screen.getByRole('button', { name: /Marquer comme tenue/ })).toBeInTheDocument();
    view.unmount();
    legacyShow({ siteVisit: { ...base().siteVisit, status: 'held' }, capabilities: { ...NONE, canSubmitLegacyVerdict: true } });
    expect(screen.getByRole('button', { name: /Soumettre l'avis/ })).toBeInTheDocument();
  });

  it('a historical legacy opinion stays visible', () => {
    state.roles = ['r3_agent'];
    legacyShow({ siteVisit: { ...base().siteVisit, status: 'held' }, inspection: { id: 3, verdict: 'compliant', note: 'Avis historique', submittedAt: '2026-01-10T09:00:00Z', r3AgentId: 7 }, phase: { id: 8, status: 'closed', openedAt: '', closedAt: '2026-01-10T09:00:00Z' }, capabilities: NONE });
    expect(screen.getByText('Avis historique')).toBeInTheDocument();
    expect(screen.getByText('Phase clôturée automatiquement à la soumission de cet avis.')).toBeInTheDocument();
  });
});

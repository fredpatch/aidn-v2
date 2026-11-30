import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/render';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import type { ApplicantAuditPlan, SiteInspectionBundle } from '../../../lib/api/requests.types';
import { api } from '../../../lib/axios';
import { notify } from '../../../lib/notify';
import { SiteInspectionSection, buildSiteInspectionPresentation } from './SiteInspectionSection';

vi.mock('../../../lib/axios', () => ({ api: { post: vi.fn(), get: vi.fn() }, apiErrorMessage: () => 'Impossible de répondre au plan d’audit.' }));
vi.mock('../../../lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));
const plan: ApplicantAuditPlan = { planId: 801, documentVersionId: 9002, versionNumber: 1, documentAddress: '/api/files/995', plannedStartAt: '2026-12-01T09:00:00Z', plannedEndAt: null, location: 'Hangar A', scope: 'Maintenance', uploadedAt: '2026-11-25T12:00:00Z', applicantStatus: 'pending_response' as const, applicantComment: null as string | null, respondedAt: null as string | null };
const initial: SiteInspectionBundle = { phase: { id: 6, status: 'open' }, payment: null, siteVisit: null, currentAuditPlan: plan, planningStage: 'awaiting_applicant_response', capabilities: { canConfirmPlan: true, canRequestRevision: true }, closureMeetingCrToSign: null, resultDossier: null };
function show(bundle = initial) {
  return renderWithProviders(<SiteInspectionSection requestId={41} />, { seed: [[queryKeys.requests.phase(41, 'M6'), bundle]] });
}
beforeEach(() => { vi.clearAllMocks(); });
describe('applicant current audit plan', () => {
  it('shows only current safe metadata and file controls before payment', () => {
    show({ ...initial, auditPlanHistory: [{ scope: 'SECRET OLD PLAN' }], currentAuditPlan: { ...plan, uploadedBy: 77881, assignedInspectorId: 88772 } } as typeof initial);
    expect(screen.getByText('Version 1')).toBeInTheDocument();
    expect(screen.getByText('Hangar A')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Consulter' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger' })).toBeInTheDocument();
    expect(screen.queryByText(/SECRET OLD PLAN|77881|88772|9002|801/)).not.toBeInTheDocument();
    expect(buildSiteInspectionPresentation(initial).title).toBe('Plan d’audit à examiner');
  });
  it('requires explicit confirmation and sends exact server identifiers; invalidates actions', async () => {
    const user = userEvent.setup(); const { queryClient } = show();
    vi.mocked(api.post).mockResolvedValue({ data: { ...plan, applicantStatus: 'confirmed', respondedAt: '2026-11-25T13:42:00Z' } });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(screen.getByRole('button', { name: 'Confirmer le plan' }));
    expect(api.post).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('dialog', { name: 'Confirmer le plan d’audit ?' })).getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/site-inspection/audit-plans/801/confirm', { expectedDocumentVersionId: 9002 }));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.requests.all() }));
  });
  it('rejects whitespace revision and sends a trimmed exact reason with a 2000 character limit', async () => {
    const user = userEvent.setup(); show(); vi.mocked(api.post).mockResolvedValue({ data: { ...plan, applicantStatus: 'revision_requested', applicantComment: 'Date incompatible' } });
    await user.click(screen.getByRole('button', { name: 'Demander une révision' }));
    const reason = screen.getByRole('textbox', { name: 'Motif de la demande de révision *' });
    expect(reason).toBeRequired(); expect(reason).toHaveAttribute('maxlength', '2000');
    await user.type(reason, '   '); expect(screen.getByRole('button', { name: 'Envoyer la demande' })).toBeDisabled();
    await user.type(reason, 'Date incompatible  '); await user.click(screen.getByRole('button', { name: 'Envoyer la demande' }));
    expect(api.post).toHaveBeenCalledWith('/site-inspection/audit-plans/801/request-revision', { expectedDocumentVersionId: 9002, applicantComment: 'Date incompatible' });
  });
  it.each(['AUDIT_PLAN_STALE', 'MEETING_SLOT_CONFLICT'])('refreshes on %s without resubmitting or false success', async (code) => {
    const user = userEvent.setup(); const { queryClient } = show(); const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    vi.mocked(api.post).mockRejectedValue({ response: { status: 409, data: { code } } });
    await user.click(screen.getByRole('button', { name: 'Confirmer le plan' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledTimes(1); expect(notify.success).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent(code === 'AUDIT_PLAN_STALE' ? 'Une nouvelle version du plan est disponible. Veuillez la consulter avant de répondre.' : 'Le créneau prévu n’est plus disponible. La DN doit mettre à jour le plan d’audit.');
  });
  it('shows confirmed server time without response controls', () => {
    show({ ...initial, currentAuditPlan: { ...plan, applicantStatus: 'confirmed', respondedAt: '2026-11-25T13:42:00Z' } } as typeof initial);
    expect(screen.getByText('Plan d’audit confirmé')).toBeInTheDocument();
    expect(screen.getByText(/Confirmé le.*25\/11\/2026/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmer le plan' })).not.toBeInTheDocument();
  });
  it('shows exact revision reason read only and replaces it when V2 arrives', () => {
    const { queryClient } = show({ ...initial, currentAuditPlan: { ...plan, applicantStatus: 'revision_requested', applicantComment: 'Date incompatible\nMerci de revoir.' } } as typeof initial);
    expect(screen.getByText('Date incompatible Merci de revoir.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Demander une révision' })).not.toBeInTheDocument();
    queryClient.setQueryData(queryKeys.requests.phase(41, 'M6'), { ...initial, currentAuditPlan: { ...plan, versionNumber: 2, planId: 802, documentVersionId: 9003 } });
    return waitFor(() => { expect(screen.getByText('Version 2')).toBeInTheDocument(); expect(screen.getByText('Une nouvelle version du plan d’audit est disponible.')).toBeInTheDocument(); expect(screen.queryByText('Date incompatible Merci de revoir.')).not.toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Confirmer le plan' })).toBeInTheDocument(); });
  });
  it('keeps the stale warning after fetching V2 and requires a new explicit response', async () => {
    const user = userEvent.setup(); const { queryClient } = show();
    vi.mocked(api.post).mockRejectedValue({ response: { status: 409, data: { code: 'AUDIT_PLAN_STALE' } } });
    vi.mocked(api.get).mockImplementation(async (url) => ({ data: url === '/applicant/actions' ? [] : { ...initial, currentAuditPlan: { ...plan, versionNumber: 2, planId: 802, documentVersionId: 9003 } } }));
    await user.click(screen.getByRole('button', { name: 'Confirmer le plan' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(queryClient.getQueryData(queryKeys.requests.phase(41, 'M6'))).toMatchObject({ currentAuditPlan: { planId: 802 } }));
    expect(screen.getByRole('alert')).toHaveTextContent('Veuillez la consulter avant de répondre.');
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('disables both response actions while awaiting the server', async () => {
    const user = userEvent.setup(); show(); let finish!: (result: unknown) => void;
    vi.mocked(api.post).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(screen.getByRole('button', { name: 'Confirmer le plan' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirmer' }));
    expect(screen.getByRole('button', { name: 'Confirmer le plan' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Demander une révision' })).toBeDisabled();
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Envoi…' })).toBeDisabled();
    finish({ data: plan }); await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
  it('fails closed when response capabilities are absent', () => {
    show({ ...initial, capabilities: undefined } as unknown as typeof initial);
    expect(screen.queryByRole('button', { name: 'Confirmer le plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Demander une révision' })).not.toBeInTheDocument();
  });
  it.each(['confirmed', 'revision_requested'] as const)('retains the authoritative %s response when the subsequent bundle refresh fails', async (status) => {
    const user = userEvent.setup(); show();
    const reason = 'Date incompatible\nMerci de revoir.';
    vi.mocked(api.post).mockResolvedValue({ data: { ...plan, applicantStatus: status, respondedAt: '2026-11-24T13:42:00Z', applicantComment: status === 'revision_requested' ? reason : null } });
    vi.mocked(api.get).mockRejectedValue(new Error('Network unavailable'));
    await user.click(screen.getByRole('button', { name: status === 'confirmed' ? 'Confirmer le plan' : 'Demander une révision' }));
    if (status === 'revision_requested') await user.type(screen.getByRole('textbox', { name: 'Motif de la demande de révision *' }), reason);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: status === 'confirmed' ? 'Confirmer' : 'Envoyer la demande' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Confirmer le plan' })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Demander une révision' })).not.toBeInTheDocument();
    if (status === 'confirmed') {
      expect(screen.getByText('Plan d’audit confirmé')).toBeInTheDocument();
      expect(screen.getByText(/Confirmé le.*24\/11\/2026/)).toBeInTheDocument();
    } else {
      expect(screen.getByText('Révision demandée')).toBeInTheDocument();
      expect(screen.getByText('Date incompatible Merci de revoir.').textContent).toBe(reason);
    }
    expect(api.post).toHaveBeenCalledTimes(1);
  });
  it('returns keyboard focus to opener on cancel', async () => {
    const user = userEvent.setup(); show(); const opener = screen.getByRole('button', { name: 'Confirmer le plan' });
    await user.click(opener); await user.keyboard('{Escape}'); expect(opener).toHaveFocus();
  });
});

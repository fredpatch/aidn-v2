import { afterEach, describe, expect, it, vi } from 'vitest';
import { useQuery } from '@tanstack/react-query';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { api } from '../../../../lib/axios';
import { fetchSiteInspectionBundle } from '../../../../lib/api/site-inspection.api';
import type { SiteInspectionBundle, InspectionQueueResponse } from '../../../../lib/api/site-inspection.types';
import { mission } from '../../../../test/inspectionFixtures';
import { queryKeys } from '../../../../lib/react-query/queryKeys';
import { renderWithProviders } from '../../../../test/render';
import InspectionExecutionCard from './InspectionExecutionCard';

const bundle: SiteInspectionBundle = { phase: { id: 8, status: 'open', openedAt: '', closedAt: null }, payment: null, inspection: null, siteVisit: { id: 11, r3AgentId: 7, scheduledAt: '2026-11-20T09:00:00Z', location: null, status: 'scheduled' }, managedInspection: true, capabilities: { canUploadPlan: false, canConfirmPlan: false, canRequestRevision: false, canSendInvoice: false, canMarkInspectionPerformed: true } };
function LiveCard() {
  const { data } = useQuery({ queryKey: queryKeys.siteInspection.bundle('20'), queryFn: () => fetchSiteInspectionBundle('20') });
  return data && <InspectionExecutionCard execution={data} siteVisit={data.siteVisit} requestId="20" planId={29} documentVersionId={42} canMarkPerformed={data.capabilities?.canMarkInspectionPerformed === true} />;
}
afterEach(() => vi.restoreAllMocks());
describe('execution command cache and conflict', () => {
  it('retains the recorded result if the refresh fails after success', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('Read temporarily unavailable'));
    vi.spyOn(api, 'patch').mockResolvedValue({ data: { siteVisit: { ...bundle.siteVisit, status: 'held' }, performedAt: '2026-11-20T09:00:00Z', recordedAt: '2026-11-26T10:00:00Z', performedBy: 9, resultPackageId: 88, managedInspection: true, executionStage: 'result_incomplete', capabilities: { canMarkInspectionPerformed: false } } });
    const view = renderWithProviders(<LiveCard />, { seed: [[queryKeys.siteInspection.bundle('20'), bundle], [queryKeys.siteInspection.myQueue(), { items: [mission({ managedInspection: true })], counts: { to_hold: 1, verdict_due: 0, result_incomplete: 0, awaiting_payment: 0, closed: 0, inactive: 0 } }]] });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer l’inspection réalisée' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText(/Inspection réalisée le/)).toHaveTextContent('20/11/2026');
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(view.queryClient.getQueryData<SiteInspectionBundle>(queryKeys.siteInspection.bundle('20'))?.resultPackageId).toBe(88);
    const queue = view.queryClient.getQueryData<InspectionQueueResponse>(queryKeys.siteInspection.myQueue());
    expect(queue?.items[0]).toMatchObject({ bucket: 'result_incomplete', actionKey: 'none', state: 'waiting', dueAt: null });
    expect(queue?.counts).toMatchObject({ to_hold: 0, result_incomplete: 1 });
    expect(screen.getByText(/Enregistrée dans AIDN le/)).toHaveTextContent('26/11/2026');
    expect(screen.queryByRole('button', { name: 'Enregistrer l’inspection réalisée' })).not.toBeInTheDocument();
  });
  it('closes a stale dialog and refreshes without resubmitting the command', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: { ...bundle, capabilities: { ...bundle.capabilities, canMarkInspectionPerformed: false } } });
    const patch = vi.spyOn(api, 'patch').mockRejectedValue(new Error('Conflict'));
    renderWithProviders(<LiveCard />, { seed: [[queryKeys.siteInspection.bundle('20'), bundle]] });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer l’inspection réalisée' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(patch).toHaveBeenCalledTimes(1);
  });
});

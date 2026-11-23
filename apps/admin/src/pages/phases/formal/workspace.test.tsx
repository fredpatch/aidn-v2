import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import FormalLetterCard from './components/FormalLetterCard';
import DocumentsChecklistCard from './components/DocumentsChecklistCard';
import { useFormalMeetingActions } from './hooks/useFormalMeetingActions';
import * as api from './api';
vi.mock('./api', () => ({ uploadFile: vi.fn(), finalizeFormalMeetingReport: vi.fn() }));
function FinalizeHarness() {
  const { finalizeReport } = useFormalMeetingActions('42', vi.fn());
  return <button onClick={() => finalizeReport(73, new File(['%PDF'], 'final.pdf'))}>Finaliser</button>;
}
describe('Formal workspace workshop corrections', () => {
  it('shows the Form010 mandatory and the historical request letter optional', () => {
    renderWithProviders(<><FormalLetterCard circuit={null} mandatoryForm /><FormalLetterCard circuit={null} /><DocumentsChecklistCard documents={[{ id: 1, slot: 'form_dn_air_r2_3_f_e_010', label: 'Formulaire OMA', status: 'missing', fileUrl: null, submittedAt: null, currentVersionUploadedAt: null, versionCount: 0, hasPreviousVersions: false }]} completionRate={0} phaseClosed={false} /></>);
    expect(screen.getByText('Formulaire DN-AIR-R2-3-F-E-010 - Obligatoire')).toBeInTheDocument();
    expect(screen.getByText('Lettre de demande officielle - Facultative')).toBeInTheDocument();
    expect(screen.getByText(/Son absence ne bloque pas la phase/)).toBeInTheDocument();
  });
  it('uploads final report for the actual meeting and refreshes closure and Formal facts', async () => {
    vi.mocked(api.uploadFile).mockResolvedValue({ uploadAssetId: 91 } as Awaited<ReturnType<typeof api.uploadFile>>);
    vi.mocked(api.finalizeFormalMeetingReport).mockResolvedValue();
    const { queryClient } = renderWithProviders(<FinalizeHarness />);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    fireEvent.click(screen.getByRole('button', { name: 'Finaliser' }));
    await waitFor(() => expect(api.finalizeFormalMeetingReport).toHaveBeenCalledWith(73, 91));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.formal.bundle('42') }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.phaseClosure.all });
  });
});

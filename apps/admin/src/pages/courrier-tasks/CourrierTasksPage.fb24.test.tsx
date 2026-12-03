/** INSPECTION-V2F-F2 - FB-24 managed M6 closure courrier in the inbox: the
 *  signed return pins the official version, a retry reuses the uploaded asset,
 *  and an FB-24 conflict refreshes the queue. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { OPERATIONAL_OWNERS } from '@aidn/shared';
import { api } from '../../lib/axios';
import type { CourrierTask } from '../../lib/api/courrier-tasks';
import { uploadFile } from '../../lib/uploads';
import { renderWithProviders } from '../../test/render';
import { courrier } from '../../test/courrierFixtures';
import CourrierTasksPage from './CourrierTasksPage';

vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { roles: ['assistant_dg'] } }) }));
vi.mock('../../lib/uploads', () => ({ uploadFile: vi.fn() }));

const thresholds = { dgAlertWorkingDays: 3, depositDays: 1 };
const fb24 = (over: Partial<CourrierTask> = {}): CourrierTask => courrier({
  id: 'phase_closure:9', source: 'phase_closure', phaseCode: 'M6', requestId: 9, requestReference: 'DEM-F2-09', organisationName: 'OMA 9',
  circuitDocumentId: 9, fileUrl: '/api/files/90', stepSince: '2026-12-01T09:00:00.000Z', depositedAt: '2026-12-01T09:00:00.000Z',
  bucket: 'with_dg', actionKey: 'record_dg_annotation', circuitStep: 'with_dg', circuitStatus: 'in_signature_circuit',
  signatureSentAt: '2026-12-02T09:00:00.000Z', availableActions: ['upload_signed_return'], owner: OPERATIONAL_OWNERS.assistantDg,
  state: 'waiting', managedM6Closure: { officialDocumentVersionId: 456 }, ...over,
});
const seed = (items: CourrierTask[]) => ({ data: { items, counts: { to_print: 0, with_dg: items.length, returned: 0, inactive: 0 }, thresholds } });
const conflict = (code: string) => new AxiosError('Conflict', 'ERR_BAD_REQUEST', undefined, undefined, {
  status: 409, statusText: 'Conflict', headers: {}, config: { headers: new AxiosHeaders() }, data: { code, message: 'Déjà enregistré.' },
});

async function submitSigned(file: File) {
  fireEvent.click(within(await screen.findByRole('article', { name: /DEM-F2-09/ })).getByRole('button', { name: /Scanner le retour/ }));
  const input = await screen.findByLabelText('Courrier de clôture signé par le DG');
  expect(input).toHaveAttribute('accept', '.pdf');
  fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le retour' }));
}

beforeEach(() => {
  vi.mocked(uploadFile).mockReset().mockResolvedValue({ uploadAssetId: 123 } as never);
});
afterEach(() => vi.restoreAllMocks());

describe('<CourrierTasksPage> FB-24 managed M6 closure', () => {
  it('sends the signed return pinned to the official version', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(seed([fb24()]));
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: null });
    renderWithProviders(<CourrierTasksPage />, { route: '/courriers' });
    await submitSigned(new File(['%PDF'], 'signe.pdf', { type: 'application/pdf' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(
      `/courrier-tasks/${encodeURIComponent('phase_closure:9')}/return-signed`, { uploadAssetId: 123, expectedOfficialDocumentVersionId: 456 },
    ));
  });

  it('a retry of the same file reuses the uploaded asset; an FB-24 conflict reloads the queue', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue(seed([fb24()]));
    const post = vi.spyOn(api, 'post')
      .mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'))
      .mockRejectedValueOnce(conflict('INSPECTION_M6_CLOSURE_ALREADY_COMPLETED'));
    renderWithProviders(<CourrierTasksPage />, { route: '/courriers' });
    const file = new File(['%PDF'], 'signe.pdf', { type: 'application/pdf' });
    await submitSigned(file);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer le retour' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le retour' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(uploadFile).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[1][1]).toEqual({ uploadAssetId: 123, expectedOfficialDocumentVersionId: 456 });
    expect(await screen.findByText('Déjà enregistré.')).toBeInTheDocument();
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Enregistrer le retour' })).not.toBeInTheDocument());
  });
});

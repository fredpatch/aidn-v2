import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../test/render';
import { api } from '../../lib/axios';
import LegalDecisionsPage from './LegalDecisionsPage';
let items: unknown[] = [];
const task = {
  id: 1,
  requestId: 42,
  proposalId: 2,
  status: 'awaiting_decision',
  openedAt: '2026-11-01T12:00:00Z',
  openedBy: 3,
  decisionDocumentUrl: null,
  decisionUploadedAt: null,
  decisionUploadedBy: null,
  createdAt: '2026-11-01T12:00:00Z',
  updatedAt: '2026-11-01T12:00:00Z',
  requestReference: 'DEM-42',
  organisationName: 'OMA Libreville',
  proposedApprovalNumber: 'PROP-1',
  proposedMembers: [{ id: 4, fullName: 'Alice DN', employeeCode: 'DN4' }],
  dossierStatus: 'in_progress',
  dossierClosed: false,
  finalTeamId: null,
};
beforeEach(() => {
  vi.restoreAllMocks();
  items = [];
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/legal-decisions') return { data: { items } };
    throw new Error(`Unexpected GET ${url}`);
  });
});
describe('Direction Juridique workspace', () => {
  it('shows a dedicated empty state without opening or upstream transmission controls', async () => {
    renderWithProviders(<LegalDecisionsPage />);
    expect(await screen.findByText('Aucune tâche juridique à traiter.')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Ouvrir|Envoyer à la Direction/ })
    ).not.toBeInTheDocument();
  });
  it('shows the transmitted proposal and only the Decision upload action', async () => {
    items = [task];
    renderWithProviders(<LegalDecisionsPage />);
    expect(await screen.findByText('DEM-42')).toBeInTheDocument();
    expect(screen.getByText('OMA Libreville')).toBeInTheDocument();
    expect(screen.getByText('PROP-1')).toBeInTheDocument();
    expect(screen.getByText(/Alice DN/)).toBeInTheDocument();
    expect(screen.getByText('Date de transmission à la Direction Juridique')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Téléverser la Decision' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Finaliser/ })).not.toBeInTheDocument();
  });
  it('uploads through asset infrastructure and refreshes to read-only state', async () => {
    items = [task];
    const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
      if (url === '/uploads') return { data: { uploadAssetId: 77 } };
      if (url === '/legal-decisions/1/decision') {
        items = [{ ...task, status: 'decision_uploaded', decisionDocumentUrl: '/api/files/77' }];
        return { data: items[0] };
      }
      throw new Error(`Unexpected POST ${url}`);
    });
    renderWithProviders(<LegalDecisionsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Téléverser la Decision' }));
    const file = new File(['%PDF'], 'Decision.pdf', { type: 'application/pdf' });
    const input = document.querySelector('input[type=file]')!;
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la Decision' }));
    expect(await screen.findByText('Decision téléversée')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Téléverser la Decision' })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Consulter la Decision' })).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/legal-decisions/1/decision', { uploadAssetId: 77 });
  });
  it('shows server upload errors and keeps the dialog available to retry', async () => {
    items = [task];
    vi.spyOn(api, 'post').mockRejectedValue({
      isAxiosError: true,
      response: { data: { message: 'La phase préliminaire doit être ouverte.' } },
    });
    renderWithProviders(<LegalDecisionsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Téléverser la Decision' }));
    fireEvent.change(document.querySelector('input[type=file]')!, {
      target: { files: [new File(['x'], 'Decision.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la Decision' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'La phase préliminaire doit être ouverte.'
    );
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
  });
  it('closed dossier hides upload but retains the task', async () => {
    items = [{ ...task, dossierClosed: true, dossierStatus: 'cancelled' }];
    renderWithProviders(<LegalDecisionsPage />);
    expect(await screen.findByText('DEM-42')).toBeInTheDocument();
    expect(screen.getByText('Dossier clos - consultation uniquement')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Téléverser la Decision' })
    ).not.toBeInTheDocument();
  });
});

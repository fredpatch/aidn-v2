import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/render';
import type { M6ClosureView } from '../../../../lib/api/site-inspection.types';
import { cancelM6ClosureAttempt, depositM6ClosureCourrier, recoverLegacyM6ClosureCircuit } from '../../../../lib/api/site-inspection.api';
import { uploadFile } from '../../../../lib/uploads';
import M6ClosureSection from './M6ClosureSection';

vi.mock('../../../../lib/uploads', () => ({ uploadFile: vi.fn() }));
vi.mock('../../../../lib/api/site-inspection.api', () => ({
  depositM6ClosureCourrier: vi.fn(), cancelM6ClosureAttempt: vi.fn(), recoverLegacyM6ClosureCircuit: vi.fn(),
}));

const file = { documentVersionId: 5, assetId: 6, fileUrl: '/api/files/6', originalName: 'courrier.pdf', mimeType: 'application/pdf' as const, sizeBytes: 10 };
const view = (over: Partial<M6ClosureView> = {}): M6ClosureView => ({
  state: 'ready_for_courrier', circuitStatus: null, blockers: [], anomalies: [], activeAttempt: null, attemptHistory: [], legacyCircuit: null,
  capabilities: { canDeposit: true, canCancel: false, canRecoverLegacyCircuit: false }, ...over,
});
const awaiting = (circuitStatus: 'submitted' | 'in_signature_circuit') => view({
  state: 'awaiting_dg_signature', circuitStatus,
  activeAttempt: { id: 41, depositedAt: '2026-12-03T09:00:00Z', cancelledAt: null, cancelReason: null, officialDocument: file, completedAt: null, signedDocument: null },
  capabilities: { canDeposit: false, canCancel: true, canRecoverLegacyCircuit: false },
});

function render(closure: M6ClosureView, readOnly = false) {
  const run = vi.fn(async (action: () => Promise<unknown>) => { await action(); return true; });
  renderWithProviders(<M6ClosureSection closure={closure} requestId="12" readOnly={readOnly} busy={false} run={run} />);
  return run;
}
const noForbiddenActions = () => {
  expect(screen.queryByText(/Ouvrir M7|Délivrance|Clôturer M6|signature du postulant|Enregistrer le retour signé/)).not.toBeInTheDocument();
};

describe('M6ClosureSection', () => {
  beforeEach(() => vi.clearAllMocks());

  it('not ready: server blockers, no deposit control', () => {
    render(view({ state: 'not_ready', blockers: ['pac_not_accepted'], capabilities: { canDeposit: false, canCancel: false, canRecoverLegacyCircuit: false } }));
    expect(screen.getByText('Circuit de clôture non disponible')).toBeInTheDocument();
    expect(screen.getByText('Tous les PAC requis ne sont pas encore acceptés.')).toBeInTheDocument();
    expect(screen.queryByLabelText('PDF du courrier de clôture M6')).not.toBeInTheDocument();
    noForbiddenActions();
  });

  it('ready: deposits a PDF through the request-scoped command', async () => {
    vi.mocked(uploadFile).mockResolvedValue({ uploadAssetId: 77 } as Awaited<ReturnType<typeof uploadFile>>);
    vi.mocked(depositM6ClosureCourrier).mockResolvedValue({ resultEvidence: {} as never });
    const run = render(view());
    expect(screen.getByText('Déposer le courrier de clôture')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('PDF du courrier de clôture M6'), { target: { files: [new File(['%PDF'], 'c.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(depositM6ClosureCourrier).toHaveBeenCalledWith('12', 77));
    expect(run).toHaveBeenCalledTimes(1);
    noForbiddenActions();
  });

  it('awaiting: shows the circuit sub-status and the deposited courrier', () => {
    render(awaiting('submitted'));
    expect(screen.getByText('Courrier déposé - en attente du circuit DG')).toBeInTheDocument();
    expect(screen.getByText('Télécharger le courrier déposé')).toBeInTheDocument();
    noForbiddenActions();
  });

  it('in signature: cancellation needs a reason and sends the normalized reason', async () => {
    vi.mocked(cancelM6ClosureAttempt).mockResolvedValue({ resultEvidence: {} as never });
    render(awaiting('in_signature_circuit'));
    expect(screen.getByText('En signature DG')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Annuler la tentative' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer l’annulation' }));
    expect(await screen.findByText('Le motif de l’annulation est obligatoire.')).toBeInTheDocument();
    expect(cancelM6ClosureAttempt).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Motif de l’annulation'), { target: { value: '  Courrier   erroné ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer l’annulation' }));
    await waitFor(() => expect(cancelM6ClosureAttempt).toHaveBeenCalledWith(41, 'Courrier erroné'));
  });

  it('legacy circuit: explicit recovery with a reason', async () => {
    vi.mocked(recoverLegacyM6ClosureCircuit).mockResolvedValue({ resultEvidence: {} as never });
    render(view({ state: 'not_ready', blockers: ['legacy_closure_circuit_active'], legacyCircuit: { id: 9, status: 'submitted' },
      capabilities: { canDeposit: false, canCancel: false, canRecoverLegacyCircuit: true } }));
    fireEvent.click(screen.getByRole('button', { name: 'Annuler l’ancien circuit' }));
    fireEvent.change(screen.getByLabelText('Motif de l’annulation'), { target: { value: 'Reprise FB-24' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer l’annulation' }));
    await waitFor(() => expect(recoverLegacyM6ClosureCircuit).toHaveBeenCalledWith(9, 'Reprise FB-24'));
  });

  it('anomaly and read-only dossiers expose no mutation', () => {
    render(view({ state: 'anomaly', anomalies: ['m7_without_trusted_closure'], capabilities: { canDeposit: false, canCancel: false, canRecoverLegacyCircuit: false } }));
    expect(screen.getByText('Clôture M6 à vérifier (lecture seule)')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('read-only hides deposit and cancel even when the server allows them', () => {
    render(view(), true);
    expect(screen.queryByLabelText('PDF du courrier de clôture M6')).not.toBeInTheDocument();
  });

  it('lists cancelled attempts with their reason', () => {
    render(view({ attemptHistory: [{ id: 3, depositedAt: '2026-12-01T09:00:00Z', cancelledAt: '2026-12-02T09:00:00Z', cancelReason: 'Erreur de date', officialDocument: file, completedAt: null, signedDocument: null }] }));
    expect(screen.getByLabelText('Tentatives de clôture annulées')).toHaveTextContent('Motif : Erreur de date');
  });

  it('closed: signed return received, both courriers and the date, no action', () => {
    const signed = { ...file, documentVersionId: 7, assetId: 8, fileUrl: '/api/files/8' };
    render(view({
      state: 'closed', circuitStatus: 'signed_returned',
      activeAttempt: { id: 41, depositedAt: '2026-12-01T09:00:00Z', cancelledAt: null, cancelReason: null, officialDocument: file, completedAt: '2026-12-03T09:00:00Z', signedDocument: signed },
      capabilities: { canDeposit: false, canCancel: false, canRecoverLegacyCircuit: false },
    }));
    expect(screen.getByText('Courrier signé reçu - Phase M6 clôturée')).toBeInTheDocument();
    expect(screen.getByText(/Clôturée le 03\/12\/2026/)).toBeInTheDocument();
    expect(screen.getByText('Courrier officiel déposé')).toBeInTheDocument();
    expect(screen.getByText('Courrier signé par le DG')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Annuler/ })).not.toBeInTheDocument();
    noForbiddenActions();
    expect(screen.queryByLabelText('PDF du courrier de clôture M6')).not.toBeInTheDocument();
  });
});

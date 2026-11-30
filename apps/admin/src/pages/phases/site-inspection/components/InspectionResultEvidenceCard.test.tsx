import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/render';
import type { InspectionResultEvidenceView } from '../../../../lib/api/site-inspection.types';
import { uploadFile } from '../../../../lib/uploads';
import { createInspectionFnc, recordSupervisionReport } from '../../../../lib/api/site-inspection.api';
import InspectionResultEvidenceCard from './InspectionResultEvidenceCard';

vi.mock('../../../../lib/uploads', () => ({ uploadFile: vi.fn() }));
vi.mock('../../../../lib/api/site-inspection.api', () => ({
  createInspectionFnc: vi.fn(), recordSupervisionReport: vi.fn(), updateInspectionFnc: vi.fn(), recordInspectionFncDocument: vi.fn(),
}));

const base = (overrides: Partial<InspectionResultEvidenceView> = {}): InspectionResultEvidenceView => ({
  packageId: 70, revision: 3, performedAt: '2026-11-30T08:00:00Z', recordedAt: '2026-11-30T08:00:00Z',
  supervisionReport: { present: true, documentVersionId: 80, document: { documentVersionId: 80, assetId: 90, fileUrl: '/api/files/90', originalName: 'supervision.pdf', mimeType: 'application/pdf', sizeBytes: 120 } },
  fncs: [], fncCount: 0, fncFullyDocumentedCount: 0, fncIncompleteCount: 0, incompleteFncIds: [],
  evidenceStage: 'result_evidence_ready_for_closure_cr',
  capabilities: { canUploadSupervisionReport: false, canReplaceSupervisionReport: true, canCreateFnc: true, canEditFnc: true, canUploadFncDocument: true, canReplaceFncDocument: true },
  ...overrides,
});

describe('InspectionResultEvidenceCard', () => {
  beforeEach(() => vi.clearAllMocks());
  it('shows that zero FNC is valid when the supervision report exists', () => {
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} requestId="10" evidence={base()} />);
    expect(screen.getByText('Prêtes pour le CR de clôture')).toBeInTheDocument();
    expect(screen.getByText(/Aucune FNC déclarée/)).toBeInTheDocument();
    expect(screen.queryByText(/Néant/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Valider|Accepter|Rejeter|Clôturer|PAC/)).not.toBeInTheDocument();
  });

  it('names the exact incomplete FNC blocker and offers its own PDF input', () => {
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({
      fncs: [{ id: 11, clientCreationId: '11111111-1111-4111-8111-111111111111', businessReference: 'FNC-1', description: 'Écart un', hasDocument: false, documentVersionId: null, document: null, createdAt: '2026-11-30T09:00:00Z' }],
      fncCount: 1, fncIncompleteCount: 1, incompleteFncIds: [11], evidenceStage: 'result_evidence_in_progress',
    })} />);
    expect(screen.getByText('PDF individuel manquant')).toBeInTheDocument();
    expect(screen.getByLabelText('PDF de la FNC 1')).toBeInTheDocument();
  });

  it('renders two independent FNC identities and two independent downloads', () => {
    const document = (id: number) => ({ documentVersionId: id, assetId: id + 10, fileUrl: `/api/files/${id + 10}`, originalName: `fnc-${id}.pdf`, mimeType: 'application/pdf' as const, sizeBytes: 100 });
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({
      fncs: [
        { id: 11, clientCreationId: '11111111-1111-4111-8111-111111111111', businessReference: 'FNC-A', description: 'Écart A', hasDocument: true, documentVersionId: 101, document: document(101), createdAt: '2026-11-30T09:00:00Z' },
        { id: 12, clientCreationId: '22222222-2222-4222-8222-222222222222', businessReference: 'FNC-B', description: 'Écart B', hasDocument: true, documentVersionId: 102, document: document(102), createdAt: '2026-11-30T09:01:00Z' },
      ], fncCount: 2, fncFullyDocumentedCount: 2,
    })} />);
    expect(screen.getByText(/FNC 1 · FNC-A/)).toBeInTheDocument();
    expect(screen.getByText(/FNC 2 · FNC-B/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger le PDF FNC 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger le PDF FNC 2' })).toBeInTheDocument();
  });

  it('pins supervision replacement to the exact package revision and document version', async () => {
    const evidence = base();
    vi.mocked(uploadFile).mockResolvedValue({ uploadAssetId: 501, originalName: 'new.pdf', mimeType: 'application/pdf', sizeBytes: 10 });
    vi.mocked(recordSupervisionReport).mockResolvedValue({ resultEvidence: { ...evidence, revision: 4 } });
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} requestId="10" evidence={evidence} />);
    fireEvent.change(screen.getByLabelText('PDF du rapport de supervision'), { target: { files: [new File(['pdf'], 'new.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(recordSupervisionReport).toHaveBeenCalledWith(6, { uploadAssetId: 501, expectedRevision: 3, expectedDocumentVersionId: 80 }));
  });

  it('creates an incomplete FNC intentionally without inventing a dummy document', async () => {
    const evidence = base();
    vi.mocked(createInspectionFnc).mockResolvedValue({ resultEvidence: { ...evidence, revision: 4 } });
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={evidence} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une FNC' }));
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Écart sans PDF' } });
    fireEvent.click(screen.getByRole('button', { name: 'Créer la FNC' }));
    await waitFor(() => expect(createInspectionFnc).toHaveBeenCalledWith(6, expect.objectContaining({ description: 'Écart sans PDF', expectedRevision: 3 })));
    expect(vi.mocked(createInspectionFnc).mock.calls[0][1]).not.toHaveProperty('uploadAssetId');
  });
});

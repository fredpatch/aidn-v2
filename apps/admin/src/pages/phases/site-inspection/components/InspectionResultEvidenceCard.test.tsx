import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useQuery } from '@tanstack/react-query';
import { renderWithProviders } from '../../../../test/render';
import type { InspectionResultEvidenceView } from '../../../../lib/api/site-inspection.types';
import { uploadFile } from '../../../../lib/uploads';
import {
  createInspectionFnc,
  recordClosureMeetingPreparedCr,
  recordSupervisionReport,
  reviewPacSubmission,
} from '../../../../lib/api/site-inspection.api';
import InspectionResultEvidenceCard from './InspectionResultEvidenceCard';
import { queryKeys } from '../../../../lib/react-query/queryKeys';

vi.mock('../../../../lib/uploads', () => ({ uploadFile: vi.fn() }));
vi.mock('../../../../lib/api/site-inspection.api', () => ({
  createInspectionFnc: vi.fn(), recordSupervisionReport: vi.fn(), updateInspectionFnc: vi.fn(), recordInspectionFncDocument: vi.fn(),
  recordClosureMeetingPreparedCr: vi.fn(),
  reviewPacSubmission: vi.fn(),
}));

const base = (overrides: Partial<InspectionResultEvidenceView> = {}): InspectionResultEvidenceView => ({
  packageId: 70, revision: 3, performedAt: '2026-11-30T08:00:00Z', recordedAt: '2026-11-30T08:00:00Z',
  supervisionReport: { present: true, documentVersionId: 80, document: { documentVersionId: 80, assetId: 90, fileUrl: '/api/files/90', originalName: 'supervision.pdf', mimeType: 'application/pdf', sizeBytes: 120 } },
  fncs: [], fncCount: 0, fncFullyDocumentedCount: 0, fncIncompleteCount: 0, incompleteFncIds: [],
  evidenceStage: 'result_evidence_ready_for_closure_cr',
  closureMeetingReport: {
    prepared: { present: false, documentVersionId: null, document: null },
    signed: { present: false, documentVersionId: null, document: null },
    final: null,
  },
  completeness: { complete: false, blockers: ['closure_prepared_cr_missing', 'closure_signed_cr_missing'], incompleteFncIds: [] },
  completedAt: null,
  capabilities: {
    canUploadSupervisionReport: false, canReplaceSupervisionReport: true, canCreateFnc: true,
    canEditFnc: true, canUploadFncDocument: true, canReplaceFncDocument: true,
    canUploadClosurePreparedCr: true, canReplaceClosurePreparedCr: false,
  },
  ...overrides,
});

describe('InspectionResultEvidenceCard', () => {
  beforeEach(() => vi.clearAllMocks());
  it('shows that zero FNC is valid when the supervision report exists', () => {
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} requestId="10" evidence={base()} />);
    expect(screen.getByText('Résultat à finaliser')).toBeInTheDocument();
    expect(screen.getByText(/Aucune FNC déclarée/)).toBeInTheDocument();
    expect(screen.queryByText(/Néant/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Valider|Accepter|Rejeter|Clôturer|PAC/)).not.toBeInTheDocument();
  });

  it('names the exact incomplete FNC blocker and offers its own PDF input', () => {
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({
      fncs: [{ id: 11, clientCreationId: '11111111-1111-4111-8111-111111111111', businessReference: 'FNC-1', description: 'Écart un', hasDocument: false, documentVersionId: null, document: null, createdAt: '2026-11-30T09:00:00Z' }],
      fncCount: 1, fncIncompleteCount: 1, incompleteFncIds: [11], evidenceStage: 'result_evidence_in_progress',
      completeness: { complete: false, blockers: ['fnc_document_missing:11', 'closure_signed_cr_missing'], incompleteFncIds: [11] },
    })} />);
    expect(screen.getByText('PDF individuel manquant')).toBeInTheDocument();
    expect(screen.getByText('PDF individuel manquant : FNC FNC-1')).toBeInTheDocument();
    expect(screen.getByLabelText('PDF de la FNC 1')).toBeInTheDocument();
  });

  it('shows the authoritative missing-evidence blockers', () => {
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({
      supervisionReport: { present: false, documentVersionId: null, document: null },
      completeness: { complete: false, blockers: ['supervision_report_missing', 'closure_prepared_cr_missing', 'closure_signed_cr_missing'], incompleteFncIds: [] },
    })} />);
    expect(screen.getByText('Rapport de supervision manquant')).toBeInTheDocument();
    expect(screen.getByText('CR de clôture préparé manquant')).toBeInTheDocument();
    expect(screen.getByText('CR de clôture signé manquant')).toBeInTheDocument();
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

  it('renders PAC history read-only without E2 review controls', () => {
    const file = { documentVersionId: 201, assetId: 211, fileUrl: '/api/files/211', originalName: 'pac.pdf', mimeType: 'application/pdf' as const, sizeBytes: 100 };
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({ fncs: [{ id: 11, clientCreationId: '11111111-1111-4111-8111-111111111111', businessReference: 'FNC-A', description: 'Écart', hasDocument: true, documentVersionId: 101, document: file, createdAt: '2026-11-30T09:00:00Z', pac: { fncId: 11, pacState: 'revision_requested', currentSubmission: null, submissionHistory: [{ id: 31, revisionNumber: 1, submittedAt: '2026-11-30T13:00:00Z', reviewDecision: 'revision_requested', reviewReason: 'Corriger', reviewedAt: '2026-11-30T14:00:00Z', reviewedByUserId: 8, file }], submissionCount: 1, canApplicantSubmitPac: false, canTeamReviewPac: false, integrityBlocker: null } }], fncCount: 1, fncFullyDocumentedCount: 1 })} />);
    expect(screen.getByText('Révision du PAC demandée')).toBeInTheDocument();
    expect(screen.getByText(/Révision 1/)).toBeInTheDocument();
    expect(screen.getByText(/Révision demandée le/)).toBeInTheDocument();
    expect(screen.getByText('Motif: Corriger')).toBeInTheDocument();
    expect(screen.queryByText('Accepter le PAC')).not.toBeInTheDocument();
    expect(screen.queryByText('Demander une révision')).not.toBeInTheDocument();
  });

  it('confirms acceptance without sending an acceptance note', async () => {
    const file = { documentVersionId: 201, assetId: 211, fileUrl: '/api/files/211', originalName: 'pac.pdf', mimeType: 'application/pdf' as const, sizeBytes: 100 };
    const submission = { id: 31, revisionNumber: 1, submittedAt: '2026-11-30T13:00:00Z', reviewDecision: null, reviewReason: null, reviewedAt: null, reviewedByUserId: null, file } as const;
    const evidence = base({ fncs: [{ id: 11, clientCreationId: '11111111-1111-4111-8111-111111111111', businessReference: 'FNC-A', description: 'Écart', hasDocument: true, documentVersionId: 101, document: file, createdAt: '2026-11-30T09:00:00Z', pac: { fncId: 11, pacState: 'submitted', currentSubmission: submission, submissionHistory: [submission], submissionCount: 1, canApplicantSubmitPac: false, canTeamReviewPac: true, integrityBlocker: null } }], fncCount: 1, fncFullyDocumentedCount: 1 });
    vi.mocked(reviewPacSubmission).mockResolvedValue({ resultEvidence: { ...evidence, fncs: evidence.fncs.map(fnc => ({ ...fnc, pac: fnc.pac ? { ...fnc.pac, canTeamReviewPac: false } : undefined })) } });
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} requestId="10" evidence={evidence} />);
    fireEvent.click(screen.getByRole('button', { name: 'Accepter le PAC' }));
    expect(screen.getByRole('dialog', { name: 'Accepter le PAC' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer l’acceptation' }));
    await waitFor(() => expect(reviewPacSubmission).toHaveBeenCalledWith(31, { decision: 'accepted' }));
  });

  it('requires and normalizes the revision reason before mutation', async () => {
    const file = { documentVersionId: 201, assetId: 211, fileUrl: '/api/files/211', originalName: 'pac.pdf', mimeType: 'application/pdf' as const, sizeBytes: 100 };
    const submission = { id: 32, revisionNumber: 1, submittedAt: '2026-11-30T13:00:00Z', reviewDecision: null, reviewReason: null, reviewedAt: null, reviewedByUserId: null, file } as const;
    const evidence = base({ fncs: [{ id: 11, clientCreationId: '11111111-1111-4111-8111-111111111111', businessReference: null, description: 'Écart', hasDocument: true, documentVersionId: 101, document: file, createdAt: '2026-11-30T09:00:00Z', pac: { fncId: 11, pacState: 'submitted', currentSubmission: submission, submissionHistory: [submission], submissionCount: 1, canApplicantSubmitPac: false, canTeamReviewPac: true, integrityBlocker: null } }], fncCount: 1, fncFullyDocumentedCount: 1 });
    vi.mocked(reviewPacSubmission).mockResolvedValue({ resultEvidence: evidence });
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={evidence} />);
    fireEvent.click(screen.getByRole('button', { name: 'Demander une révision' }));
    fireEvent.change(screen.getByLabelText('Motif de révision du PAC'), { target: { value: '  Corriger   la date  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer la demande de révision' }));
    await waitFor(() => expect(reviewPacSubmission).toHaveBeenCalledWith(32, { decision: 'revision_requested', reason: 'Corriger la date' }));
  });

  it('installs the authoritative review response before a failed refresh', async () => {
    const file = { documentVersionId: 201, assetId: 211, fileUrl: '/api/files/211', originalName: 'pac.pdf', mimeType: 'application/pdf' as const, sizeBytes: 100 };
    const submission = { id: 33, revisionNumber: 1, submittedAt: '2026-11-30T13:00:00Z', reviewDecision: null, reviewReason: null, reviewedAt: null, reviewedByUserId: null, file } as const;
    const evidence = base({ fncs: [{ id: 11, clientCreationId: crypto.randomUUID(), businessReference: null, description: 'Écart', hasDocument: true, documentVersionId: 101, document: file, createdAt: '2026-11-30T09:00:00Z', pac: { fncId: 11, pacState: 'submitted', currentSubmission: submission, submissionHistory: [submission], submissionCount: 1, canApplicantSubmitPac: false, canTeamReviewPac: true, integrityBlocker: null } }], fncCount: 1, fncFullyDocumentedCount: 1 });
    const authoritative = { ...evidence, fncs: evidence.fncs.map(fnc => ({ ...fnc, pac: fnc.pac ? { ...fnc.pac, pacState: 'accepted' as const, canTeamReviewPac: false } : undefined })) };
    vi.mocked(reviewPacSubmission).mockResolvedValue({ resultEvidence: authoritative });
    const view = renderWithProviders(<InspectionResultEvidenceCard phaseId={6} requestId="10" evidence={evidence} />, { seed: [
      [queryKeys.siteInspection.bundle('10'), { resultEvidence: evidence }],
      [queryKeys.siteInspection.myQueue(), { items: [{ phaseId: 6, resultEvidence: evidence }], counts: {} }],
    ] });
    vi.spyOn(view.queryClient, 'invalidateQueries').mockRejectedValue(new Error('offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Accepter le PAC' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer l’acceptation' }));
    await waitFor(() => expect(reviewPacSubmission).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((view.queryClient.getQueryData(queryKeys.siteInspection.bundle('10')) as { resultEvidence: InspectionResultEvidenceView }).resultEvidence).toEqual(authoritative));
    expect(await screen.findByRole('alert')).toHaveTextContent(/actualisation a échoué/);
  });

  it('refreshes once after a review conflict and never replays the mutation', async () => {
    const file = { documentVersionId: 201, assetId: 211, fileUrl: '/api/files/211', originalName: 'pac.pdf', mimeType: 'application/pdf' as const, sizeBytes: 100 };
    const submission = { id: 34, revisionNumber: 1, submittedAt: '2026-11-30T13:00:00Z', reviewDecision: null, reviewReason: null, reviewedAt: null, reviewedByUserId: null, file } as const;
    const evidence = base({ fncs: [{ id: 11, clientCreationId: crypto.randomUUID(), businessReference: null, description: 'Écart', hasDocument: true, documentVersionId: 101, document: file, createdAt: '2026-11-30T09:00:00Z', pac: { fncId: 11, pacState: 'submitted', currentSubmission: submission, submissionHistory: [submission], submissionCount: 1, canApplicantSubmitPac: false, canTeamReviewPac: true, integrityBlocker: null } }], fncCount: 1, fncFullyDocumentedCount: 1 });
    vi.mocked(reviewPacSubmission).mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { message: 'Cette soumission PAC a déjà été examinée.' } } });
    const view = renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={evidence} />);
    const invalidate = vi.spyOn(view.queryClient, 'invalidateQueries').mockResolvedValue();
    fireEvent.click(screen.getByRole('button', { name: 'Accepter le PAC' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer l’acceptation' }));
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
    expect(reviewPacSubmission).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('alert')).toHaveTextContent('Cette soumission PAC a déjà été examinée.');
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

  describe('FNC creation feedback (ANO-06)', () => {
    const openForm = () => fireEvent.click(screen.getByRole('button', { name: 'Ajouter une FNC' }));
    const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Créer la FNC' }));

    it.each([['whitespace-only', '   \n\t  '], ['empty', '']])('%s description: explicit French error and no mutation', async (_label, value) => {
      renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base()} />);
      openForm();
      fireEvent.change(screen.getByLabelText('Référence métier (facultative)'), { target: { value: 'FNC-9' } });
      fireEvent.change(screen.getByLabelText('Description'), { target: { value } });
      submit();
      expect(await screen.findByRole('alert')).toHaveTextContent('La description de la non-conformité est obligatoire.');
      expect(createInspectionFnc).not.toHaveBeenCalled();
      expect(uploadFile).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Créer la FNC' })).toBeInTheDocument();
      expect(screen.getByLabelText('Référence métier (facultative)')).toHaveValue('FNC-9');
    });

    it('valid description: creates once, keeps the authoritative result, closes the form and shows the FNC', async () => {
      const evidence = base();
      const created = { id: 21, clientCreationId: '33333333-3333-4333-8333-333333333333', businessReference: 'FNC-9', description: 'Écart constaté', hasDocument: false, documentVersionId: null, document: null, createdAt: '2026-12-08T09:00:00Z' };
      const authoritative = { ...evidence, revision: 4, fncs: [created], fncCount: 1, fncIncompleteCount: 1, incompleteFncIds: [21] };
      vi.mocked(createInspectionFnc).mockResolvedValue({ resultEvidence: authoritative });
      function Harness() {
        const { data } = useQuery<{ resultEvidence: InspectionResultEvidenceView }>({ queryKey: queryKeys.siteInspection.bundle('10'), queryFn: () => new Promise(() => {}) });
        return data ? <InspectionResultEvidenceCard phaseId={6} requestId="10" evidence={data.resultEvidence} /> : null;
      }
      const view = renderWithProviders(<Harness />, { seed: [[queryKeys.siteInspection.bundle('10'), { resultEvidence: evidence }]] });
      vi.spyOn(view.queryClient, 'invalidateQueries').mockResolvedValue();
      openForm();
      fireEvent.change(screen.getByLabelText('Référence métier (facultative)'), { target: { value: ' FNC-9 ' } });
      fireEvent.change(screen.getByLabelText('Description'), { target: { value: '  Écart constaté  ' } });
      submit();
      expect(await screen.findByText('Écart constaté')).toBeInTheDocument();
      expect(createInspectionFnc).toHaveBeenCalledTimes(1);
      expect(createInspectionFnc).toHaveBeenCalledWith(6, expect.objectContaining({ businessReference: 'FNC-9', description: 'Écart constaté', expectedRevision: 3 }));
      expect(screen.queryByRole('button', { name: 'Créer la FNC' })).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect((view.queryClient.getQueryData(queryKeys.siteInspection.bundle('10')) as { resultEvidence: InspectionResultEvidenceView }).resultEvidence).toEqual(authoritative);
    });

    it('API rejection: shows the server error, keeps the form and its input, never replays the mutation', async () => {
      vi.mocked(createInspectionFnc).mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { message: 'Le dossier de résultat a été modifié entre-temps.' } } });
      const view = renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base()} />);
      const invalidate = vi.spyOn(view.queryClient, 'invalidateQueries').mockResolvedValue();
      openForm();
      fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Écart refusé' } });
      submit();
      expect(await screen.findByRole('alert')).toHaveTextContent('Le dossier de résultat a été modifié entre-temps.');
      await waitFor(() => expect(invalidate).toHaveBeenCalled());
      expect(createInspectionFnc).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('Description')).toHaveValue('Écart refusé');
      expect(screen.getByRole('button', { name: 'Créer la FNC' })).toBeEnabled();
    });

    it('ANO-13 insecure context (no crypto.randomUUID): the upload is followed by the FNC POST with a UUID-v4 clientCreationId', async () => {
      vi.stubGlobal('crypto', { getRandomValues: (array: Uint8Array) => { for (let i = 0; i < array.length; i += 1) array[i] = Math.floor(Math.random() * 256); return array; } });
      try {
        expect((globalThis.crypto as { randomUUID?: unknown }).randomUUID).toBeUndefined();
        const evidence = base();
        vi.mocked(uploadFile).mockResolvedValue({ uploadAssetId: 777, originalName: 'fnc.pdf', mimeType: 'application/pdf', sizeBytes: 3 });
        vi.mocked(createInspectionFnc).mockResolvedValue({ resultEvidence: { ...evidence, revision: 4 } });
        const view = renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={evidence} />);
        vi.spyOn(view.queryClient, 'invalidateQueries').mockResolvedValue();
        openForm();
        fireEvent.change(screen.getByLabelText('Référence métier (facultative)'), { target: { value: ' FNC-13 ' } });
        fireEvent.change(screen.getByLabelText('Description'), { target: { value: ' Écart en HTTP ' } });
        fireEvent.change(screen.getByLabelText('PDF individuel (facultatif à la création)'), { target: { files: [new File(['pdf'], 'fnc.pdf', { type: 'application/pdf' })] } });
        submit();
        await waitFor(() => expect(createInspectionFnc).toHaveBeenCalledTimes(1));
        expect(uploadFile).toHaveBeenCalledTimes(1);
        const [phaseId, command] = vi.mocked(createInspectionFnc).mock.calls[0];
        expect(phaseId).toBe(6);
        expect(command).toEqual({
          clientCreationId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
          businessReference: 'FNC-13', description: 'Écart en HTTP', uploadAssetId: 777, expectedRevision: 3,
        });
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Créer la FNC' })).not.toBeInTheDocument());
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.queryByText('Impossible d’enregistrer la preuve de résultat.')).not.toBeInTheDocument();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('two distinct submissions never reuse a clientCreationId', async () => {
      const evidence = base();
      vi.mocked(createInspectionFnc).mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { message: 'Conflit.' } } });
      const view = renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={evidence} />);
      vi.spyOn(view.queryClient, 'invalidateQueries').mockResolvedValue();
      openForm();
      fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Écart' } });
      submit();
      await waitFor(() => expect(createInspectionFnc).toHaveBeenCalledTimes(1));
      await screen.findByRole('alert');
      submit();
      await waitFor(() => expect(createInspectionFnc).toHaveBeenCalledTimes(2));
      const [first, second] = vi.mocked(createInspectionFnc).mock.calls.map(([, command]) => command.clientCreationId);
      expect(first).not.toBe(second);
    });

    it('upload failure: visible error, no FNC mutation, form kept', async () => {
      vi.mocked(uploadFile).mockRejectedValue(new Error('network'));
      const view = renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base()} />);
      vi.spyOn(view.queryClient, 'invalidateQueries').mockResolvedValue();
      openForm();
      fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Écart avec PDF' } });
      fireEvent.change(screen.getByLabelText('PDF individuel (facultatif à la création)'), { target: { files: [new File(['pdf'], 'fnc.pdf', { type: 'application/pdf' })] } });
      submit();
      expect(await screen.findByRole('alert')).toHaveTextContent('Impossible d’enregistrer la preuve de résultat.');
      expect(uploadFile).toHaveBeenCalledTimes(1);
      expect(createInspectionFnc).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Description')).toHaveValue('Écart avec PDF');
    });

    it('valid description with PDF: uploads first and sends the asset id once', async () => {
      const evidence = base();
      vi.mocked(uploadFile).mockResolvedValue({ uploadAssetId: 701, originalName: 'fnc.pdf', mimeType: 'application/pdf', sizeBytes: 3 });
      vi.mocked(createInspectionFnc).mockResolvedValue({ resultEvidence: { ...evidence, revision: 4 } });
      renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={evidence} />);
      openForm();
      fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Écart avec PDF' } });
      fireEvent.change(screen.getByLabelText('PDF individuel (facultatif à la création)'), { target: { files: [new File(['pdf'], 'fnc.pdf', { type: 'application/pdf' })] } });
      submit();
      await waitFor(() => expect(createInspectionFnc).toHaveBeenCalledTimes(1));
      expect(createInspectionFnc).toHaveBeenCalledWith(6, expect.objectContaining({ description: 'Écart avec PDF', uploadAssetId: 701, expectedRevision: 3 }));
    });
  });

  it('uploads the validated prepared CR and transmits it with exact revision and document pin', async () => {
    const evidence = base();
    vi.mocked(uploadFile).mockResolvedValue({ uploadAssetId: 601, originalName: 'prepare.pdf', mimeType: 'application/pdf', sizeBytes: 10 });
    vi.mocked(recordClosureMeetingPreparedCr).mockResolvedValue({ resultEvidence: { ...evidence, revision: 4 } });
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={evidence} />);
    expect(screen.getByText('Aucun CR transmis')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('PDF du CR de réunion de clôture validé'), {
      target: { files: [new File(['pdf'], 'prepare.pdf', { type: 'application/pdf' })] },
    });
    await waitFor(() => expect(recordClosureMeetingPreparedCr).toHaveBeenCalledWith(6, {
      uploadAssetId: 601, expectedRevision: 3, expectedDocumentVersionId: null,
    }));
  });

  // ANO-16 - the applicant returns the signed closure CR from the Portal.
  const preparedDoc = { documentVersionId: 201, assetId: 202, fileUrl: '/api/files/202', originalName: 'prepare.pdf', mimeType: 'application/pdf' as const, sizeBytes: 100 };
  const awaitingSignature = () => base({
    closureMeetingReport: {
      prepared: { present: true, documentVersionId: 201, document: preparedDoc },
      signed: { present: false, documentVersionId: null, document: null }, final: null,
    },
    completeness: { complete: false, blockers: ['closure_signed_cr_missing'], incompleteFncIds: [] },
    capabilities: { ...base().capabilities, canUploadClosurePreparedCr: false, canReplaceClosurePreparedCr: true },
  });

  it('ANO-16 prepared CR published: waiting for the applicant signature, prepared CR still replaceable', () => {
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={awaitingSignature()} />);
    expect(screen.getByText('En attente du CR signé par le postulant')).toBeInTheDocument();
    expect(screen.getByText('Télécharger le CR transmis')).toBeInTheDocument();
    expect(screen.getByLabelText('PDF du CR de réunion de clôture validé')).toBeInTheDocument();
  });

  it('ANO-16 staff have no control to record the applicant signed return', () => {
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={awaitingSignature()} />);
    expect(screen.queryByText('Enregistrer le retour signé')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('PDF du retour signé du CR de clôture')).not.toBeInTheDocument();
    expect(screen.queryByText(/Cette action peut rendre le dossier de résultat complet/)).not.toBeInTheDocument();
  });

  it('ANO-16 signed CR received (not yet complete): received state, no upload of a signed return', () => {
    const signed = { ...preparedDoc, documentVersionId: 301, assetId: 302, fileUrl: '/api/files/302', originalName: 'signe.pdf' };
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({
      closureMeetingReport: { prepared: { present: true, documentVersionId: 201, document: preparedDoc }, signed: { present: true, documentVersionId: 301, document: signed }, final: signed },
      capabilities: { ...base().capabilities, canUploadClosurePreparedCr: false, canReplaceClosurePreparedCr: false },
    })} />);
    expect(screen.getByText('CR signé reçu')).toBeInTheDocument();
    expect(screen.getByText('Télécharger le CR final')).toBeInTheDocument();
    expect(screen.queryByLabelText('PDF du retour signé du CR de clôture')).not.toBeInTheDocument();
  });

  // ANO-16 Admin 4 - a historical package whose signed return was recorded by
  // staff before ANO-16 is plain data: it renders exactly like any completed one.
  it('renders the completed frozen package (including historical staff-recorded returns) as phase in progress with no mutation or approval controls', () => {
    const final = { documentVersionId: 301, assetId: 302, fileUrl: '/api/files/302', originalName: 'signe.pdf', mimeType: 'application/pdf' as const, sizeBytes: 100 };
    const capabilities = Object.fromEntries(Object.keys(base().capabilities).map(key => [key, false])) as InspectionResultEvidenceView['capabilities'];
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({
      completedAt: '2026-11-30T12:00:00Z', completeness: { complete: true, blockers: [], incompleteFncIds: [] },
      closureMeetingReport: {
        prepared: { present: true, documentVersionId: 201, document: { ...final, documentVersionId: 201, assetId: 202, fileUrl: '/api/files/202', originalName: 'prepare.pdf' } },
        signed: { present: true, documentVersionId: 301, document: final }, final,
      }, capabilities,
    })} />);
    expect(screen.getByText('Dossier de résultat complet : phase en cours')).toBeInTheDocument();
    expect(screen.getByText('CR signé reçu')).toBeInTheDocument();
    expect(screen.getByText('Télécharger le CR final')).toBeInTheDocument();
    expect(screen.queryByText(/Valider le dossier|Publier le dossier|Approuver/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('PDF du retour signé du CR de clôture')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ajouter une FNC' })).not.toBeInTheDocument();
  });
});

describe('InspectionResultEvidenceCard PAC readiness (E3)', () => {
  const completed = { completedAt: '2026-11-30T15:00:00Z', completeness: { complete: true, blockers: [], incompleteFncIds: [] } };
  const fnc = (id: number, ref: string) => ({ id, clientCreationId: `00000000-0000-4000-8000-0000000000${id}`, businessReference: ref, description: 'Écart', hasDocument: true, documentVersionId: id + 100, document: null, createdAt: '2026-11-30T09:00:00Z' });
  const noClosureActions = () => {
    expect(screen.queryByRole('button', { name: /Clôturer|Ouvrir|Délivrance|courrier/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Clôturer M6|Téléverser courrier de clôture|Ouvrir M7/)).not.toBeInTheDocument();
  };

  it('zero FNC: no PAC required and ready for the closure workflow', () => {
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({ ...completed, pacReadiness: { fncCount: 0, acceptedCount: 0, allRequiredPacsAccepted: true, blockers: [], readyForClosureWorkflow: true } })} />);
    expect(screen.getByText('Aucun PAC requis')).toBeInTheDocument();
    expect(screen.getByText('Prêt pour le courrier de clôture')).toBeInTheDocument();
    noClosureActions();
  });

  it('1/3: shows the server count and translated per-FNC blockers, not ready', () => {
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({ ...completed, fncs: [fnc(11, 'FNC-A'), fnc(12, 'FNC-B'), fnc(13, '')], fncCount: 3,
      pacReadiness: { fncCount: 3, acceptedCount: 1, allRequiredPacsAccepted: false, blockers: ['pac_awaiting_review:12', 'pac_document_invalid:13'], readyForClosureWorkflow: false } })} />);
    expect(screen.getByText('PAC acceptés : 1 / 3')).toBeInTheDocument();
    expect(screen.getByText('PAC en attente d’examen : FNC FNC-B')).toBeInTheDocument();
    expect(screen.getByText('PDF du PAC à vérifier : FNC 3')).toBeInTheDocument();
    expect(screen.queryByText('Prêt pour le courrier de clôture')).not.toBeInTheDocument();
    noClosureActions();
  });

  it('3/3: all PACs accepted, ready, and still no closure or delivery action', () => {
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({ ...completed, fncs: [fnc(11, 'A'), fnc(12, 'B'), fnc(13, 'C')], fncCount: 3,
      pacReadiness: { fncCount: 3, acceptedCount: 3, allRequiredPacsAccepted: true, blockers: [], readyForClosureWorkflow: true } })} />);
    expect(screen.getByText('Tous les PAC sont acceptés')).toBeInTheDocument();
    expect(screen.getByText('Prêt pour le courrier de clôture')).toBeInTheDocument();
    noClosureActions();
  });

  it('all PACs accepted but not ready (server says so): no readiness badge', () => {
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({ ...completed, fncs: [fnc(11, 'A')], fncCount: 1,
      pacReadiness: { fncCount: 1, acceptedCount: 1, allRequiredPacsAccepted: true, blockers: [], readyForClosureWorkflow: false } })} />);
    expect(screen.getByText('Tous les PAC sont acceptés')).toBeInTheDocument();
    expect(screen.queryByText('Prêt pour le courrier de clôture')).not.toBeInTheDocument();
  });

  describe('ANO-14 closure-readiness guidance', () => {
    const blocked = 'Clôture M6 bloquée - PAC en attente';
    it('incomplete result with FNCs: result-finalization wording and the PAC announcement, never closure-ready', () => {
      renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({ fncs: [fnc(11, 'A'), fnc(12, 'B')], fncCount: 2, fncFullyDocumentedCount: 2 })} />);
      expect(screen.getByText('Résultat à finaliser')).toBeInTheDocument();
      expect(screen.getByText('2 PAC seront requis après publication du résultat.')).toBeInTheDocument();
      expect(screen.getByText('La clôture de la phase restera bloquée jusqu’à l’acceptation de tous les PAC.')).toBeInTheDocument();
      expect(screen.queryByText(/Prêtes pour le CR de clôture|Prêt pour le courrier de clôture/)).not.toBeInTheDocument();
    });
    it('one FNC before publication: singular announcement', () => {
      renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({ fncs: [fnc(11, 'A')], fncCount: 1 })} />);
      expect(screen.getByText('1 PAC sera requis après publication du résultat.')).toBeInTheDocument();
    });
    it('completed result, missing PAC: M6 closure blocked with the server count', () => {
      renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({ ...completed, fncs: [fnc(11, 'A'), fnc(12, 'B')], fncCount: 2,
        pacReadiness: { fncCount: 2, acceptedCount: 0, allRequiredPacsAccepted: false, blockers: ['pac_missing:11', 'pac_missing:12'], readyForClosureWorkflow: false } })} />);
      expect(screen.getByText(blocked)).toBeInTheDocument();
      expect(screen.getByText('PAC acceptés : 0 / 2')).toBeInTheDocument();
      expect(screen.getByText('PAC non soumis : FNC A')).toBeInTheDocument();
      expect(screen.queryByText(/PAC seront requis/)).not.toBeInTheDocument();
      noClosureActions();
    });
    it('submitted PAC: blocked, waiting for review', () => {
      renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({ ...completed, fncs: [fnc(11, 'A')], fncCount: 1,
        pacReadiness: { fncCount: 1, acceptedCount: 0, allRequiredPacsAccepted: false, blockers: ['pac_awaiting_review:11'], readyForClosureWorkflow: false } })} />);
      expect(screen.getByText(blocked)).toBeInTheDocument();
      expect(screen.getByText('PAC en attente d’examen : FNC A')).toBeInTheDocument();
    });
    it('revision requested: blocked, revision named', () => {
      renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({ ...completed, fncs: [fnc(11, 'A'), fnc(12, 'B')], fncCount: 2,
        pacReadiness: { fncCount: 2, acceptedCount: 1, allRequiredPacsAccepted: false, blockers: ['pac_revision_requested:12'], readyForClosureWorkflow: false } })} />);
      expect(screen.getByText(blocked)).toBeInTheDocument();
      expect(screen.getByText('PAC acceptés : 1 / 2')).toBeInTheDocument();
      expect(screen.getByText('Révision du PAC demandée : FNC B')).toBeInTheDocument();
    });
    it('all accepted: ready for the closure courrier, not blocked', () => {
      renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({ ...completed, fncs: [fnc(11, 'A')], fncCount: 1,
        pacReadiness: { fncCount: 1, acceptedCount: 1, allRequiredPacsAccepted: true, blockers: [], readyForClosureWorkflow: true } })} />);
      expect(screen.getByText('Prêt pour le courrier de clôture')).toBeInTheDocument();
      expect(screen.queryByText(blocked)).not.toBeInTheDocument();
    });
    it('zero FNC: no PAC announcement before publication, no PAC required after', () => {
      const { unmount } = renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base()} />);
      expect(screen.queryByText(/PAC sera requis|PAC seront requis/)).not.toBeInTheDocument();
      unmount();
      renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base({ ...completed, pacReadiness: { fncCount: 0, acceptedCount: 0, allRequiredPacsAccepted: true, blockers: [], readyForClosureWorkflow: true } })} />);
      expect(screen.getByText('Aucun PAC requis')).toBeInTheDocument();
      expect(screen.getByText('Prêt pour le courrier de clôture')).toBeInTheDocument();
      expect(screen.queryByText(blocked)).not.toBeInTheDocument();
    });
  });

  it('no readiness panel before the server provides one', () => {
    renderWithProviders(<InspectionResultEvidenceCard phaseId={6} evidence={base()} />);
    expect(screen.queryByLabelText('Avancement des PAC')).not.toBeInTheDocument();
  });
});

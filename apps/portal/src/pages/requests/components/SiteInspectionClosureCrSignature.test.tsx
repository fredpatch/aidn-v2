/** ANO-16 - the applicant downloads the prepared M6 closure-meeting CR, signs
 *  it and deposits the signed PDF; the refetched bundle then shows either the
 *  waiting state or the completed result dossier. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/render';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import type { ApplicantInspectionResultFile, SiteInspectionBundle } from '../../../lib/api/requests.types';
import { uploadFile } from '../../../lib/uploads';
import { api } from '../../../lib/axios';
import { fetchSiteInspectionBundle, submitClosureMeetingSignedReport } from '../../../lib/api/requests.api';
import { actionCopy } from '../../../lib/actions/copy';
import { SiteInspectionSection } from './SiteInspectionSection';

vi.mock('../../../lib/uploads', () => ({ uploadFile: vi.fn() }));
vi.mock('../../../lib/api/requests.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api/requests.api')>()),
  submitClosureMeetingSignedReport: vi.fn(),
  fetchSiteInspectionBundle: vi.fn(),
}));

const file = (name: string, id: number): ApplicantInspectionResultFile => ({ fileUrl: `/api/files/${id}`, originalName: name, mimeType: 'application/pdf', sizeBytes: 120 });
const toSign = (signature: SiteInspectionBundle['closureMeetingCrSignature']): SiteInspectionBundle => ({
  phase: { id: 6, status: 'open' }, payment: null, siteVisit: null,
  closureMeetingCrToSign: file('cr-a-signer.pdf', 901), closureMeetingCrSignature: signature, resultDossier: null,
});
const awaiting = toSign({ preparedDocumentVersionId: 77, signedReturned: false, canSubmitSignedReturn: true });
const completed: SiteInspectionBundle = {
  phase: { id: 6, status: 'open' }, payment: null, siteVisit: null, closureMeetingCrToSign: null, closureMeetingCrSignature: null,
  resultDossier: { completedAt: '2026-12-20T10:00:00Z', supervisionReport: file('supervision.pdf', 902), fncs: [], closureMeetingReport: file('cr-signe.pdf', 903) },
};
const show = (bundle: SiteInspectionBundle) => renderWithProviders(<SiteInspectionSection requestId={41} />, { seed: [[queryKeys.requests.phase(41, 'M6'), bundle]] });
const pdf = () => new File(['%PDF-1.4'], 'cr-signe.pdf', { type: 'application/pdf' });
const upload = () => screen.getByLabelText('PDF du CR de clôture signé');

describe('ANO-16 Portal M6 closure-meeting CR signature', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/applicant/actions') return { data: [] };
      throw Error(`Unexpected GET ${url}`);
    });
    vi.mocked(uploadFile).mockResolvedValue({ uploadAssetId: 555 } as Awaited<ReturnType<typeof uploadFile>>);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('prepared CR: instruction, download and signed upload on the #cr-cloture-m6 anchor', () => {
    show(awaiting);
    const card = document.getElementById('cr-cloture-m6')!;
    expect(card).toHaveTextContent('CR de réunion de clôture à signer');
    expect(card).toHaveTextContent('Téléchargez le compte rendu, signez-le puis déposez la version signée.');
    expect(screen.getByRole('button', { name: 'Télécharger le CR à signer' })).toBeInTheDocument();
    expect(screen.getByText('Déposer le CR signé')).toBeInTheDocument();
    expect(upload()).toHaveAttribute('accept', 'application/pdf');
  });

  it('upload then the pinned command; the refetched completed bundle replaces the panel with the result dossier (plain HTTP)', async () => {
    // No secure context needed: this command takes no client-generated id.
    vi.stubGlobal('crypto', { getRandomValues: vi.fn() });
    vi.mocked(submitClosureMeetingSignedReport).mockResolvedValue({ signedReturned: true, resultCompleted: true });
    vi.mocked(fetchSiteInspectionBundle).mockResolvedValue(completed);
    show(awaiting);
    fireEvent.change(upload(), { target: { files: [pdf()] } });
    await waitFor(() => expect(submitClosureMeetingSignedReport).toHaveBeenCalledWith(6, { uploadAssetId: 555, expectedPreparedDocumentVersionId: 77 }));
    expect(uploadFile).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(fetchSiteInspectionBundle).toHaveBeenCalledWith(41));
    expect(await screen.findByText('Résultat de l’inspection')).toBeInTheDocument();
    expect(screen.queryByText('CR de réunion de clôture à signer')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('PDF du CR de clôture signé')).not.toBeInTheDocument();
  });

  it('signed but result not yet complete: waiting text, no upload action', async () => {
    vi.mocked(submitClosureMeetingSignedReport).mockResolvedValue({ signedReturned: true, resultCompleted: false });
    vi.mocked(fetchSiteInspectionBundle).mockResolvedValue(toSign({ preparedDocumentVersionId: 77, signedReturned: true, canSubmitSignedReturn: false }));
    show(awaiting);
    fireEvent.change(upload(), { target: { files: [pdf()] } });
    expect(await screen.findByText('Votre CR signé a bien été transmis. L’ANAC finalise le résultat de l’inspection.')).toBeInTheDocument();
    expect(screen.queryByLabelText('PDF du CR de clôture signé')).not.toBeInTheDocument();
  });

  it('shows the API French error and keeps the upload available', async () => {
    vi.mocked(submitClosureMeetingSignedReport).mockRejectedValue(new AxiosError('Conflict', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409, statusText: 'Conflict', headers: {}, config: { headers: new AxiosHeaders() },
      data: { code: 'RESULT_EVIDENCE_DOCUMENT_STALE', message: 'Le document a changé. Actualisez le dossier avant de réessayer.' },
    }));
    show(awaiting);
    fireEvent.change(upload(), { target: { files: [pdf()] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Le document a changé. Actualisez le dossier avant de réessayer.');
    expect(upload()).toBeEnabled();
  });

  it('no upload action when the signed return already exists', () => {
    show(toSign({ preparedDocumentVersionId: 77, signedReturned: true, canSubmitSignedReturn: false }));
    expect(screen.getByRole('button', { name: 'Télécharger le CR à signer' })).toBeInTheDocument();
    expect(screen.queryByText('Déposer le CR signé')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('PDF du CR de clôture signé')).not.toBeInTheDocument();
  });

  it('older payload without the signature state: download only, no upload', () => {
    show({ ...awaiting, closureMeetingCrSignature: undefined });
    expect(screen.getByRole('button', { name: 'Télécharger le CR à signer' })).toBeInTheDocument();
    expect(screen.queryByLabelText('PDF du CR de clôture signé')).not.toBeInTheDocument();
  });

  it('action copy is French and dedicated (never the M3/M4 signed meeting report)', () => {
    const copy = actionCopy({ id: 'inspection_closure_cr_signature:41:60', key: 'inspection_closure_cr_signature', requestId: 41, requestReference: 'DEM-41', phaseCode: 'M6', priority: 65, urgent: false, anchor: 'cr-cloture-m6', dueAt: null });
    expect(copy).toEqual({
      title: 'Compte rendu de clôture à signer',
      description: 'Le compte rendu de clôture de l’inspection est disponible. Signez-le puis déposez la version signée.',
      cta: 'Signer et déposer',
      phaseTitle: 'Action requise - Compte rendu de clôture à signer',
      phaseDescription: 'Le compte rendu de clôture de l’inspection est disponible. Signez-le puis déposez la version signée.',
      phaseCta: 'Signer et déposer',
    });
  });
});

/** ANO-13 parity (Portal) - a PAC can be submitted from a plain-HTTP origin,
 *  where crypto.randomUUID is undefined: the upload is followed by the PAC
 *  mutation with a UUID-v4 clientSubmissionId. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/render';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import type { ApplicantInspectionResultFile, ApplicantPacView, SiteInspectionBundle } from '../../../lib/api/requests.types';
import { uploadFile } from '../../../lib/uploads';
import { api } from '../../../lib/axios';
import { submitInspectionFncPac } from '../../../lib/api/requests.api';
import { SiteInspectionSection } from './SiteInspectionSection';

vi.mock('../../../lib/uploads', () => ({ uploadFile: vi.fn() }));
vi.mock('../../../lib/api/requests.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api/requests.api')>()),
  submitInspectionFncPac: vi.fn(),
  fetchSiteInspectionBundle: vi.fn(async () => bundle),
}));

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const file = (name: string, id: number): ApplicantInspectionResultFile => ({ fileUrl: `/api/files/${id}`, originalName: name, mimeType: 'application/pdf', sizeBytes: 120 });
type State = ApplicantPacView['pacState'];
function pac(fncId: number, pacState: State): ApplicantPacView {
  const submitted = pacState !== 'awaiting_submission';
  const currentSubmission = submitted ? {
    id: 100 + fncId, revisionNumber: 1, submittedAt: '2026-11-30T13:00:00Z',
    reviewDecision: pacState === 'accepted' || pacState === 'revision_requested' ? pacState : null,
    reviewReason: pacState === 'revision_requested' ? 'Préciser' : null,
    reviewedAt: pacState === 'submitted' ? null : '2026-11-30T14:00:00Z', file: file(`pac-${fncId}.pdf`, 500 + fncId),
  } : null;
  return { fncId, pacState, currentSubmission, submissionHistory: currentSubmission ? [currentSubmission] : [], submissionCount: submitted ? 1 : 0,
    canApplicantSubmitPac: pacState === 'awaiting_submission' || pacState === 'revision_requested', integrityBlocker: null };
}
function withStates(...states: State[]): SiteInspectionBundle {
  return {
    phase: { id: 6, status: 'open' }, payment: null, siteVisit: null, closureMeetingCrToSign: null,
    resultDossier: {
      completedAt: '2026-11-30T12:00:00Z', supervisionReport: file('supervision.pdf', 902), closureMeetingReport: file('cr.pdf', 905),
      fncs: states.map((state, index) => ({ id: 11 + index, businessReference: `FNC-${index + 1}`, description: 'Écart', file: file(`f${index}.pdf`, 910 + index), pac: pac(11 + index, state) })),
    },
  };
}
let bundle: SiteInspectionBundle;
const show = () => renderWithProviders(<SiteInspectionSection requestId={41} />, { seed: [[queryKeys.requests.phase(41, 'M6'), bundle]] });
const pdf = (name: string) => new File(['%PDF-1.4'], name, { type: 'application/pdf' });

describe('Portal PAC submission without a secure context', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/applicant/actions') return { data: [] };
      throw Error(`Unexpected GET ${url}`);
    });
    let asset = 700;
    vi.mocked(uploadFile).mockImplementation(async () => ({ uploadAssetId: ++asset }) as Awaited<ReturnType<typeof uploadFile>>);
    vi.mocked(submitInspectionFncPac).mockImplementation(async (fncId) => pac(fncId, 'submitted'));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('plain HTTP (no crypto.randomUUID): upload is followed by the PAC mutation with distinct UUID-v4 ids', async () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: <T extends ArrayBufferView | null>(array: T) => real.getRandomValues(array as Uint8Array) as unknown as T });
    bundle = withStates('awaiting_submission', 'revision_requested');
    show();
    fireEvent.change(screen.getByLabelText('PDF du PAC'), { target: { files: [pdf('pac-a.pdf')] } });
    await waitFor(() => expect(submitInspectionFncPac).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText('Nouvelle version du PAC'), { target: { files: [pdf('pac-b.pdf')] } });
    await waitFor(() => expect(submitInspectionFncPac).toHaveBeenCalledTimes(2));

    expect(uploadFile).toHaveBeenCalledTimes(2);
    const [first, second] = vi.mocked(submitInspectionFncPac).mock.calls;
    expect(first[0]).toBe(11);
    expect(first[1]).toMatchObject({ uploadAssetId: 701, expectedCurrentSubmissionId: null });
    expect(second[0]).toBe(12);
    expect(second[1]).toMatchObject({ uploadAssetId: 702, expectedCurrentSubmissionId: 112 });
    for (const [, command] of [first, second]) expect(command.clientSubmissionId).toMatch(UUID_V4);
    expect(first[1].clientSubmissionId).not.toBe(second[1].clientSubmissionId);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('secure context: the native randomUUID id is sent unchanged', async () => {
    const randomUUID = vi.fn(() => '0f1e2d3c-4b5a-4968-8776-655443322110');
    vi.stubGlobal('crypto', { randomUUID, getRandomValues: vi.fn() });
    bundle = withStates('awaiting_submission');
    show();
    fireEvent.change(screen.getByLabelText('PDF du PAC'), { target: { files: [pdf('pac.pdf')] } });
    await waitFor(() => expect(submitInspectionFncPac).toHaveBeenCalledTimes(1));
    expect(vi.mocked(submitInspectionFncPac).mock.calls[0][1].clientSubmissionId).toBe('0f1e2d3c-4b5a-4968-8776-655443322110');
    expect(randomUUID).toHaveBeenCalledTimes(1);
  });

  it('PAC states are unchanged: awaiting, submitted, revision requested, accepted', () => {
    bundle = withStates('awaiting_submission', 'submitted', 'revision_requested', 'accepted');
    show();
    const cards = screen.getAllByRole('article');
    expect(within(cards[0]).getByText('PAC requis')).toBeInTheDocument();
    expect(within(cards[0]).getByLabelText('PDF du PAC')).toBeInTheDocument();
    expect(within(cards[1]).getByText('PAC soumis, en attente d’examen')).toBeInTheDocument();
    expect(within(cards[1]).queryByLabelText(/^(PDF du PAC|Nouvelle version du PAC)$/)).not.toBeInTheDocument();
    expect(within(cards[2]).getByText('Révision demandée')).toBeInTheDocument();
    expect(within(cards[2]).getByLabelText('Nouvelle version du PAC')).toBeInTheDocument();
    expect(within(cards[3]).getByText('PAC accepté')).toBeInTheDocument();
    expect(within(cards[3]).queryByLabelText(/^(PDF du PAC|Nouvelle version du PAC)$/)).not.toBeInTheDocument();
  });
});

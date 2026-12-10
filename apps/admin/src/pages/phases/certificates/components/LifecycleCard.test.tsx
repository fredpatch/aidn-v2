/** ANO-08 - marking the certificate printed is a workflow state only: the
 *  generated copy stays consultable from the persisted document URL. The
 *  signed-return workflow and the later states are unchanged. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/render';
import { generateCertificateDocument } from '../../../../lib/api/certificates.api';
import type { CertificateView } from '../types';
import LifecycleCard from './LifecycleCard';

vi.mock('../../../../lib/api/certificates.api', () => ({
  updateCertificateFields: vi.fn(), overrideCertificateType: vi.fn(), generateCertificateDocument: vi.fn(),
  markPrinted: vi.fn(), markSigned: vi.fn(), markArchived: vi.fn(), notifyApplicant: vi.fn(), markCollected: vi.fn(),
  fetchCertificateBundle: vi.fn(), startDelivery: vi.fn(), uploadInvoice: vi.fn(), validatePayment: vi.fn(), rejectPayment: vi.fn(), uploadFile: vi.fn(),
}));
// The viewer itself fetches the file; only the URL it is given matters here.
vi.mock('../../../../components/documents/DocumentViewer', () => ({
  default: ({ file }: { file: { title: string; url: string } | null }) => (file ? <div role="dialog" aria-label={file.title} data-url={file.url} /> : null),
}));

const scope = { qualification: 'Q', qualificationEn: 'Q', limitations: 'Nil' };
const certificate = (over: Partial<CertificateView> = {}): CertificateView => ({
  id: 5, reference: 'CERT-1', certificateType: 'agreement', typeOverriddenBy: null, status: 'in_preparation',
  createdAt: '2026-12-01T09:00:00.000Z', printedAt: null, signedAt: null, signedFileUrl: null, currentDocumentUrl: null,
  archivedAt: null, notifiedAt: null, collectedAt: null,
  approvalReferenceNumber: null, authoritativeApprovalNumber: 'GA.5.3-01-2026', effectiveApprovalNumber: 'GA.5.3-01-2026', approvalNumberMismatch: null,
  expiresAt: null, initialIssueDate: null, currentIssueDate: null, dgFullNameOverride: null,
  scopeDetails: { aeronefs: scope, moteurs: scope, composants: scope, specialisee: scope },
  daysToDeliver: null, daysToCollect: null,
  ...over,
});
const PRINTED = { status: 'printed' as const, printedAt: '2026-12-05T10:00:00.000Z', currentDocumentUrl: '/api/files/42' };
const show = (over: Partial<CertificateView> = {}) =>
  renderWithProviders(<LifecycleCard requestId="10" certificate={certificate(over)} paymentValidated setActionError={vi.fn()} />);
const openGenerated = async (label: string) => {
  fireEvent.click(screen.getByRole('button', { name: label }));
  return screen.findByRole('dialog', { name: 'Certificat généré' });
};

describe('<LifecycleCard> generated certificate access (ANO-08)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('in_preparation: the generated document is consultable right after generation, and can be marked printed', async () => {
    vi.mocked(generateCertificateDocument).mockResolvedValue({ fileUrl: '/api/files/41' } as never);
    show();
    expect(screen.queryByRole('button', { name: 'Consulter le document généré' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Générer le certificat' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Consulter le document généré' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Marquer comme imprimé' })).toBeInTheDocument();
  });

  it('printed: the printed date and the generated certificate from the persisted URL stay available', async () => {
    show(PRINTED);
    expect(screen.getByText(/^Imprimé le/)).toBeInTheDocument();
    const viewer = await openGenerated('Consulter le certificat généré');
    expect(viewer).toHaveAttribute('data-url', '/api/files/42');
  });

  it('printed: the signed-return upload stays, and nothing regenerates or re-prints', () => {
    const { container } = show(PRINTED);
    expect(container.querySelector('input[type="file"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Enregistrer le certificat signé retourné' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Générer le certificat' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Marquer comme imprimé' })).not.toBeInTheDocument();
    expect(generateCertificateDocument).not.toHaveBeenCalled();
  });

  it('printed without a persisted document: no dangling link', () => {
    show({ ...PRINTED, currentDocumentUrl: null });
    expect(screen.queryByRole('button', { name: 'Consulter le certificat généré' })).not.toBeInTheDocument();
  });

  it.each(['signed', 'archived', 'notified', 'collected'] as const)('%s: only the signed return is offered, never the unsigned generated copy', (status) => {
    show({ ...PRINTED, status, signedAt: '2026-12-06T10:00:00.000Z', archivedAt: '2026-12-07T10:00:00.000Z', signedFileUrl: '/api/files/43' });
    expect(screen.getByRole('button', { name: 'Consulter le certificat signé retourné' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Consulter le (certificat|document) généré/ })).not.toBeInTheDocument();
  });
});

/** ANO-05 - the certificate agreement number on the M7 page: authoritative
 *  dossier number read-only, legacy manual entry, mismatch warning and gating. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/render';
import { updateCertificateFields } from '../../../../lib/api/certificates.api';
import type { CertificateView } from '../types';
import { certificateWorkflowSummary } from '../helpers';
import CertificateFieldsCard from './CertificateFieldsCard';
import LifecycleCard from './LifecycleCard';

vi.mock('../../../../lib/api/certificates.api', () => ({
  updateCertificateFields: vi.fn(), overrideCertificateType: vi.fn(), generateCertificateDocument: vi.fn(),
  markPrinted: vi.fn(), markSigned: vi.fn(), markArchived: vi.fn(), notifyApplicant: vi.fn(), markCollected: vi.fn(),
  fetchCertificateBundle: vi.fn(), startDelivery: vi.fn(), uploadInvoice: vi.fn(), validatePayment: vi.fn(), rejectPayment: vi.fn(), uploadFile: vi.fn(),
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
const mismatch = { approvalReferenceNumber: 'APP-OLD', approvalNumberMismatch: { storedApprovalReferenceNumber: 'APP-OLD', authoritativeApprovalNumber: 'GA.5.3-01-2026' } };
const WARNING = 'Le numéro enregistré sur le certificat diffère du numéro d’agrément validé pour ce dossier.';

describe('ANO-05 certificate agreement number (Admin)', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.mocked(updateCertificateFields).mockResolvedValue(undefined); });

  it('shows the authoritative number read-only with its source, and never sends it on save', async () => {
    renderWithProviders(<CertificateFieldsCard requestId="10" certificate={certificate()} setActionError={vi.fn()} />);
    const field = screen.getByLabelText('N° de référence de l\'agrément');
    expect(field).toHaveValue('GA.5.3-01-2026');
    expect(field).toHaveAttribute('readonly');
    expect(screen.getByText('Numéro validé lors de la constitution finale du dossier')).toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'AUTRE' } });
    expect(field).toHaveValue('GA.5.3-01-2026');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(updateCertificateFields).toHaveBeenCalledTimes(1));
    expect(vi.mocked(updateCertificateFields).mock.calls[0][1]).not.toHaveProperty('approvalReferenceNumber');
  });

  it('legacy dossier without a final team keeps the editable manual field', async () => {
    renderWithProviders(<CertificateFieldsCard requestId="10" certificate={certificate({ authoritativeApprovalNumber: null, effectiveApprovalNumber: 'MANUEL-1', approvalReferenceNumber: 'MANUEL-1' })} setActionError={vi.fn()} />);
    const field = screen.getByLabelText('N° de référence de l\'agrément');
    expect(field).not.toHaveAttribute('readonly');
    expect(field).toBeEnabled();
    expect(screen.queryByText('Numéro validé lors de la constitution finale du dossier')).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'MANUEL-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(updateCertificateFields).toHaveBeenCalledWith(5, expect.objectContaining({ approvalReferenceNumber: 'MANUEL-2' })));
  });

  it('legacy dossier with nothing entered does not send an empty number', async () => {
    renderWithProviders(<CertificateFieldsCard requestId="10" certificate={certificate({ authoritativeApprovalNumber: null, effectiveApprovalNumber: null })} setActionError={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(updateCertificateFields).toHaveBeenCalledTimes(1));
    expect(vi.mocked(updateCertificateFields).mock.calls[0][1]).not.toHaveProperty('approvalReferenceNumber');
  });

  it('a mismatch is shown with the stored value and offers an explicit alignment to the authoritative number', async () => {
    renderWithProviders(<CertificateFieldsCard requestId="10" certificate={certificate(mismatch)} setActionError={vi.fn()} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(WARNING);
    expect(alert).toHaveTextContent('APP-OLD');
    expect(updateCertificateFields).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Aligner le certificat sur le numéro validé' }));
    await waitFor(() => expect(updateCertificateFields).toHaveBeenCalledWith(5, { approvalReferenceNumber: 'GA.5.3-01-2026' }));
  });

  it('a printed certificate with a mismatch is reported but offers no change', () => {
    renderWithProviders(<CertificateFieldsCard requestId="10" certificate={certificate({ ...mismatch, status: 'printed' })} setActionError={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent(WARNING);
    expect(screen.queryByRole('button', { name: 'Aligner le certificat sur le numéro validé' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).not.toBeInTheDocument();
  });

  it('generation uses the authoritative number as filled, and a mismatch hides generation and printing', () => {
    const { unmount } = renderWithProviders(<LifecycleCard requestId="10" certificate={certificate()} paymentValidated setActionError={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Générer le certificat' })).toBeInTheDocument();
    unmount();
    renderWithProviders(<LifecycleCard requestId="10" certificate={certificate({ ...mismatch, currentDocumentUrl: '/api/files/9' })} paymentValidated setActionError={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Générer le certificat' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Marquer comme imprimé' })).not.toBeInTheDocument();
    expect(screen.getByText(/Alignez le numéro d’agrément/)).toBeInTheDocument();
  });

  it('the phase summary asks the DN to align a mismatch before anything else', () => {
    const summary = certificateWorkflowSummary({ phase: { id: 1, status: 'open', openedAt: '2026-12-01T00:00:00Z', closedAt: null }, payment: { id: 1, status: 'validated', invoiceFileUrl: '/api/files/1', proofFileUrl: '/api/files/2', validatedAt: '2026-12-01T00:00:00Z' } as never, certificate: certificate(mismatch) } as never);
    expect(summary.title).toBe('Numéro d’agrément à aligner');
    expect(summary.state).toBe('action_required');
  });
});

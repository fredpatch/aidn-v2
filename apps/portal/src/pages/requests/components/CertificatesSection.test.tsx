/** INSPECTION-V2H-H2C - Portal M7: the returned acceptance / approval letters
 *  and the DG-signed closure courrier are the only M7 downloads; the
 *  certificate is collected in person; the closure workflow stays internal. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { renderWithProviders } from '../../../test/render';
import { api } from '../../../lib/axios';
import type { CertificatesBundle } from '../../../lib/api/requests.types';
import { CertificatesSection } from './CertificatesSection';

const validatedPayment = {
  id: 1, status: 'validated', invoiceFileUrl: '/api/files/1', proofFileUrl: '/api/files/2', rejectionReason: null, rejectionAction: null,
};
function fixture(over: Partial<CertificatesBundle> = {}): CertificatesBundle {
  return {
    phase: { id: 7, status: 'open' },
    payment: validatedPayment as unknown as CertificatesBundle['payment'],
    certificate: { status: 'in_preparation', notifiedAt: null, collectedAt: null },
    approvalDocuments: [],
    closureDocument: null,
    ...over,
  };
}
const letter = (type: string, label: string, id: number) => ({
  type, label, finalizedAt: '2026-11-10T09:00:00.000Z', fileUrl: `/api/files/${id}`,
});

let bundle: CertificatesBundle | Error;
function renderSection() {
  return renderWithProviders(<CertificatesSection requestId={42} />);
}
beforeEach(() => {
  vi.restoreAllMocks();
  bundle = fixture();
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/certificates/by-request/42') {
      if (bundle instanceof Error) throw bundle;
      return { data: structuredClone(bundle) };
    }
    if (url === '/applicant/actions') return { data: [] };
    throw Error(`Unexpected GET ${url}`);
  });
});

describe('Portal M7 documents', () => {
  it('lists the finalized letters only: label, date, download - no applicability, reason, draft, review state or staff', async () => {
    bundle = fixture({
      approvalDocuments: [
        letter('responsible_manager_acceptance', 'Courrier d’acceptation du Dirigeant responsable', 81),
        letter('mpm_acceptance', 'Courrier d’acceptation du MPM', 82),
      ],
    });
    renderSection();
    const card = await screen.findByText('Documents d’acceptation et d’approbation');
    const section = card.closest('section, div[id]') as HTMLElement;
    const rows = within(document.body).getAllByRole('listitem');
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
      'Courrier d’acceptation du Dirigeant responsable',
      'Courrier d’acceptation du MPM',
    ]);
    for (const row of rows) {
      expect(within(row).getByText('10/11/2026')).toBeInTheDocument();
      expect(within(row).getByRole('button', { name: 'Télécharger' })).toBeInTheDocument();
    }
    expect(section).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Non applicable|applicabilit|Motif|brouillon|Document déposé|Requis|Courrier de clôture/i);
  });

  it('shows no documents section while nothing is returned (drafts and not-applicable rows never reach the Portal)', async () => {
    renderSection();
    expect(await screen.findByText('Statut du certificat')).toBeInTheDocument();
    expect(screen.queryByText('Documents d’acceptation et d’approbation')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Télécharger' })).toBeNull();
  });

  it('shows the signed closure courrier once returned, and never a draft before', async () => {
    bundle = fixture({
      certificate: { status: 'archived', notifiedAt: null, collectedAt: null },
      closureDocument: { label: 'Courrier de clôture de la phase de délivrance', returnedAt: '2026-11-12T09:00:00.000Z', fileUrl: '/api/files/90' },
    });
    renderSection();
    const row = await screen.findByRole('listitem', { name: 'Courrier de clôture signé' });
    expect(within(row).getByText('12/11/2026')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Télécharger' })).toBeInTheDocument();
    // Before the invitation the certificate stays « en préparation »: the closure workflow is not described.
    expect(screen.getAllByText('Certificat en préparation').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/circuit|DG|signature/);
  });

  it('never offers the certificate itself as a file', async () => {
    for (const status of ['in_preparation', 'notified', 'collected'] as const) {
      bundle = fixture({
        certificate: { status, notifiedAt: '2026-11-13T09:00:00.000Z', collectedAt: status === 'collected' ? '2026-11-14T09:00:00.000Z' : null },
        approvalDocuments: [letter('mpm_acceptance', 'Courrier d’acceptation du MPM', 82)],
      });
      const { unmount } = renderSection();
      await screen.findByText('Statut du certificat');
      expect(screen.queryByText(/Télécharger le certificat/)).toBeNull();
      expect(screen.getAllByRole('button', { name: 'Télécharger' })).toHaveLength(1);
      unmount();
    }
  });

  it('after the invitation: « Certificat prêt au retrait »', async () => {
    bundle = fixture({ certificate: { status: 'notified', notifiedAt: '2026-11-13T09:00:00.000Z', collectedAt: null } });
    renderSection();
    expect((await screen.findAllByText('Certificat prêt au retrait')).length).toBeGreaterThan(0);
  });

  it('ANO-09 after the handover, M7 still open: « Certificat retiré le … », never « terminé », no certificate file', async () => {
    bundle = fixture({
      certificate: { status: 'collected', notifiedAt: '2026-11-13T09:00:00.000Z', collectedAt: '2026-11-14T09:00:00.000Z' },
    });
    renderSection();
    expect(await screen.findByText(/Certificat retiré le 14\/11\/2026/)).toBeInTheDocument();
    expect(screen.getByText('Le certificat vous a été remis. L’ANAC finalise la clôture de la délivrance.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/workflow est terminé/);
    expect(screen.queryByRole('button', { name: 'Télécharger' })).toBeNull();
  });

  it('after the closure courrier signed return (M7 closed): « Certificat retiré le … » and the workflow reads finished', async () => {
    bundle = fixture({
      phase: { id: 7, status: 'closed' },
      certificate: { status: 'collected', notifiedAt: '2026-11-13T09:00:00.000Z', collectedAt: '2026-11-14T09:00:00.000Z' },
    });
    renderSection();
    expect(await screen.findByText(/Certificat retiré le 14\/11\/2026/)).toBeInTheDocument();
    expect(screen.getByText('Le certificat a été retiré et le workflow est terminé.')).toBeInTheDocument();
  });

  it('a foreign dossier (refused by the API) shows no document', async () => {
    bundle = new AxiosError('Forbidden', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 403, statusText: 'Forbidden', headers: {}, config: { headers: new AxiosHeaders() }, data: { code: 'FORBIDDEN' },
    });
    renderSection();
    await waitFor(() => expect(vi.mocked(api.get)).toHaveBeenCalledWith('/certificates/by-request/42'));
    await waitFor(() => expect(screen.queryByText('Statut du certificat')).toBeNull());
    expect(screen.queryByText('Documents d’acceptation et d’approbation')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Télécharger' })).toBeNull();
  });
});

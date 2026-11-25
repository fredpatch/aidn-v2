import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { api } from '../../lib/axios';
import { queryKeys } from '../../lib/react-query/queryKeys';
import { finance } from '../../test/financeFixtures';
import { renderWithProviders } from '../../test/render';
import S5PaymentsPage from './S5PaymentsPage';

vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { roles: ['s5_agent'] } }) }));
const current = finance({ id: 'M6:13', phaseCode: 'M6', phaseId: 13, requestId: 13, requestReference: 'C3-PLAN-FINANCE' });
const empty = { items: [], counts: { invoice_to_send: 0, proof_to_validate: 0, awaiting_applicant: 0, done: 0, inactive: 0 } };
const eligible = { items: [current], counts: { ...empty.counts, invoice_to_send: 1 } };

describe('M6 Finance uses the server queue, including stale invoice views', () => {
  it('follows server removal/restoration when current plan confirmation changes', async () => {
    const { queryClient } = renderWithProviders(<S5PaymentsPage />, { route: '/paiements-s5', seed: [[queryKeys.payments.financeQueue(), empty]] });
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    act(() => queryClient.setQueryData(queryKeys.payments.financeQueue(), eligible));
    expect(await screen.findByRole('option', { name: /C3-PLAN-FINANCE/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Joindre la facture transmise/ })).toBeInTheDocument();
    act(() => queryClient.setQueryData(queryKeys.payments.financeQueue(), empty));
    await waitFor(() => expect(screen.queryByRole('option')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Joindre la facture transmise/ })).not.toBeInTheDocument();
    act(() => queryClient.setQueryData(queryKeys.payments.financeQueue(), eligible));
    expect(await screen.findByRole('button', { name: /Joindre la facture transmise/ })).toBeInTheDocument();
  });
  it('closes the stale M6 invoice dialog and reloads the server queue on plan conflict', async () => {
    const user = userEvent.setup();
    const post = vi.spyOn(api, 'post').mockImplementation(async url => {
      if (url === '/uploads') return { data: { uploadAssetId: 77 } };
      throw new AxiosError('Conflict', 'ERR_BAD_REQUEST', undefined, undefined, { status: 409, statusText: 'Conflict', headers: {}, config: { headers: new AxiosHeaders() }, data: { code: 'AUDIT_PLAN_CONFIRMATION_REQUIRED', message: 'Une nouvelle confirmation du plan est nécessaire.' } });
    });
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: empty });
    renderWithProviders(<S5PaymentsPage />, { route: '/paiements-s5', seed: [[queryKeys.payments.financeQueue(), eligible]] });
    await user.click(await screen.findByRole('button', { name: /Joindre la facture transmise/ }));
    const input = screen.getByLabelText('Facture transmise au postulant');
    await user.upload(input, new File(['%PDF-1.4'], 'invoice.pdf', { type: 'application/pdf' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/site-inspection/phases/13/invoice', { uploadAssetId: 77 }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(/nouvelle confirmation du plan/)).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/payments/finance-queue');
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });
});

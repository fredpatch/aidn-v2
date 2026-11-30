import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../../test/render';
import { api } from '../../../../lib/axios';
import AuditPlanCard from './AuditPlanCard';
import type { SiteInspectionBundle, AuditPlanView } from '../types';

const plan: AuditPlanView = { planId: 29, versionNumber: 2, documentVersionId: 42, documentAddress: '/api/files/abc', plannedStartAt: '2026-12-02T08:30:00Z', plannedEndAt: null, location: 'Hangar A', scope: 'Inspection des équipements', assignedInspectorId: 7, uploadedBy: 1, uploadedAt: '2026-11-25T10:00:00Z', applicantStatus: 'pending_response', applicantComment: null, respondedByApplicantId: null, respondedAt: null, supersededAt: null, siteVisitId: null };
const base: SiteInspectionBundle = { phase: { id: 8, status: 'open', openedAt: '', closedAt: null }, payment: null, siteVisit: null, inspection: null, currentAuditPlan: null, planningStage: 'plan_required', capabilities: { canUploadPlan: true, canConfirmPlan: false, canRequestRevision: false, canSendInvoice: false } };
function show(over: Partial<SiteInspectionBundle> = {}, canManagePlan = true) {
  return renderWithProviders(<AuditPlanCard bundle={{ ...base, ...over }} requestId="20" canManagePlan={canManagePlan} />, { seed: [[['site-inspection', 'primary-reference-candidates', '20'], [{ id: 7, fullName: 'Inspectrice Martin', employeeCode: 'I7' }]]] });
}
afterEach(() => vi.restoreAllMocks());

describe('Admin validated audit-plan transmission', () => {
  it('shows six labelled fields and immediate transmission without internal authoring controls', async () => {
    show();
    expect(screen.queryByRole('option', { name: /R3/ })).not.toBeInTheDocument();
    const opener = screen.getByRole('button', { name: 'Téléverser le plan validé' });
    await userEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Téléverser le plan d’audit validé' });
    for (const label of ['Document PDF', 'Date de début', 'Date de fin (optionnelle)', 'Lieu', 'Périmètre', 'Référent du créneau']) expect(within(dialog).getByLabelText(label)).toBeInTheDocument();
    expect(within(dialog).getByText('Le document téléversé sera immédiatement disponible pour le postulant.')).toBeInTheDocument();
    expect(within(dialog).getByText('Téléversez le plan d’audit déjà validé en interne avant sa transmission au postulant.')).toBeInTheDocument();
    expect(within(dialog).queryByText(/Créer le plan|Publier|Faire approuver|Brouillon/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    expect(opener).toHaveFocus();
  });
  it('shows transmitted version, tracking metadata, inspector and pending response', () => {
    show({ currentAuditPlan: plan, planningStage: 'awaiting_applicant_response' });
    for (const text of ['Plan transmis au postulant', 'En attente de réponse', 'Version 2', 'Hangar A', 'Inspection des équipements', 'Inspectrice Martin']) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Téléverser une nouvelle version' })).toBeInTheDocument();
  });
  it('shows exact revision reason and compact collapsed history', () => {
    const comment = 'Prévoir 2 jours.\nMerci de préciser le hangar.';
    show({ currentAuditPlan: { ...plan, applicantStatus: 'revision_requested', applicantComment: comment }, auditPlanHistory: [{ ...plan, planId: 3, versionNumber: 1, applicantStatus: 'revision_requested', applicantComment: 'Premier motif exact' }] });
    expect(screen.getByText('Révision demandée par le postulant')).toBeInTheDocument();
    expect(screen.getByText((_c, element) => element?.textContent === comment)).toBeInTheDocument();
    expect(screen.getByText('Premier motif exact', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Versions précédentes (1)').parentElement).not.toHaveAttribute('open');
  });
  it('shows confirmation with server timestamp and available billing without Finance action', () => {
    show({ currentAuditPlan: { ...plan, applicantStatus: 'confirmed', respondedAt: '2026-11-25T11:24:00Z' }, planningStage: 'invoice_available' });
    expect(screen.getByText('Plan confirmé par le postulant')).toBeInTheDocument();
    expect(screen.getByText(/Confirmé le/)).toHaveTextContent('25/11/2026');
    expect(screen.getByText('Facturation disponible')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /facture/i })).not.toBeInTheDocument();
  });
  it('freezes transmission according to server capability once invoice progression exists', () => {
    show({ currentAuditPlan: { ...plan, applicantStatus: 'confirmed' }, planningStage: 'awaiting_payment', capabilities: { ...base.capabilities!, canUploadPlan: false } });
    expect(screen.getByText('Facturation engagée')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Téléverser/ })).not.toBeInTheDocument();
  });
  it.each(['Finance', 'inspection', 'unauthorized'])('%s gets no upload control even if stale capability says true', () => {
    show({}, false);
    expect(screen.queryByRole('button', { name: /Téléverser/ })).not.toBeInTheDocument();
  });
  it('posts the pinned expected plan and all metadata through shared PDF intake', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: [{ id: 7, fullName: 'Inspector' }] });
    const post = vi.spyOn(api, 'post').mockResolvedValueOnce({ data: { uploadAssetId: 51 } }).mockResolvedValueOnce({ data: plan });
    show({ currentAuditPlan: plan });
    await userEvent.click(screen.getByRole('button', { name: 'Téléverser une nouvelle version' }));
    await userEvent.upload(screen.getByLabelText('Document PDF'), new File(['%PDF-1.4'], 'validated.pdf', { type: 'application/pdf' }));
    const start = screen.getByLabelText('Date de début');
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.change(start, { target: { value: '2026-12-03T10:00' } });
    await userEvent.type(screen.getByLabelText('Lieu'), 'Hangar B');
    await userEvent.type(screen.getByLabelText('Périmètre'), 'Périmètre revu');
    await userEvent.selectOptions(screen.getByLabelText('Référent du créneau'), '7');
    await userEvent.click(screen.getByRole('button', { name: 'Téléverser le plan d’audit validé' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    await waitFor(() => expect(post).toHaveBeenCalledWith('/site-inspection/phases/8/audit-plans', { uploadAssetId: 51, expectedCurrentPlanId: 29, plannedStartAt: new Date('2026-12-03T10:00').toISOString(), plannedEndAt: null, location: 'Hangar B', scope: 'Périmètre revu', assignedInspectorId: 7 }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

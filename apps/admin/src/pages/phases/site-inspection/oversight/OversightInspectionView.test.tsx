/** INSPECTION-V2G-G2 - FB-25 dossier drill-down: the `oversight` audience
 *  chosen by the server is rendered read-only, before any role branch. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { api } from '../../../../lib/axios';
import type { InspectionOversightBundle } from '../../../../lib/api/site-inspection.types';
import { renderWithProviders } from '../../../../test/render';
import SiteInspectionPhasePage from '../SiteInspectionPhasePage';

const state = vi.hoisted(() => ({ roles: ['r3_agent'] as string[], bundle: {} as unknown }));
vi.mock('../../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { roles: state.roles } }) }));
vi.mock('../../components/DossierReadOnly', () => ({ useDossierState: () => null, useDossierReadOnly: () => false, ClosedDossierBanner: () => null, ClosedDossierNote: () => null, DossierStateValue: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('../../components/PhaseDossierContext', () => ({ PhaseDossierContext: () => null }));
vi.mock('../hooks/useSiteInspectionBundle', () => ({ useSiteInspectionBundle: () => ({ bundle: state.bundle, loading: false, error: null, startPhase: () => { throw new Error('never'); }, startingPhase: false }) }));

const file = (id: number) => ({ fileUrl: `/api/files/${id}`, originalName: `doc-${id}.pdf`, sizeBytes: 100 });
function oversight(over: Partial<InspectionOversightBundle> = {}): InspectionOversightBundle {
  return {
    audience: 'oversight', requestId: 9, requestReference: 'DEM-G2-09', organisationName: 'Org 9', applicantName: 'Postulant 9', requestType: 'issuance',
    managed: true, dossierClosed: false, stage: 'pac_in_progress', stepSince: '2026-11-28T09:00:00.000Z',
    phase: { status: 'open', openedAt: '2026-11-01T09:00:00.000Z', closedAt: null }, payment: { milestone: 'validated' },
    performedAt: '2026-11-20T09:00:00.000Z', resultCompletedAt: '2026-11-22T09:00:00.000Z', fncCount: 3,
    pac: { accepted: 1, awaitingReview: 1, revisionRequested: 1, awaitingSubmission: 0, allRequiredAccepted: false },
    m7: { opened: false, openedAt: null }, legacyOpinionRecordedAt: null, teamMemberNames: ['Agent A', 'Agent B'],
    auditPlan: { state: 'confirmed', versionNumber: 2, plannedStartAt: '2026-11-20T09:00:00.000Z', plannedEndAt: null, location: 'Hangar 3', scope: 'Périmètre', sentAt: '2026-11-02T09:00:00.000Z', respondedAt: '2026-11-03T09:00:00.000Z', revisionReason: null, document: file(1) },
    visit: { scheduledAt: '2026-11-20T09:00:00.000Z', status: 'held', location: 'Hangar 3' },
    result: {
      completedAt: '2026-11-22T09:00:00.000Z', supervisionReport: file(2),
      fncs: [
        { reference: 'FNC-1', description: 'Écart 1', document: file(3), pac: { state: 'accepted', acceptedAt: '2026-11-26T09:00:00.000Z', submissions: [{ revisionNumber: 1, submittedAt: '2026-11-24T09:00:00.000Z', decision: 'accepted', reviewedAt: '2026-11-26T09:00:00.000Z', revisionReason: null, document: file(4) }] } },
        { reference: 'FNC-2', description: 'Écart 2', document: file(5), pac: { state: 'revision_requested', acceptedAt: null, submissions: [{ revisionNumber: 1, submittedAt: '2026-11-24T09:00:00.000Z', decision: 'revision_requested', reviewedAt: '2026-11-25T09:00:00.000Z', revisionReason: 'Préciser le délai', document: file(6) }] } },
        { reference: 'FNC-3', description: 'Écart 3', document: null, pac: { state: 'submitted', acceptedAt: null, submissions: [{ revisionNumber: 1, submittedAt: '2026-11-27T09:00:00.000Z', decision: null, reviewedAt: null, revisionReason: null, document: file(7) }] } },
      ],
      closureMeetingCr: { finalized: true, document: file(8) },
    },
    closure: { state: 'not_ready', circuitStatus: null, depositedAt: null, sentToDgAt: null, signedAt: null, officialCourrier: null, signedCourrier: null, cancelledAttempts: [] },
    activity: [{ at: '2026-11-25T09:00:00.000Z', label: 'PAC examiné', actorName: 'Agent A' }, { at: '2026-11-10T09:00:00.000Z', label: 'Paiement validé', actorName: null }],
    capabilities: { canReviewPac: false, canDeposit: false },
    ...over,
  };
}
function show(bundle: unknown, roles = ['r3_agent']) {
  state.roles = roles;
  state.bundle = bundle;
  vi.spyOn(api, 'get').mockResolvedValue({ data: [] });
  return renderWithProviders(<SiteInspectionPhasePage />, { route: '/demandes/9/demonstration-inspection' });
}
const FORBIDDEN_ACTIONS = /Marquer comme|Enregistrer|Créer|Modifier|Accepter|Demander une révision|Annuler|Déposer le|Envoyer|Ouvrir M7|Téléverser|Remplacer|Ajouter|Importer|Soumettre/;

afterEach(() => vi.restoreAllMocks());

describe('oversight dossier drill-down', () => {
  it('renders the read-only sections from the server whitelist, whatever the role', () => {
    for (const roles of [['r3_agent'], ['SU'], ['r3_agent', 'dn_agent']]) {
      const view = show(oversight(), roles);
      expect(document.querySelector('[data-audience="oversight"]')).not.toBeNull();
      for (const title of ['Résumé de la phase', 'Plan d’audit', 'Visite / inspection', 'Étape de paiement', 'Résultat d’inspection', 'Rapport de supervision', 'Non-conformités et PAC', 'CR de réunion de clôture', 'Courrier de clôture M6', 'Équipe en charge du dossier', 'Historique M6']) {
        expect(screen.getByRole('region', { name: title })).toBeInTheDocument();
      }
      view.unmount();
    }
  });

  it('mounts no mutation control and no upload input; only navigation and document links', () => {
    show(oversight());
    expect(document.querySelector('input, textarea, select, form')).toBeNull();
    const buttons = screen.getAllByRole('button').map(button => button.textContent ?? '');
    for (const label of buttons) expect(label).not.toMatch(FORBIDDEN_ACTIONS);
    expect(buttons.filter(label => !label.startsWith('Télécharger') && !label.startsWith('Courrier') && !label.startsWith('<-'))).toEqual([]);
  });

  it('PAC per FNC: states, history, revision reason, accepted date; no reviewer identity', () => {
    show(oversight());
    const fnc2 = screen.getByRole('listitem', { name: 'Non-conformité FNC-2' });
    expect(within(fnc2).getByText('Révision demandée')).toBeInTheDocument();
    expect(within(fnc2).getByText('Motif : Préciser le délai')).toBeInTheDocument();
    expect(within(screen.getByRole('listitem', { name: 'Non-conformité FNC-1' })).getByText('Accepté le')).toBeInTheDocument();
    expect(within(screen.getByRole('listitem', { name: 'Non-conformité FNC-3' })).getByText('En attente de validation')).toBeInTheDocument();
    expect(within(screen.getByRole('listitem', { name: 'Non-conformité FNC-3' })).getByText('Document indisponible')).toBeInTheDocument();
    expect(screen.getByText(/PAC acceptés : 1 \/ 3/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/reviewedBy|examiné par|Examinateur/);
  });

  it('payment milestone only; no Finance file, prepared CR or internal identifier', () => {
    show(oversight());
    expect(within(screen.getByRole('region', { name: 'Étape de paiement' })).getByText('Paiement validé')).toBeInTheDocument();
    expect(screen.queryByText(/Facture|Preuve de paiement|Consulter la facture/)).not.toBeInTheDocument();
    expect(screen.queryByText(/CR transmis|CR préparé/)).not.toBeInTheDocument();
    expect(screen.getByText('Télécharger le CR signé')).toBeInTheDocument();
    // History: label and display name; Finance events carry no name.
    const history = screen.getByRole('region', { name: 'Historique M6' });
    expect(within(history).getByText('Agent A', { exact: false })).toBeInTheDocument();
    expect(within(history).getByText('Paiement validé').textContent).toBe('Paiement validé');
    expect(document.body.textContent).not.toMatch(/documentVersionId|assetId|INSPECTION_|PAC_/);
  });

  it('FB-24: official courrier while in signature, signed courrier once closed, cancelled attempts without files, M7 badge', () => {
    const view = show(oversight({ stage: 'closure_in_signature', closure: { state: 'awaiting_dg_signature', circuitStatus: 'in_signature_circuit', depositedAt: '2026-11-28T09:00:00.000Z', sentToDgAt: '2026-11-29T09:00:00.000Z', signedAt: null, officialCourrier: file(10), signedCourrier: null, cancelledAttempts: [{ depositedAt: '2026-11-20T09:00:00.000Z', cancelledAt: '2026-11-21T09:00:00.000Z' }] } }));
    const closure = screen.getByRole('region', { name: 'Courrier de clôture M6' });
    expect(within(closure).getByText('En signature DG')).toBeInTheDocument();
    expect(within(closure).getByText('Courrier de clôture déposé')).toBeInTheDocument();
    expect(within(closure).queryByText('Courrier de clôture signé par le DG')).not.toBeInTheDocument();
    expect(within(closure).getByText(/Tentative annulée le/)).toBeInTheDocument();
    expect(within(closure).getAllByRole('button')).toHaveLength(1);
    view.unmount();
    show(oversight({ stage: 'closed', phase: { status: 'closed', openedAt: '2026-11-01T09:00:00.000Z', closedAt: '2026-11-30T09:00:00.000Z' }, m7: { opened: true, openedAt: '2026-12-01T09:00:00.000Z' }, closure: { state: 'closed', circuitStatus: 'signed_returned', depositedAt: '2026-11-28T09:00:00.000Z', sentToDgAt: '2026-11-29T09:00:00.000Z', signedAt: '2026-11-30T09:00:00.000Z', officialCourrier: file(10), signedCourrier: file(11), cancelledAttempts: [] } }));
    expect(screen.getByText('Courrier signé reçu - Phase M6 clôturée')).toBeInTheDocument();
    expect(screen.getByText('Courrier de clôture signé par le DG')).toBeInTheDocument();
    expect(screen.getByText(/M7 ouverte le/)).toBeInTheDocument();
  });

  it('anomaly uses the safe wording, never a diagnostic code', () => {
    show(oversight({ stage: 'anomaly', closure: { state: 'anomaly', circuitStatus: null, depositedAt: null, sentToDgAt: null, signedAt: null, officialCourrier: null, signedCourrier: null, cancelledAttempts: [] } }));
    expect(screen.getAllByText('Anomalie de clôture - à signaler à la DN').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/trusted_closure|m6_closed|anomalies/);
  });

  it('legacy dossier: historical data only, no invented plan / FNC / PAC / FB-24 / Finance link', () => {
    show(oversight({ stage: 'legacy', managed: false, auditPlan: null, result: null, closure: null, pac: null, fncCount: 0, teamMemberNames: [], legacyOpinionRecordedAt: '2026-10-01T09:00:00.000Z', visit: { scheduledAt: '2026-09-20T09:00:00.000Z', status: 'held', location: 'Site' }, activity: [] }));
    expect(screen.getByText('Inspection historique')).toBeInTheDocument();
    expect(screen.getByText(/Enregistré le/)).toBeInTheDocument();
    for (const title of ['Plan d’audit', 'Résultat d’inspection', 'Non-conformités et PAC', 'Courrier de clôture M6']) {
      expect(screen.queryByRole('region', { name: title })).not.toBeInTheDocument();
    }
    expect(screen.queryByText(/Facture|Preuve/)).not.toBeInTheDocument();
  });

  it('the legacy assigned agent keeps its own legacy card path, without Finance file links', () => {
    show({ phase: { id: 4, status: 'open', openedAt: '2026-09-01T09:00:00.000Z', closedAt: null },
      payment: { id: 1, status: 'validated', invoiceFileUrl: '/api/files/90', invoiceUploadedAt: null, proofFileUrl: '/api/files/91', proofUploadedAt: null, validatedAt: null, rejectionReason: null, rejectionAction: null },
      siteVisit: { id: 2, r3AgentId: 5, status: 'scheduled', scheduledAt: '2026-12-10T09:00:00.000Z', location: 'Site' }, inspection: null });
    expect(document.querySelector('[data-audience="oversight"]')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Avis d’inspection - Inspection sur site' })).toBeInTheDocument();
    expect(screen.queryByText(/Facture|Preuve de paiement/)).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toMatch(/api\/files\/9[01]/);
  });
});

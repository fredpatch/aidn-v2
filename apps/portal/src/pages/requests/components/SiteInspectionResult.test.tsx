import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../test/render';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import type { ApplicantInspectionResultFile, SiteInspectionBundle } from '../../../lib/api/requests.types';
import { SiteInspectionSection } from './SiteInspectionSection';

const file = (name: string, id: number): ApplicantInspectionResultFile => ({
  fileUrl: `/api/files/${id}`,
  originalName: name,
  mimeType: 'application/pdf',
  sizeBytes: 120,
});

const base: SiteInspectionBundle = {
  phase: { id: 6, status: 'open' }, payment: null, siteVisit: null,
  closureMeetingCrToSign: null, resultDossier: null,
};

function show(bundle: SiteInspectionBundle) {
  return renderWithProviders(<SiteInspectionSection requestId={41} />, {
    seed: [[queryKeys.requests.phase(41, 'M6'), bundle]],
  });
}

describe('applicant inspection result publication', () => {
  it('shows only the prepared closure CR while the package is incomplete', () => {
    show({ ...base, closureMeetingCrToSign: file('cr-a-signer.pdf', 901) });
    expect(screen.getByText('CR de réunion de clôture à signer')).toBeInTheDocument();
    expect(screen.getByText(/Veuillez signer le document transmis/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger le CR à signer' })).toBeInTheDocument();
    expect(screen.queryByText('Résultat de l’inspection')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Envoyer|Déposer|Retourner/ })).not.toBeInTheDocument();
  });

  it('publishes two independent FNCs and the final documents only after completion', () => {
    show({
      ...base,
      resultDossier: {
        completedAt: '2026-11-30T12:00:00Z', supervisionReport: file('supervision.pdf', 902),
        fncs: [
          { id: 11, businessReference: 'FNC-A', description: 'Écart A', file: file('fnc-a.pdf', 903) },
          { id: 12, businessReference: 'FNC-B', description: 'Écart B', file: file('fnc-b.pdf', 904) },
        ],
        closureMeetingReport: file('cr-final-signe.pdf', 905),
      },
    });
    expect(screen.getByText('Résultat de l’inspection')).toBeInTheDocument();
    expect(screen.getByText('FNC-A')).toBeInTheDocument();
    expect(screen.getByText('FNC-B')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger le PDF FNC 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger le PDF FNC 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger le CR final signé' })).toBeInTheDocument();
    expect(screen.queryByText(/phase terminée/i)).not.toBeInTheDocument();
    expect(screen.queryByText('CR de réunion de clôture à signer')).not.toBeInTheDocument();
  });

  it('states the valid zero-FNC result without inventing a record', () => {
    show({
      ...base,
      resultDossier: {
        completedAt: '2026-11-30T12:00:00Z', supervisionReport: file('supervision.pdf', 902),
        fncs: [], closureMeetingReport: file('cr-final-signe.pdf', 905),
      },
    });
    expect(screen.getByText('0 FNC : Aucune non-conformité relevée')).toBeInTheDocument();
    expect(screen.queryByText(/néant/i)).not.toBeInTheDocument();
  });

  it('renders pending, revision-requested and accepted PAC states per FNC without review controls', () => {
    const pac = (fncId: number, pacState: 'submitted' | 'revision_requested' | 'accepted', revision: number, reason: string | null = null) => {
      const currentSubmission = { id: 100 + fncId, revisionNumber: revision, submittedAt: '2026-11-30T13:00:00Z', reviewDecision: pacState === 'submitted' ? null : pacState, reviewReason: reason, reviewedAt: pacState === 'submitted' ? null : '2026-11-30T14:00:00Z', file: file(`pac-${fncId}.pdf`, 950 + fncId) };
      return { fncId, pacState, submissionCount: revision, canApplicantSubmitPac: pacState === 'revision_requested', integrityBlocker: null, currentSubmission, submissionHistory: [currentSubmission] };
    };
    show({ ...base, resultDossier: { completedAt: '2026-11-30T12:00:00Z', supervisionReport: file('supervision.pdf', 902), closureMeetingReport: file('cr.pdf', 905), fncs: [
      { id: 11, businessReference: 'A', description: 'A', file: file('a.pdf', 911), pac: pac(11, 'submitted', 1) },
      { id: 12, businessReference: 'B', description: 'B', file: file('b.pdf', 912), pac: pac(12, 'revision_requested', 1, 'Préciser les délais') },
      { id: 13, businessReference: 'C', description: 'C', file: file('c.pdf', 913), pac: pac(13, 'accepted', 2) },
    ] } });
    expect(screen.getByText('PAC soumis, en attente d’examen')).toBeInTheDocument();
    expect(screen.getByText('Révision demandée')).toBeInTheDocument();
    expect(screen.getByText('Motif: Préciser les délais')).toBeInTheDocument();
    expect(screen.getByText('PAC accepté')).toBeInTheDocument();
    expect(screen.getByText('Examen en attente')).toBeInTheDocument();
    expect(screen.getByText(/Révision demandée le/)).toBeInTheDocument();
    expect(screen.getByText(/Acceptée le/)).toBeInTheDocument();
    expect(screen.getByLabelText('Nouvelle version du PAC')).toBeInTheDocument();
    expect(screen.queryByText('Accepter le PAC')).not.toBeInTheDocument();
  });

  it('FB-24: in progress shows no document; closed publishes only the DG-signed courrier', () => {
    const dossier = { completedAt: '2026-11-30T12:00:00Z', supervisionReport: file('supervision.pdf', 902), fncs: [], closureMeetingReport: file('cr-final-signe.pdf', 905) };
    const pending = show({ ...base, resultDossier: dossier, closureCourrier: { state: 'in_progress' } });
    expect(screen.getByText('Clôture en cours')).toBeInTheDocument();
    expect(screen.queryByText('Courrier de clôture signé')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /courrier de clôture/i })).not.toBeInTheDocument();
    expect(screen.getByText(/La phase demeure en cours/)).toBeInTheDocument();
    pending.unmount();

    show({ ...base, phase: { id: 6, status: 'closed' }, resultDossier: dossier, closureCourrier: { state: 'closed', closedAt: '2026-12-03T10:00:00Z', signedCourrier: file('courrier-signe.pdf', 990) } });
    expect(screen.getByText('Courrier de clôture signé')).toBeInTheDocument();
    expect(screen.getByText('Phase clôturée')).toBeInTheDocument();
    expect(screen.getByText(/Clôturée le 03\/12\/2026/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger le courrier de clôture signé' })).toBeInTheDocument();
    expect(screen.getByText(/La phase est clôturée/)).toBeInTheDocument();
    expect(screen.queryByText('Clôture en cours')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/courrier/i)).not.toBeInTheDocument();
  });
});

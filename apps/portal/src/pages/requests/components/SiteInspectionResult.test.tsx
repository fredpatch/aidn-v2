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
});

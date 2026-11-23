import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../../../test/render';
import FormalDnCircuitCard from './FormalDnCircuitCard';

describe('Formal Director DN context', () => {
  it('does not imply completion from DG return alone or a missing historical circuit', () => {
    renderWithProviders(<FormalDnCircuitCard circuit={null} dgReturned verifiedReturn={false} />);
    expect(screen.getByText('À transmettre au Directeur DN')).toBeInTheDocument();
    expect(screen.queryByText('Annotation du Directeur DN reçue')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
  it('shows actual DN return evidence after verification', () => {
    renderWithProviders(<FormalDnCircuitCard dgReturned verifiedReturn circuit={{ id: 9, status: 'pending_review', fileUrl: '/api/files/73', signedAt: null, dnAgentId: null, currentVersionUploadedAt: null, versionCount: 2, hasPreviousVersions: true }} />);
    expect(screen.getByText('Annotation du Directeur DN reçue')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Consulter le document du circuit DN' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger le document du circuit DN' })).toBeInTheDocument();
  });
});

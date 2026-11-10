import { describe, it, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { ApplicantAction } from '@aidn/shared';
import { renderWithProviders } from '../../test/render';
import { queryKeys } from '../../lib/react-query/queryKeys';
import DashboardPage from './DashboardPage';

vi.mock('../../hooks/useApplicantAuth', () => ({
  useApplicantAuth: () => ({ applicant: { fullName: 'Jean Test', email: 'jean@example.test' } }),
}));
const action = (key: ApplicantAction['key'], anchor: string): ApplicantAction => ({
  id: `${key}:42:10`,
  key,
  requestId: 42,
  requestReference: 'DEM-M3',
  phaseCode: 'M3',
  priority: 10,
  urgent: false,
  anchor,
  dueAt: null,
});
describe('PRELIM-V2C dashboard external actions', () => {
  it.each(['orientation', 'preliminary'])(
    'keeps %s meeting labels and action links external',
    (meetingType) => {
      renderWithProviders(<DashboardPage />, {
        seed: [
          [queryKeys.requests.mine(), []],
          [
            queryKeys.requests.actions(),
            [
              action('meeting_confirmation', 'rendez-vous-10'),
              action('signed_meeting_report', 'compte-rendu-10'),
              action('preliminary_declaration', 'declaration'),
            ],
          ],
          [
            queryKeys.meetings.mine(),
            [
              {
                id: 10,
                meetingType,
                status: 'scheduled',
                confirmationStatus: 'confirmed',
                scheduledAt: '2035-12-10T10:00:00Z',
                location: 'ANAC',
                phaseCode: 'M3',
                requestId: 42,
                requestReference: 'DEM-M3',
                requestType: 'issuance',
                actions: [],
                ticketAvailable: true,
                crDocumentUrl: null,
                signedCrDocumentUrl: null,
                canSubmitSignedReport: false,
              },
            ],
          ],
        ],
      });
      const actions = screen.getByRole('region', { name: 'Actions requises' });
      expect(within(actions).getByText('Rendez-vous à confirmer')).toBeInTheDocument();
      expect(within(actions).getByText('Compte rendu à signer')).toBeInTheDocument();
      expect(within(actions).getByText('Déclaration à déposer')).toBeInTheDocument();
      expect(
        within(actions)
          .getAllByRole('link')
          .map((a) => a.getAttribute('href'))
      ).toEqual([
        '/dossiers/42#rendez-vous-10',
        '/dossiers/42#compte-rendu-10',
        '/dossiers/42#declaration',
      ]);
      expect(screen.getByRole('region', { name: 'Prochaine réunion' })).toHaveTextContent(
        meetingType === 'orientation' ? 'Réunion d’orientation' : 'Réunion préliminaire finale'
      );
      expect(document.body.textContent).not.toMatch(
        /consultation CI|Directeur DN|Decision juridique|équipe officielle|second DG|readiness/i
      );
    }
  );
});

import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';
import { api } from '../../../lib/axios';
import { notify } from '../../../lib/notify';
import { PreliminaryPhaseSection } from './PreliminaryPhaseSection';
import { ReadOnlyProvider } from '../../../components/request/ReadOnlyContext';

const AT = '2026-11-20T10:00:00Z';
function meeting(id: number, meetingType = 'orientation') {
  return {
    id,
    meetingType,
    scheduledAt: AT,
    location: meetingType === 'orientation' ? 'Salle orientation' : 'Salle finale',
    status: 'scheduled',
    confirmationStatus: 'awaiting_applicant',
    confirmedAt: null,
    alternate: null,
    lastRefusal: null,
    actions: ['confirm', 'propose_alternate'],
    ticketAvailable: false,
    crDocumentUrl: null as string | null,
    crUploadedAt: null as string | null,
    signedCrDocumentUrl: null as string | null,
    signedCrUploadedAt: null as string | null,
    finalCrDocumentUrl: null as string | null,
    finalCrUploadedAt: null as string | null,
    canSubmitSignedReport: false,
  };
}
function fixture() {
  return {
    phase: { id: 3, status: 'open', closureInProgress: false },
    meeting: meeting(10),
    orientation: meeting(10),
    preliminaryMeeting: null as ReturnType<typeof meeting> | null,
    evaluation: null as {
      templateFileUrl: string | null;
      madeAvailableAt: string | null;
      returnDeadline: string | null;
      submittedFileUrl: string | null;
      submittedAt: string | null;
    } | null,
    canSubmitDeclaration: false,
    signedClosureDocument: null as { fileUrl: string } | null,
    meetingHistory: {
      orientation: [] as Array<
        Pick<
          ReturnType<typeof meeting>,
          'id' | 'meetingType' | 'scheduledAt' | 'location' | 'status' | 'confirmationStatus'
        >
      >,
      preliminary: [] as Array<
        Pick<
          ReturnType<typeof meeting>,
          'id' | 'meetingType' | 'scheduledAt' | 'location' | 'status' | 'confirmationStatus'
        >
      >,
    },
  };
}
let bundle: ReturnType<typeof fixture>;
function renderPhase(readOnly = false, hash = '') {
  return renderWithProviders(
    <ReadOnlyProvider readOnly={readOnly}>
      <PreliminaryPhaseSection requestId={42} />
    </ReadOnlyProvider>,
    { route: '/dossiers/42' + hash }
  );
}
function publish() {
  bundle.evaluation = {
    templateFileUrl: '/api/files/50',
    madeAvailableAt: AT,
    returnDeadline: AT,
    submittedFileUrl: null,
    submittedAt: null,
  };
}
beforeEach(() => {
  vi.restoreAllMocks();
  bundle = fixture();
  vi.spyOn(notify, 'success').mockImplementation(() => 0);
  vi.spyOn(notify, 'error').mockImplementation(() => 0);
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/preliminary-evaluation/by-request/42') return { data: structuredClone(bundle) };
    if (url === '/applicant/actions') return { data: [] };
    throw Error(`Unexpected GET ${url}`);
  });
});
describe('PRELIM-V2C applicant workspace', () => {
  it.each([false, true])('only a closed M3 displays its signed closure document (closureInProgress=%s)', async (closureInProgress) => {
    bundle.phase.closureInProgress = closureInProgress;
    bundle.signedClosureDocument = { fileUrl: '/api/files/501' };
    const page = renderPhase();
    await screen.findByRole('region', { name: 'Clôture de la phase' });
    expect(screen.queryByRole('button', { name: 'Consulter le courrier de clôture' })).not.toBeInTheDocument();
    page.unmount();
    bundle.phase.status = 'closed';
    renderPhase();
    expect(await screen.findByRole('button', { name: 'Consulter le courrier de clôture' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger le courrier de clôture' })).toBeInTheDocument();
    expect(screen.getByText('Retour signé disponible')).toBeInTheDocument();
  });
  it('opens a historical meeting deep link after the bundle loads without targeting the active meeting', async () => {
    bundle.meetingHistory.orientation = [
      { ...meeting(9), status: 'no_show', location: 'Ancienne salle' },
    ];
    renderPhase(false, '#rendez-vous-9');
    await waitFor(() => {
      const target = document.getElementById('rendez-vous-9');
      expect(target).not.toBeNull();
      expect(target).toHaveTextContent('Ancienne salle');
      expect(target?.closest('details')).toHaveAttribute('open');
    });
    expect(document.getElementById('rendez-vous-10')).not.toBeNull();
    expect(screen.getAllByRole('button', { name: 'Confirmer le rendez-vous' })).toHaveLength(1);
  });
  it('shows five external sections and distinguishes both meetings', async () => {
    bundle.preliminaryMeeting = meeting(20, 'preliminary');
    renderPhase();
    for (const name of [
      'Réunion d’orientation',
      'Déclaration de pré-évaluation',
      'Traitement par l’ANAC',
      'Réunion préliminaire finale',
      'Clôture de la phase',
    ])
      expect(await screen.findByRole('region', { name })).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Réunion d’orientation' })).getByText(
        'Salle orientation'
      )
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Réunion préliminaire finale' })).getByText(
        'Salle finale'
      )
    ).toBeInTheDocument();
  });
  it('renders only the permission offered, even when a meeting is awaiting an answer', async () => {
    bundle.orientation.actions = ['propose_alternate'];
    renderPhase();
    await screen.findByText('Salle orientation');
    expect(screen.getByRole('button', { name: 'Proposer une autre date' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Confirmer le rendez-vous/ })
    ).not.toBeInTheDocument();
  });
  it('does not manufacture negotiation controls from status alone', async () => {
    bundle.orientation.actions = [];
    renderPhase();
    await screen.findByText('Salle orientation');
    expect(
      screen.queryByRole('button', { name: /Confirmer le rendez-vous|Proposer une autre date/ })
    ).not.toBeInTheDocument();
  });
  it('confirms the final meeting and refetches the safe bundle', async () => {
    bundle.orientation.status = 'held';
    bundle.orientation.actions = [];
    bundle.preliminaryMeeting = meeting(20, 'preliminary');
    const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
      expect(url).toBe('/meetings/20/confirm');
      bundle.preliminaryMeeting!.confirmationStatus = 'confirmed';
      bundle.preliminaryMeeting!.actions = [];
      return { data: {} };
    });
    renderPhase();
    const section = await screen.findByRole('region', { name: 'Réunion préliminaire finale' });
    fireEvent.click(within(section).getByRole('button', { name: 'Confirmer le rendez-vous' }));
    expect(await within(section).findByText('Rendez-vous confirmé')).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/preliminary-evaluation/by-request/42');
  });
  it('counter-proposes through the existing command then displays the refetched waiting state', async () => {
    // The proposal field's minimum is "now": freeze the clock (Date only,
    // timers stay real) so the fixed proposed slot always lies in the future.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T09:00'));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.spyOn(api, 'post').mockImplementation(async (url, input) => {
      expect(url).toBe('/meetings/10/propose-alternate');
      expect(input).toEqual({
        scheduledAt: new Date('2026-12-10T11:00').toISOString(),
        remark: 'Indisponible ce jour',
      });
      bundle.orientation.confirmationStatus = 'awaiting_dn';
      bundle.orientation.actions = [];
      bundle.orientation.alternate = { scheduledAt: AT, remark: 'Indisponible ce jour' } as never;
      return { data: {} };
    });
    renderPhase();
    fireEvent.click(await screen.findByRole('button', { name: 'Proposer une autre date' }));
    fireEvent.change(screen.getByLabelText('Date et heure proposées'), {
      target: { value: '2026-12-10T11:00' },
    });
    fireEvent.change(screen.getByLabelText('Remarque (obligatoire)'), {
      target: { value: 'Indisponible ce jour' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer ma proposition' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // The modal closes before the refetch: synchronize on the refetched
    // (authoritative) waiting state, not on the modal.
    expect(await screen.findByText('En attente de validation par la DN')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Confirmer le rendez-vous' })
    ).not.toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/preliminary-evaluation/by-request/42');
  });
  it('reads an on-site final report with no prepared copy and no signed return', async () => {
    bundle.orientation.status = 'held';
    bundle.orientation.finalCrDocumentUrl = '/api/files/60';
    bundle.orientation.actions = [];
    renderPhase();
    expect(
      await screen.findByRole('button', { name: 'Consulter le compte rendu final' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Déposer le compte rendu signé' })
    ).not.toBeInTheDocument();
  });
  it('offers signed return only from its explicit orientation capability', async () => {
    bundle.orientation.status = 'held';
    bundle.orientation.crDocumentUrl = '/api/files/61';
    bundle.orientation.canSubmitSignedReport = true;
    renderPhase();
    expect(
      await screen.findByRole('button', { name: 'Déposer le compte rendu signé' })
    ).toBeInTheDocument();
    expect(screen.getByText('Document à retourner signé')).toBeInTheDocument();
  });
  it('attaches a prepared signed report then refetches the readable evidence', async () => {
    bundle.orientation.status = 'held';
    bundle.orientation.crDocumentUrl = '/api/files/61';
    bundle.orientation.canSubmitSignedReport = true;
    const post = vi.spyOn(api, 'post').mockImplementation(async (url, input) => {
      if (url === '/uploads') return { data: { uploadAssetId: 77 } };
      expect(url).toBe('/meetings/10/signed-report');
      expect(input).toEqual({ uploadAssetId: 77 });
      bundle.orientation.signedCrDocumentUrl = '/api/files/77';
      bundle.orientation.canSubmitSignedReport = false;
      return { data: {} };
    });
    renderPhase();
    await screen.findByLabelText('Fichier du compte rendu signé');
    fireEvent.change(screen.getByLabelText('Fichier du compte rendu signé'), {
      target: { files: [new File(['pdf'], 'retour.pdf', { type: 'application/pdf' })] },
    });
    expect(await screen.findByText('Compte rendu signé transmis')).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(2);
    expect(screen.queryByLabelText('Fichier du compte rendu signé')).not.toBeInTheDocument();
  });
  it('returns the signed preliminary report and refreshes its readable evidence', async () => {
    bundle.orientation.status = 'held';
    bundle.orientation.actions = [];
    bundle.preliminaryMeeting = {
      ...meeting(20, 'preliminary'),
      status: 'held',
      crDocumentUrl: '/api/files/62',
      canSubmitSignedReport: true,
    };
    const post = vi.spyOn(api, 'post').mockImplementation(async (url, input) => {
      if (url === '/uploads') return { data: { uploadAssetId: 78 } };
      expect(url).toBe('/meetings/20/signed-report');
      expect(input).toEqual({ uploadAssetId: 78 });
      bundle.preliminaryMeeting!.signedCrDocumentUrl = '/api/files/78';
      bundle.preliminaryMeeting!.canSubmitSignedReport = false;
      return { data: {} };
    });
    renderPhase();
    await screen.findByRole('region', { name: 'Réunion préliminaire finale' });
    fireEvent.change(await screen.findByLabelText('Fichier du compte rendu signé'), {
      target: { files: [new File(['pdf'], 'retour-preliminaire.pdf', { type: 'application/pdf' })] },
    });
    expect(await screen.findByText('Compte rendu signé transmis')).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(2);
    expect(screen.queryByLabelText('Fichier du compte rendu signé')).not.toBeInTheDocument();
  });
  it('makes the published form downloadable without inferring permission to submit', async () => {
    publish();
    renderPhase();
    expect(
      await screen.findByRole('button', { name: 'Télécharger le formulaire' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Téléverser la déclaration renseignée' })
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Déclaration renseignée')).not.toBeInTheDocument();
  });
  it('fails closed when an older bundle omits declaration capability', async () => {
    publish();
    delete (bundle as { canSubmitDeclaration?: boolean }).canSubmitDeclaration;
    renderPhase();
    await screen.findByRole('region', { name: 'Déclaration de pré-évaluation' });
    expect(
      screen.queryByRole('button', { name: 'Téléverser la déclaration renseignée' })
    ).not.toBeInTheDocument();
  });
  it('submits the declaration with a prepared asset then shows simple ANAC processing', async () => {
    publish();
    bundle.canSubmitDeclaration = true;
    const post = vi.spyOn(api, 'post').mockImplementation(async (url, input) => {
      if (url === '/uploads') return { data: { uploadAssetId: 78 } };
      expect(url).toBe('/preliminary-evaluation/3/submit');
      expect(input).toEqual({ uploadAssetId: 78 });
      bundle.evaluation!.submittedFileUrl = '/api/files/78';
      bundle.evaluation!.submittedAt = AT;
      bundle.canSubmitDeclaration = false;
      return { data: {} };
    });
    renderPhase();
    await screen.findByRole('button', { name: 'Téléverser la déclaration renseignée' });
    fireEvent.change(screen.getByLabelText(/Déclaration renseignée/), {
      target: { files: [new File(['pdf'], 'declaration.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Téléverser la déclaration renseignée' }));
    expect(await screen.findByText('Déclaration transmise')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Traitement en cours par l’ANAC' })
    ).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByRole('button', { name: 'Téléverser la déclaration renseignée' })
    ).not.toBeInTheDocument();
  });
  it('does not render internal details even if unexpected fields arrive', async () => {
    Object.assign(bundle, {
      workflowStage: 'waiting_ci',
      nextAction: { label: 'Valider CI' },
      readiness: { blockerMessage: 'Decision juridique requise' },
      teamProposal: { members: [{ fullName: 'Secret DN' }], proposedApprovalNumber: 'SECRET-9' },
      legalDecision: { id: 999 },
      circuit: { fileUrl: '/api/files/secret' },
    });
    publish();
    bundle.evaluation!.submittedFileUrl = '/api/files/78';
    renderPhase();
    await screen.findByRole('heading', { name: 'Traitement en cours par l’ANAC' });
    expect(document.body.textContent).not.toMatch(
      /waiting_ci|Valider CI|Decision juridique|Secret DN|SECRET-9|Directeur DN|second DG|consultation CI/i
    );
  });
  it.each(['no_show', 'file_cancelled'])(
    'never calls a %s orientation completed',
    async (status) => {
      bundle.orientation.status = status;
      bundle.orientation.actions = [];
      renderPhase();
      expect(
        await screen.findByRole('heading', {
          name:
            status === 'no_show'
              ? 'Réunion d’orientation non tenue'
              : 'Réunion d’orientation annulée',
        })
      ).toBeInTheDocument();
      expect(screen.queryByText('Tenue', { exact: true })).not.toBeInTheDocument();
      if (status === 'file_cancelled')
        expect(
          within(screen.getByRole('region', { name: 'Réunion d’orientation' })).getByText(
            'Réunion annulée'
          )
        ).toBeInTheDocument();
    }
  );
  it('keeps old attempts historical without confusing the current appointment', async () => {
    bundle.meetingHistory.orientation = [
      { ...meeting(9), status: 'no_show', location: 'Ancienne salle' },
    ];
    renderPhase();
    const section = await screen.findByRole('region', { name: 'Réunion d’orientation' });
    expect(within(section).getByText('Rendez-vous actuel')).toBeInTheDocument();
    expect(within(section).getByText('Salle orientation')).toBeInTheDocument();
    expect(within(section).getByText('Historique des propositions')).toBeInTheDocument();
    expect(
      within(section).getAllByRole('button', { name: 'Confirmer le rendez-vous' })
    ).toHaveLength(1);
  });
  it.each([false, true])(
    'distinguishes official closure from closure in progress: closed=%s',
    async (closed) => {
      bundle.phase.status = closed ? 'closed' : 'open';
      bundle.phase.closureInProgress = true;
      renderPhase();
      const section = await screen.findByRole('region', { name: 'Clôture de la phase' });
      expect(
        within(section).getByText(closed ? 'Phase préliminaire clôturée' : 'Clôture en cours')
      ).toBeInTheDocument();
    }
  );
  it.each(['phase', 'dossier'])(
    'closed %s has no mutation controls despite stale capabilities',
    async (kind) => {
      if (kind === 'phase') bundle.phase.status = 'closed';
      publish();
      bundle.canSubmitDeclaration = true;
      bundle.orientation.status = 'held';
      bundle.orientation.canSubmitSignedReport = true;
      bundle.orientation.crDocumentUrl = '/api/files/61';
      bundle.preliminaryMeeting = meeting(20, 'preliminary');
      renderPhase(kind === 'dossier');
      await screen.findByRole('region', { name: 'Réunion d’orientation' });
      expect(
        screen.queryByRole('button', {
          name: /Confirmer le rendez-vous|Proposer une autre date|Déposer le compte rendu signé|Téléverser la déclaration renseignée/,
        })
      ).not.toBeInTheDocument();
    }
  );
  it('shows a recoverable loading failure', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(Error('offline'));
    renderPhase();
    expect(screen.getByText('Chargement de la phase préliminaire...')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Confirmer le rendez-vous' })
    ).not.toBeInTheDocument();
  });
});

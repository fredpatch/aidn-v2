import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '../../../test/render';
import { api } from '../../../lib/axios';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import PreliminaryPhasePage from '../PreliminaryPhasePage';
import type {
  PreliminaryWorkflow,
  WorkflowMeeting,
} from '../../../lib/api/preliminary-workflow.types';

const auth = vi.hoisted(() => ({ roles: ['dn_supervisor'] }));
vi.mock('../../../hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 1, roles: auth.roles } }),
}));
const member = { id: 2, fullName: 'Alice DN', employeeCode: 'DN-A' };
const allOff = {
  openPhase: false,
  scheduleOrientation: false,
  manageOrientation: false,
  uploadPreparedOrientationReport: false,
  finalizeOrientationReport: false,
  finalizePreliminaryReport: false,
  makeFormAvailable: false,
  editProposal: false,
  uploadProposalDocument: false,
  validateCi: false,
  sendProposalToDg: false,
  ensureDirectorDnCircuit: false,
  finalizeTeam: false,
  schedulePreliminary: false,
  managePreliminary: false,
  depositClosure: false,
};
const meeting = (id: number): WorkflowMeeting => ({
  id,
  dnAgentId: 2,
  meetingType: 'orientation',
  status: 'held',
  scheduledAt: '2026-11-09T09:00:00Z',
  location: 'ANAC',
  confirmationStatus: 'confirmed',
  confirmedAt: '2026-11-08T09:00:00Z',
  crDocumentUrl: null,
  crUploadedAt: null,
  signedCrDocumentUrl: null,
  signedCrUploadedAt: null,
  finalCrDocumentUrl: null,
  finalCrUploadedAt: null,
});
const base = (): PreliminaryWorkflow => ({
  request: { id: 42, status: 'in_progress', reference: 'DEM-V2B', organisationName: 'Air Gabon' },
  phase: { id: 3, status: 'open', openedAt: '2026-11-01T09:00:00Z', closedAt: null },
  workflowStage: 'ci_validation',
  nextAction: {
    key: 'record_ci_validation',
    label: 'Valider après consultation CI',
    owner: { kind: 'staff', label: 'Chef de service', roles: ['dn_supervisor', 'SU'] },
  },
  capabilities: { ...allOff },
  readiness: {
    ready: false,
    blockerCode: 'CI_VALIDATION_REQUIRED',
    blockerMessage: 'La validation après consultation CI est requise.',
  },
  orientation: null,
  orientationReport: null,
  preEvaluation: null,
  firstDgCircuit: null,
  directorDnCircuit: null,
  secondDgCircuit: null,
  teamProposal: {
    id: 5,
    proposedApprovalNumber: 'PROP-7',
    proposedBy: 1,
    proposedAt: '2026-11-01T09:00:00Z',
    updatedAt: '2026-11-01T09:00:00Z',
    members: [member],
    memberIds: [2],
    proposalDocumentUrl: '/api/files/50',
    ciValidatedAt: null,
    ciValidatedBy: null,
  },
  ciValidation: { validatedAt: null, validatedBy: null },
  legalDecision: null,
  finalTeam: null,
  preliminaryMeeting: null,
  closure: null,
});
let workflow: PreliminaryWorkflow;
function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/demandes/:requestId/phase-preliminaire" element={<PreliminaryPhasePage />} />
    </Routes>,
    { route: '/demandes/42/phase-preliminaire' }
  );
}
beforeEach(() => {
  vi.restoreAllMocks();
  auth.roles = ['dn_supervisor'];
  workflow = base();
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/preliminary-workflow/requests/42') return { data: structuredClone(workflow) };
    if (url === '/phases/requests/42/dossier-state')
      return {
        data: {
          status: 'in_progress',
          closed: false,
          closedAt: null,
          rejectionReason: null,
          identity: {
            reference: 'DEM-V2B',
            organisationName: 'Air Gabon',
            applicantName: 'Jean',
            statusLabel: 'En cours',
            requestType: 'issuance',
          },
        },
      };
    if (url === '/phases/requests/42/phases-summary')
      return { data: [{ phaseCode: 'M3', status: 'open' }] };
    if (url === '/dossier-teams/eligible-members')
      return { data: [member, { id: 3, fullName: 'Bob DN', employeeCode: 'DN-B' }] };
    if (url === '/phase-closures/phases/3')
      return {
        data: {
          phaseId: 3,
          phaseCode: 'M3',
          phaseStatus: 'open',
          readiness: workflow.readiness,
          closure: null,
        },
      };
    // The prior screen may load during the RED run; it cannot satisfy new UI assertions.
    if (url === '/preliminary-evaluation/by-request/42')
      return {
        data: { phase: { id: 3, status: 'open' }, meeting: null, evaluation: null, circuit: null },
      };
    if (url === '/requests/42/team')
      return { data: { proposal: workflow.teamProposal, team: workflow.finalTeam } };
    if (url === '/legal-decisions/requests/42') return { data: { task: workflow.legalDecision } };
    if (String(url).startsWith('/meetings/'))
      return {
        data: {
          negotiation: {
            confirmationStatus: 'confirmed',
            confirmedAt: null,
            alternate: null,
            waitingSince: null,
            waitingDays: null,
            alternateSlotTaken: false,
            availableNegotiationActions: [],
          },
        },
      };
    throw Error(`Unexpected GET ${url}`);
  });
});
describe('PRELIM-V2B authoritative Admin workspace', () => {
  it('keeps the server state after a failed command and shows its French error', async () => {
    auth.roles = ['assistant_dn'];
    workflow.capabilities.sendProposalToDg = true;
    vi.spyOn(api, 'post').mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { message: 'Le document courant est indisponible.' } },
    });
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Mettre la proposition en circuit DG' })
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Le document courant est indisponible.'
    );
    expect(
      screen.getByRole('button', { name: 'Mettre la proposition en circuit DG' })
    ).toBeEnabled();
    expect(screen.getByText('Consultation CI', { selector: 'dd' })).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/preliminary-workflow/requests/42');
    expect(screen.getAllByText('Non démarré')).toHaveLength(3);
  });
  it('replans only the date and preserves the existing assignment and location', async () => {
    workflow.orientation = { ...meeting(10), status: 'scheduled' };
    workflow.capabilities.manageOrientation = true;
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: {} });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Replanifier la réunion' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByLabelText('Lieu')).not.toBeInTheDocument();
    expect(
      within(dialog).queryByLabelText('Agent DN chargé de la réunion')
    ).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Date et heure'), {
      target: { value: '2026-11-20T09:30' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Proposer le rendez-vous' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/meetings/10/reschedule', {
        newScheduledAt: new Date('2026-11-20T09:30').toISOString(),
      })
    );
  });
  it.each(['no_show', 'file_cancelled'])(
    'keeps %s distinct from held and renders the server readiness blocker',
    async (status) => {
      workflow.preliminaryMeeting = { ...meeting(20), meetingType: 'preliminary', status };
      workflow.readiness = {
        ready: false,
        blockerCode: 'PRELIMINARY_NOT_HELD',
        blockerMessage: 'La réunion préliminaire finale doit être tenue.',
      };
      renderPage();
      const section = await screen.findByRole('region', { name: 'Réunion préliminaire finale' });
      expect(
        within(section).getByText(status === 'no_show' ? 'Absence / non tenue' : 'Annulée')
      ).toBeInTheDocument();
      expect(screen.queryByText('Conditions réunies')).not.toBeInTheDocument();
      expect(
        within(screen.getByRole('region', { name: 'Préparation à la clôture' })).getByText(
          workflow.readiness.blockerMessage!
        )
      ).toBeInTheDocument();
    }
  );
  it('does not offer closure deposit when its backend capability is false', async () => {
    workflow.readiness = { ready: true, blockerCode: null, blockerMessage: null };
    renderPage();
    await screen.findByText('Conditions réunies');
    expect(
      screen.queryByRole('button', { name: 'Déposer le courrier de clôture' })
    ).not.toBeInTheDocument();
  });
  it('renders seven business sections and the server stage/action without inferring progression from artifacts', async () => {
    renderPage();
    expect(await screen.findByText('Consultation CI')).toBeInTheDocument();
    expect(screen.getAllByText('Valider après consultation CI').length).toBeGreaterThan(0);
    for (const name of [
      'Orientation',
      'Pré-évaluation',
      'Circuit DG / Directeur DN',
      'Proposition & consultation CI',
      'Second circuit DG & Decision juridique',
      'Équipe officielle',
      'Réunion préliminaire & clôture',
    ])
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    expect(screen.queryByText('ci_validation')).not.toBeInTheDocument();
    expect(screen.getByText('Chef de service', { selector: 'dd' })).toBeInTheDocument();
  });
  it('distinguishes orientation, the three report files, and the final preliminary meeting', async () => {
    workflow.orientation = {
      ...meeting(10),
      crDocumentUrl: '/api/files/10',
      signedCrDocumentUrl: '/api/files/11',
      finalCrDocumentUrl: '/api/files/12',
    };
    workflow.preliminaryMeeting = {
      ...meeting(20),
      meetingType: 'preliminary',
      status: 'scheduled',
      location: 'Salle finale',
    };
    renderPage();
    await screen.findByRole('heading', { name: 'Orientation' });
    expect(screen.getByRole('heading', { name: 'Réunion d’orientation' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Réunion préliminaire finale' })
    ).toBeInTheDocument();
    for (const name of ['CR préparé', 'Retour signé du postulant', 'CR final'])
      expect(screen.getByText(name, { exact: true })).toBeInTheDocument();
    expect(screen.getByText('Résultat faisant foi')).toBeInTheDocument();
    expect(screen.getByText('Salle finale')).toBeInTheDocument();
  });
  it.each(['dn_agent', 'assistant_dn'])(
    '%s cannot finalize a report even if domain availability is true',
    async (role) => {
      auth.roles = [role];
      workflow.orientation = meeting(10);
      workflow.capabilities.finalizeOrientationReport = true;
      renderPage();
      await screen.findByText('Consultation CI');
      expect(
        screen.queryByRole('button', { name: 'Finaliser le compte rendu' })
      ).not.toBeInTheDocument();
    }
  );
  it('allows the direct on-site final report, uses prepared assets and refetches the authoritative model', async () => {
    workflow.orientation = meeting(10);
    workflow.capabilities.finalizeOrientationReport = true;
    vi.spyOn(api, 'post').mockImplementation(async (url, body) => {
      if (url === '/uploads') return { data: { uploadAssetId: 77 } };
      if (url === '/preliminary-workflow/meetings/10/final-report') {
        expect(body).toEqual({ uploadAssetId: 77 });
        workflow.orientation!.finalCrDocumentUrl = '/api/files/77';
        workflow.capabilities.finalizeOrientationReport = false;
        return { data: {} };
      }
      throw Error(`Unexpected POST ${url}`);
    });
    renderPage();
    await screen.findByRole('button', { name: 'Finaliser le compte rendu' });
    fireEvent.change(screen.getByLabelText('CR final signé par les deux parties'), {
      target: { files: [new File(['pdf'], 'final.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Finaliser le compte rendu' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Finaliser le compte rendu' })
      ).not.toBeInTheDocument()
    );
    expect(screen.getByText('Résultat faisant foi')).toBeInTheDocument();
  });
  it('renders invalidated proposal evidence from the server and never shows the obsolete file', async () => {
    workflow.teamProposal!.proposalDocumentUrl = null;
    workflow.teamProposal!.proposalDocumentInvalidated = true;
    workflow.capabilities.uploadProposalDocument = true;
    renderPage();
    expect(
      await screen.findByText(
        'Le formulaire doit être redéposé après modification de la proposition.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Déposer le formulaire interne complété' })
    ).toBeInTheDocument();
  });
  it('confirms CI with current members/number/document, then reloads its frozen state', async () => {
    workflow.capabilities.validateCi = true;
    workflow.capabilities.editProposal = true;
    vi.spyOn(api, 'post').mockImplementation(async (url) => {
      expect(url).toBe('/preliminary-workflow/requests/42/ci-validation');
      workflow.ciValidation = {
        validatedAt: '2026-11-10T10:00:00Z',
        validatedBy: 1,
        validatedByName: 'Chef ANAC',
      };
      workflow.teamProposal!.ciValidatedAt = '2026-11-10T10:00:00Z';
      workflow.capabilities = { ...allOff };
      return { data: {} };
    });
    const { queryClient } = renderPage();
    queryClient.setQueryData(queryKeys.dnCircuit.all, { items: [] });
    fireEvent.click(await screen.findByRole('button', { name: 'Valider après consultation CI' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Alice DN')).toBeInTheDocument();
    expect(within(dialog).getByText('PROP-7')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmer la validation CI' }));
    await screen.findByText('Consultation CI validée');
    expect(queryClient.getQueryState(queryKeys.dnCircuit.all)?.isInvalidated).toBe(true);
    expect(
      screen.queryByRole('button', { name: 'Modifier la proposition' })
    ).not.toBeInTheDocument();
  });
  it('shows second DG only when provided, to assistant DN, without requesting another file', async () => {
    auth.roles = ['assistant_dn'];
    workflow.capabilities.sendProposalToDg = true;
    const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
      expect(url).toBe('/preliminary-workflow/requests/42/send-proposal-to-dg');
      workflow.capabilities.sendProposalToDg = false;
      workflow.secondDgCircuit = { id: 91, status: 'submitted', fileUrl: '/api/files/91' };
      return { data: {} };
    });
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Mettre la proposition en circuit DG' })
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Mettre la proposition en circuit DG' })
      ).not.toBeInTheDocument()
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Formulaire validé après consultation CI')).toBeInTheDocument();
  });
  it('keeps legal Decision read-only and separates proposal from official assignment', async () => {
    auth.roles = ['dn_agent'];
    workflow.legalDecision = {
      id: 7,
      status: 'decision_uploaded',
      decisionDocumentUrl: '/api/files/70',
      openedAt: '2026-11-09T10:00:00Z',
    };
    workflow.finalTeam = {
      id: 8,
      approvalNumber: 'OFFICIAL-8',
      memberIds: [3],
      members: [{ id: 3, fullName: 'Bob DN', employeeCode: 'DN-B' }],
      finalizedAt: '2026-11-10T10:00:00Z',
      finalizedBy: 1,
    };
    renderPage();
    await screen.findByText('Decision téléversée');
    expect(screen.getByRole('button', { name: 'Consulter la Decision' })).toBeInTheDocument();
    expect(screen.getByText('PROP-7')).toBeInTheDocument();
    expect(screen.getByText('OFFICIAL-8')).toBeInTheDocument();
    expect(screen.queryByText('Téléverser la Decision')).not.toBeInTheDocument();
  });
  it('uses server capability for final meeting planning and preserves failed statuses without readiness success', async () => {
    workflow.capabilities.schedulePreliminary = true;
    workflow.preliminaryMeeting = { ...meeting(20), meetingType: 'preliminary', status: 'no_show' };
    workflow.readiness = {
      ready: false,
      blockerCode: 'PRELIMINARY_MEETING_NOT_HELD',
      blockerMessage: 'La réunion préliminaire doit avoir été tenue.',
    };
    renderPage();
    await screen.findByRole('button', { name: 'Planifier la réunion préliminaire finale' });
    expect(screen.getByText('Absence / non tenue')).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Préparation à la clôture' })).getByText(
        'La réunion préliminaire doit avoir été tenue.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByText('Conditions réunies')).not.toBeInTheDocument();
  });
  it('closed M3 shows evidence but no mutation controls even if stale capabilities are true', async () => {
    workflow.workflowStage = 'closed';
    workflow.phase!.status = 'closed';
    workflow.nextAction = null;
    workflow.capabilities = Object.fromEntries(
      Object.keys(allOff).map((k) => [k, true])
    ) as typeof allOff;
    workflow.orientation = meeting(10);
    renderPage();
    expect(
      await screen.findByText('Phase clôturée - consultation uniquement.')
    ).toBeInTheDocument();
    for (const name of [
      'Finaliser le compte rendu',
      'Modifier la proposition',
      'Valider après consultation CI',
      'Mettre la proposition en circuit DG',
      'Reprendre le circuit Directeur DN',
      'Officialiser l’équipe',
      'Planifier la réunion préliminaire finale',
    ])
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });
  it('offers historical recovery only from the backend capability and to assistant DN', async () => {
    auth.roles = ['assistant_dn'];
    workflow.capabilities.ensureDirectorDnCircuit = true;
    renderPage();
    expect(
      await screen.findByRole('button', { name: 'Reprendre le circuit Directeur DN' })
    ).toBeInTheDocument();
  });
  it('reports loading and retryable workflow errors instead of rendering mutation controls', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('Chargement');
    expect(await screen.findByRole('alert')).toHaveTextContent('Impossible de charger le workflow');
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  });
  it.each(['dn_agent', 'assistant_dn'])(
    '%s has no supervisor authority for proposal, CI, publication, team or final meeting',
    async (role) => {
      auth.roles = [role];
      workflow.capabilities = {
        ...allOff,
        editProposal: true,
        validateCi: true,
        makeFormAvailable: true,
        finalizeTeam: true,
        schedulePreliminary: true,
      };
      renderPage();
      await screen.findByText('Consultation CI');
      for (const name of [
        'Modifier la proposition',
        'Valider après consultation CI',
        'Mettre le formulaire à disposition',
        'Officialiser l’équipe',
        'Planifier la réunion préliminaire finale',
      ])
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  );
  it('publishes the form through the backend capability and reloads the available lifecycle', async () => {
    workflow.capabilities.makeFormAvailable = true;
    vi.spyOn(api, 'post').mockImplementation(async (url) => {
      expect(url).toBe('/preliminary-evaluation/3/make-available');
      // Keep stale capability true to reproduce the acceptance finding.
      workflow.preEvaluation = {
        id: 30,
        madeAvailableAt: '2026-11-10T10:00:00Z',
        returnDeadline: null,
        submittedFileUrl: null,
        submittedAt: null,
      };
      return { data: {} };
    });
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Mettre le formulaire à disposition' })
    );
    expect(await screen.findByText('Formulaire disponible', { exact: true })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Mettre le formulaire à disposition' })
    ).not.toBeInTheDocument();
  });
  it('keeps a published form read-only on fresh load with stale availability', async () => {
    workflow.capabilities.makeFormAvailable = true;
    workflow.preEvaluation = { id: 30, madeAvailableAt: '2026-11-10T10:00:00Z', returnDeadline: null, submittedAt: null, submittedFileUrl: null, templateFileUrl: '/api/files/30' };
    renderPage();
    expect(await screen.findByText('Formulaire disponible', { exact: true })).toBeInTheDocument();
    expect(screen.getByText(/Publié le/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Consulter formulaire à compléter' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mettre le formulaire à disposition' })).not.toBeInTheDocument();
  });
  it.each(['dn_supervisor', 'SU'])('%s reads both closure documents after M3 closes', async (role) => {
    auth.roles = [role];
    workflow.workflowStage = 'closed';
    workflow.phase!.status = 'closed';
    workflow.closure = { id: 90, phaseId: 3, requestId: 42, status: 'signed_returned', draftDocumentUrl: '/api/files/90', signedDocumentUrl: '/api/files/91', submittedAt: '2026-11-10T10:00:00Z', signatureSentAt: null, signedAt: '2026-11-11T10:00:00Z' };
    renderPage();
    expect(await screen.findByRole('button', { name: 'Consulter le courrier préparé' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Consulter le retour signé' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Déposer le courrier de clôture' })).not.toBeInTheDocument();
  });
  it.each(['dn_agent', 'dn_supervisor', 'SU'])('%s uploads the prepared preliminary report and can replace it before signed return', async (role) => {
    auth.roles = [role];
    workflow.preliminaryMeeting = { ...meeting(20), meetingType: 'preliminary', canUploadReport: true };
    vi.spyOn(api, 'post').mockImplementation(async (url, body) => {
      if (url === '/uploads') return { data: { uploadAssetId: 77 } };
      expect(url).toBe('/meetings/20/report');
      expect(body).toEqual({ uploadAssetId: 77 });
      workflow.preliminaryMeeting!.crDocumentUrl = '/api/files/77';
      return { data: {} };
    });
    renderPage();
    await screen.findByRole('button', { name: 'Déposer le compte rendu' });
    fireEvent.change(screen.getByLabelText('Compte rendu à transmettre au postulant'), { target: { files: [new File(['pdf'], 'report.pdf', { type: 'application/pdf' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Déposer le compte rendu' }));
    expect(await screen.findByRole('button', { name: 'Remplacer le compte rendu' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Consulter le compte rendu de la réunion préliminaire' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Déposer le compte rendu signé' })).not.toBeInTheDocument();
  });
  it.each(['dn_supervisor', 'SU'])('%s finalizes the preliminary report after applicant signed return through the existing final-report command', async (role) => {
    auth.roles = [role];
    workflow.workflowStage = 'preliminary_report';
    workflow.preliminaryMeeting = { ...meeting(20), meetingType: 'preliminary',
      crDocumentUrl: '/api/files/70', signedCrDocumentUrl: '/api/files/71', canUploadReport: false };
    workflow.capabilities.finalizePreliminaryReport = true;
    const post = vi.spyOn(api, 'post').mockImplementation(async (url, body) => {
      if (url === '/uploads') return { data: { uploadAssetId: 77 } };
      expect(url).toBe('/preliminary-workflow/meetings/20/final-report');
      expect(body).toEqual({ uploadAssetId: 77 });
      workflow.preliminaryMeeting!.finalCrDocumentUrl = '/api/files/77';
      workflow.capabilities.finalizePreliminaryReport = false;
      return { data: {} };
    });
    renderPage();
    await screen.findByText('Compte rendu préliminaire', { selector: 'dd' });
    fireEvent.change(screen.getByLabelText('CR final de la réunion préliminaire signé par les deux parties'), {
      target: { files: [new File(['pdf'], 'final.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Finaliser le compte rendu préliminaire' }));
    const section = screen.getByRole('region', { name: 'Réunion préliminaire & clôture' });
    expect(await within(section).findByText('Résultat faisant foi')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Consulter le CR final de la réunion préliminaire' })).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Consulter le retour signé de la réunion préliminaire' })).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Consulter le compte rendu de la réunion préliminaire' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Finaliser le compte rendu préliminaire' })).not.toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(2);
  });
  it('freezes prepared preliminary evidence after signed return and never offers an on-site shortcut', async () => {
    workflow.preliminaryMeeting = { ...meeting(20), meetingType: 'preliminary', crDocumentUrl: '/api/files/70',
      signedCrDocumentUrl: '/api/files/71', canUploadReport: false };
    renderPage();
    expect(await screen.findByText('Le compte rendu ne peut plus être remplacé car une version signée a été retournée par le postulant.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remplacer le compte rendu' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Finaliser le compte rendu préliminaire' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Signature sur place/)).not.toBeInTheDocument();
  });
  it('does not finalize a preliminary report before the server permits it despite a held prepared report', async () => {
    workflow.preliminaryMeeting = { ...meeting(20), meetingType: 'preliminary', crDocumentUrl: '/api/files/70', canUploadReport: true };
    renderPage();
    await screen.findByRole('button', { name: 'Remplacer le compte rendu' });
    expect(screen.queryByRole('button', { name: 'Finaliser le compte rendu préliminaire' })).not.toBeInTheDocument();
  });
  it.each(['dn_agent', 'assistant_dn'])('%s cannot finalize preliminary reports even with stale server availability', async (role) => {
    auth.roles = [role];
    workflow.preliminaryMeeting = { ...meeting(20), meetingType: 'preliminary', crDocumentUrl: '/api/files/70', signedCrDocumentUrl: '/api/files/71' };
    workflow.capabilities.finalizePreliminaryReport = true;
    renderPage();
    await screen.findByRole('heading', { name: 'Réunion préliminaire finale' });
    expect(screen.queryByRole('button', { name: 'Finaliser le compte rendu préliminaire' })).not.toBeInTheDocument();
  });
  it.each(['assistant_dn', 'reception', 'assistant_dg'])('%s cannot upload the final meeting report despite domain availability', async (role) => {
    auth.roles = [role];
    workflow.preliminaryMeeting = { ...meeting(20), meetingType: 'preliminary', canUploadReport: true };
    renderPage();
    await screen.findByRole('heading', { name: 'Réunion préliminaire finale' });
    expect(screen.queryByRole('button', { name: 'Déposer le compte rendu' })).not.toBeInTheDocument();
  });
  it('requires the server report capability even for a held meeting and DN authority', async () => {
    workflow.preliminaryMeeting = { ...meeting(20), meetingType: 'preliminary', canUploadReport: false };
    renderPage();
    await screen.findByRole('heading', { name: 'Réunion préliminaire finale' });
    expect(screen.queryByRole('button', { name: 'Déposer le compte rendu' })).not.toBeInTheDocument();
  });
  it('keeps final meeting report readable after closure without mutations despite stale capability', async () => {
    workflow.workflowStage = 'closed';
    workflow.phase!.status = 'closed';
    workflow.capabilities.finalizePreliminaryReport = true;
    workflow.preliminaryMeeting = { ...meeting(20), meetingType: 'preliminary', canUploadReport: true, crDocumentUrl: '/api/files/70', signedCrDocumentUrl: '/api/files/71', finalCrDocumentUrl: '/api/files/77' };
    renderPage();
    expect(await screen.findByRole('button', { name: 'Consulter le compte rendu de la réunion préliminaire' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remplacer le compte rendu' })).not.toBeInTheDocument();
    const section = screen.getByRole('region', { name: 'Réunion préliminaire & clôture' });
    expect(within(section).getByRole('button', { name: 'Consulter le retour signé de la réunion préliminaire' })).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Consulter le CR final de la réunion préliminaire' })).toBeInTheDocument();
    expect(within(section).getAllByRole('button', { name: 'Télécharger' })).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Finaliser le compte rendu préliminaire' })).not.toBeInTheDocument();
  });
  it('reloads the invalidated document after structured proposal changes', async () => {
    workflow.capabilities.editProposal = true;
    vi.spyOn(api, 'put').mockImplementation(async (url, input) => {
      expect(url).toBe('/requests/42/team-proposal');
      const values = input as { proposedApprovalNumber: string; memberIds: number[] };
      workflow.teamProposal = {
        ...workflow.teamProposal!,
        proposedApprovalNumber: values.proposedApprovalNumber,
        proposalDocumentUrl: null,
        proposalDocumentInvalidated: true,
      };
      return { data: { proposal: workflow.teamProposal, team: null } };
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier la proposition' }));
    const dialog = screen.getByRole('dialog');
    await within(dialog).findByLabelText('Alice DN (DN-A)');
    fireEvent.change(within(dialog).getByLabelText('Numéro d’agrément proposé'), {
      target: { value: 'PROP-UPDATED' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(
      await screen.findByText(
        'Le formulaire doit être redéposé après modification de la proposition.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('PROP-UPDATED')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Consulter formulaire interne' })
    ).not.toBeInTheDocument();
  });
  it('allows distinct official values and preserves the proposal after finalization', async () => {
    workflow.capabilities.finalizeTeam = true;
    vi.spyOn(api, 'post').mockImplementation(async (url, input) => {
      expect(url).toBe('/requests/42/team/finalize');
      expect(input).toEqual({ memberIds: [3], approvalNumber: 'OFFICIAL-NEW' });
      workflow.capabilities.finalizeTeam = false;
      workflow.finalTeam = {
        id: 8,
        approvalNumber: 'OFFICIAL-NEW',
        memberIds: [3],
        members: [{ id: 3, fullName: 'Bob DN', employeeCode: 'DN-B' }],
        finalizedAt: '2026-11-10T10:00:00Z',
        finalizedBy: 1,
      };
      return { data: { proposal: workflow.teamProposal, team: workflow.finalTeam } };
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Officialiser l’équipe' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(await within(dialog).findByLabelText('Alice DN (DN-A)'));
    fireEvent.click(within(dialog).getByLabelText('Bob DN (DN-B)'));
    fireEvent.change(within(dialog).getByLabelText('Numéro d’agrément validé'), {
      target: { value: 'OFFICIAL-NEW' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Finaliser l’équipe' }));
    expect(await screen.findByText('OFFICIAL-NEW')).toBeInTheDocument();
    expect(screen.getByText('PROP-7')).toBeInTheDocument();
  });
  it('plans the final meeting with its explicit backend type and refetches its proposal', async () => {
    workflow.capabilities.schedulePreliminary = true;
    vi.spyOn(api, 'post').mockImplementation(async (url, input) => {
      expect(url).toBe('/meetings');
      expect(input).toMatchObject({
        phaseId: 3,
        meetingType: 'preliminary',
        dnAgentId: 2,
        location: 'Salle finale',
      });
      workflow.capabilities.schedulePreliminary = false;
      workflow.preliminaryMeeting = {
        ...meeting(20),
        meetingType: 'preliminary',
        status: 'scheduled',
        confirmationStatus: 'awaiting_applicant',
        location: 'Salle finale',
      };
      return { data: { softOverlapWarning: false } };
    });
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Planifier la réunion préliminaire finale' })
    );
    const dialog = screen.getByRole('dialog');
    await within(dialog).findByText('Alice DN (DN-A)');
    fireEvent.change(within(dialog).getByLabelText('Date et heure'), {
      target: { value: '2026-11-15T10:00' },
    });
    fireEvent.change(within(dialog).getByLabelText('Lieu'), { target: { value: 'Salle finale' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Proposer le rendez-vous' }));
    expect(await screen.findByText('Salle finale')).toBeInTheDocument();
    expect(screen.getByText('Confirmation du postulant attendue')).toBeInTheDocument();
  });
  it('keeps failed older attempts read-only beside the current active meeting', async () => {
    workflow.preliminaryMeeting = {
      ...meeting(21),
      meetingType: 'preliminary',
      status: 'scheduled',
      location: 'Lieu actuel',
    };
    workflow.meetingHistory = {
      orientation: [],
      preliminary: [
        {
          ...meeting(20),
          meetingType: 'preliminary',
          status: 'file_cancelled',
          location: 'Lieu antérieur',
        },
      ],
    };
    renderPage();
    await screen.findByText('Lieu actuel');
    fireEvent.click(screen.getByText('Tentatives antérieures - historique'));
    expect(screen.getByText(/Lieu antérieur/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Replanifier la réunion' })
    ).not.toBeInTheDocument();
  });
  it('does not offer recovery from nextAction alone without the server availability flag', async () => {
    auth.roles = ['assistant_dn'];
    workflow.workflowStage = 'director_dn';
    workflow.nextAction = {
      key: 'create_pre_evaluation_dn',
      label: 'Créer le circuit pré-évaluation Directeur DN',
      owner: { kind: 'staff', label: 'Assistante DN', roles: ['assistant_dn', 'SU'] },
    };
    renderPage();
    await screen.findByText('Annotation Directeur DN', { selector: 'dd' });
    expect(
      screen.queryByRole('button', { name: 'Reprendre le circuit Directeur DN' })
    ).not.toBeInTheDocument();
  });
});

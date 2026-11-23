import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';
import { api } from '../../../lib/axios';
import { notify } from '../../../lib/notify';
import { ReadOnlyProvider } from '../../../components/request/ReadOnlyContext';
import { FormalPhaseSection, buildFormalPresentation } from './FormalPhaseSection';

function fixture() {
  return {
    phase: { id: 4, status: 'open', closureInProgress: false },
    letterCircuit: null,
    gateCircuit: { id: 8, status: 'pending_review', fileUrl: '/api/files/45' },
    gateSatisfied: true,
    verifiedGateReturn: true,
    verifiedDnReturn: true,
    gateNeedsResubmission: false,
    documents: [{ id: 9, slot: 'form_dn_air_r2_3_f_e_010', label: 'Formulaire DN-AIR-R2-3-F-E-010', status: 'submitted' as const, fileUrl: '/api/files/44', submittedAt: null }],
    completionRate: 1,
    meeting: {
      id: 20, status: 'held', scheduledAt: '2026-11-20T10:00:00Z', location: 'Salle DN',
      confirmationStatus: 'confirmed' as const, confirmedAt: null, alternate: null, lastRefusal: null,
      actions: [], ticketAvailable: false,
      crDocumentUrl: '/api/files/61', crUploadedAt: null,
      signedCrDocumentUrl: null as string | null, signedCrUploadedAt: null,
      finalCrDocumentUrl: null as string | null, finalCrUploadedAt: null,
      canSubmitSignedReport: true,
    },
  };
}
let bundle: ReturnType<typeof fixture>;
function renderPhase() {
  return renderWithProviders(<ReadOnlyProvider readOnly={false}><FormalPhaseSection requestId={42} /></ReadOnlyProvider>);
}
beforeEach(() => {
  vi.restoreAllMocks();
  bundle = fixture();
  vi.spyOn(notify, 'success').mockImplementation(() => 0);
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/formal-request/by-request/42') return { data: structuredClone(bundle) };
    if (url === '/applicant/actions') return { data: [] };
    throw Error(`Unexpected GET ${url}`);
  });
});
describe('FORMAL-RECON-3 applicant workspace', () => {
  it('waits for DN processing after DG return before announcing meeting planning', () => {
    const waiting = { ...bundle, meeting: null, verifiedDnReturn: false };
    expect(buildFormalPresentation(waiting).title).toBe('Traitement par la DN');
    expect(buildFormalPresentation(waiting).description).toContain('traitement');
    expect(buildFormalPresentation({ ...waiting, verifiedDnReturn: true }).title).toBe('Réunion formelle');
  });
  it('offers explicit real-file resubmission of a historical Form 010 through the existing command', async () => {
    bundle.gateNeedsResubmission = true;
    bundle.verifiedGateReturn = false;
    const post = vi.spyOn(api, 'post').mockImplementation(async (url, input) => {
      if (url === '/uploads') return { data: { uploadAssetId: 79 } };
      expect(url).toBe('/formal-request/requests/42/documents');
      expect(input).toEqual({ slot: 'form_dn_air_r2_3_f_e_010', uploadAssetId: 79 });
      bundle.gateNeedsResubmission = false;
      return { data: {} };
    });
    renderPhase();
    fireEvent.click(await screen.findByRole('button', { name: 'Redéposer le formulaire 010' }));
    fireEvent.change(screen.getByLabelText(/Fichier pour « Formulaire DN-AIR-R2-3-F-E-010 »/), {
      target: { files: [new File(['pdf'], 'formulaire-010.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Soumettre' }));
    await screen.findByText('Formulaire transmis');
    expect(post).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Redéposer le formulaire 010' })).not.toBeInTheDocument();
  });
  it('labels Form 010 mandatory and the absent official letter optional', async () => {
    renderPhase();
    expect(await screen.findByText('Lettre de demande officielle - facultative')).toBeInTheDocument();
    expect(screen.getByText('Obligatoire')).toBeInTheDocument();
    expect(buildFormalPresentation(bundle).title).not.toBe('Lettre officielle');
    expect(buildFormalPresentation(bundle).description).not.toContain('11 pièces');
  });
  it('accepts the signed formal report then refreshes its evidence', async () => {
    const post = vi.spyOn(api, 'post').mockImplementation(async (url, input) => {
      if (url === '/uploads') return { data: { uploadAssetId: 77 } };
      expect(url).toBe('/meetings/20/signed-report');
      expect(input).toEqual({ uploadAssetId: 77 });
      bundle.meeting.signedCrDocumentUrl = '/api/files/77';
      bundle.meeting.canSubmitSignedReport = false;
      return { data: {} };
    });
    renderPhase();
    fireEvent.change(await screen.findByLabelText('Fichier du compte rendu signé'), {
      target: { files: [new File(['pdf'], 'cr-formel-signe.pdf', { type: 'application/pdf' })] },
    });
    expect((await screen.findAllByText('Compte rendu signé transmis')).length).toBeGreaterThan(0);
    expect(post).toHaveBeenCalledTimes(2);
    expect(screen.queryByLabelText('Fichier du compte rendu signé')).not.toBeInTheDocument();
  });
  it('a closed phase hides signed upload even when the server capability is stale', async () => {
    bundle.phase.status = 'closed';
    renderPhase();
    await screen.findByText('Demande formelle clôturée');
    expect(screen.queryByLabelText('Fichier du compte rendu signé')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Soumettre la lettre' })).not.toBeInTheDocument();
  });
  it.each(['open', 'closed'])('reads the final report without a stale signed-return action (%s)', async (status) => {
    bundle.phase.status = status;
    bundle.meeting.finalCrDocumentUrl = '/api/files/78';
    renderPhase();
    expect(await screen.findByRole('button', { name: 'Consulter le compte rendu final' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger le compte rendu final' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Fichier du compte rendu signé')).not.toBeInTheDocument();
    if (status === 'closed') expect(screen.queryByRole('button', { name: 'Soumettre la lettre' })).not.toBeInTheDocument();
  });
});

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/render';
import { queryKeys } from '../../../../lib/react-query/queryKeys';
import { api } from '../../../../lib/axios';
import type { ApplicantInspectionResultFile, SiteInspectionBundle } from '../../../../lib/api/requests.types';
import { SiteInspectionSection, buildSiteInspectionPresentation, summarizeSiteInspection } from '../SiteInspectionSection';
import { treatmentDuration } from './externalSiteInspection';

const signed: ApplicantInspectionResultFile = {
  fileUrl: '/api/files/951', originalName: 'courrier-cloture-signe.pdf', mimeType: 'application/pdf', sizeBytes: 2048,
};

const external: SiteInspectionBundle = {
  managementMode: 'external',
  phase: { id: 6, status: 'open', openedAt: '2026-12-01T00:00:00Z', closedAt: null },
  externalTracking: { confirmedAt: null, closureState: 'not_started', officialClosureTrusted: false },
  payment: null, siteVisit: null, closureMeetingCrToSign: null, closureMeetingCrSignature: null, resultDossier: null, closureCourrier: null,
};

const closed: SiteInspectionBundle = {
  ...external,
  phase: { id: 6, status: 'closed', openedAt: '2026-12-01T00:00:00Z', closedAt: '2026-12-05T12:00:00Z' },
  externalTracking: { confirmedAt: '2026-12-03T09:00:00Z', closureState: 'closed', officialClosureTrusted: true },
  closureCourrier: { state: 'closed', closedAt: '2026-12-05T12:00:00Z', signedCourrier: signed },
};

/** Fields a staff projection carries and the applicant one must not: if a
 *  regression ever leaked them, the view must still ignore them. */
const leaked = {
  capabilities: { canConfirmExternalCompletion: true, canRevokeExternalCompletion: true, canDeposit: true, canSendToDg: true, canRecordSignedReturn: true, canCancel: true, canOpenM7: true },
  externalTracking: {
    ...external.externalTracking,
    confirmedAt: '2026-12-03T09:00:00Z',
    confirmationId: 4242, confirmedByUserId: 9876, confirmationNote: 'NOTE-INTERNE-SECRETE',
    externalReference: 'REF-EXT-77', externalCompletedOn: '2026-11-20',
    closure: { id: 77, status: 'submitted' }, history: [{ id: 76, status: 'cancelled' }], hasHistoricalDeposit: true,
  },
} as unknown as Partial<SiteInspectionBundle>;

function show(bundle: SiteInspectionBundle) {
  return renderWithProviders(<SiteInspectionSection requestId={41} />, {
    seed: [[queryKeys.requests.phase(41, 'M6'), bundle]],
  });
}

/** A PhaseStep label paragraph, read with its screen-reader state. */
const step = (label: string) => screen.getByText((_, el) => el?.tagName === 'P' && (el.textContent ?? '').startsWith(`${label} (`));
const rowValue =(term: string) => screen.getByText(term, { selector: 'dt' }).nextElementSibling?.textContent;
const MUTATION = /Confirmer|Révoquer|Déposer|Transmettre|Envoyer|Annuler|Retour|Enregistrer|délivrance|M7|Soumettre|Valider/i;

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('M6-EXT-06 external M6 applicant monitoring view', () => {
  it('renders the administrative monitoring view with the approved wording', () => {
    show(external);
    const view = screen.getByRole('region', { name: 'Phase - Démonstration / Inspection' });
    expect(within(view).getByText('Phase - Démonstration / Inspection')).toBeInTheDocument();
    expect(within(view).getByText('Traitement externe de la phase')).toBeInTheDocument();
    expect(within(view).getByText('Les activités d’inspection sont réalisées sur une application dédiée. Le suivi administratif et la clôture de la phase restent assurés par l’ANAC dans AIDN.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Traitement externe en cours' })).toBeInTheDocument();
    for (const label of ['Phase ouverte', 'Traitement externe en cours', 'Traitement externe terminé administrativement', 'Courrier de clôture', 'Phase officiellement clôturée']) {
      expect(step(label)).toBeInTheDocument();
    }
  });

  it('renders no operational inspection record nor any internal M6 wording', () => {
    show(external);
    for (const text of [/Visite sur site/, /^Paiement$/, /Avis interne/, /Plan d’audit/, /Facture/, /CR de réunion/, /Résultat de l’inspection/, /non-conformité/i, /PAC/, /avis technique interne/]) {
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    }
    expect(document.querySelector('input')).toBeNull();
  });

  it('exposes no internal observation, actor, audit or circuit identifier, nor any capability', () => {
    const { container } = show({ ...external, ...leaked });
    const text = container.textContent ?? '';
    for (const secret of ['NOTE-INTERNE-SECRETE', '9876', '4242', 'REF-EXT-77', '20/11/2026', '2026-11-20', 'Observation', 'Référence', 'Confirmé par', '77', '76']) {
      expect(text).not.toContain(secret);
    }
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    // The safe confirmation timestamp is the only confirmation fact shown.
    expect(rowValue('Traitement externe')).toBe('Terminé administrativement le 03/12/2026');
  });

  it('shows the phase status and the treatment duration of an open phase from the server opening date', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T00:00:00Z'));
    show(external);
    expect(rowValue('Statut de la phase')).toBe('En cours');
    expect(rowValue('Date d’ouverture')).toBe('01/12/2026');
    expect(rowValue('Durée de traitement')).toBe('10 j');
    expect(screen.getByText('En cours', { selector: 'span' })).toBeInTheDocument();
  });

  it('shows the official closure date and the closed duration only once the server supplies them', () => {
    show(closed);
    expect(rowValue('Statut de la phase')).toBe('Clôturée');
    expect(rowValue('Durée de traitement')).toBe('4 j 12 h');
    expect(rowValue('Date de clôture officielle')).toBe('05/12/2026');
    expect(rowValue('Clôture de la phase')).toBe('Clôture officielle effectuée');
    expect(screen.getByRole('heading', { name: 'Phase officiellement clôturée' })).toBeInTheDocument();
  });

  it('shows no official closure date while the phase is open, nor the declared completion date', () => {
    show({ ...external, externalTracking: { confirmedAt: '2026-12-03T09:00:00Z', closureState: 'not_started', officialClosureTrusted: false } });
    expect(screen.queryByText('Date de clôture officielle')).not.toBeInTheDocument();
    expect(rowValue('Traitement externe')).toBe('Terminé administrativement le 03/12/2026');
    expect(screen.getByRole('heading', { name: 'Traitement externe terminé' })).toBeInTheDocument();
  });

  it('fabricates no optional metadata: no reference, declared date or confirmation date when absent', () => {
    show({ ...external, phase: { id: 6, status: 'open' } });
    expect(screen.queryByText(/Référence externe/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Date de fin déclarée/)).not.toBeInTheDocument();
    expect(rowValue('Date d’ouverture')).toBe('-');
    expect(rowValue('Durée de traitement')).toBe('-');
    expect(rowValue('Traitement externe')).toBe('En cours sur l’application dédiée');
  });

  it('states that the inspection application address is unavailable, with no link or button', () => {
    show(external);
    expect(screen.getByText('L’adresse de l’application d’inspection n’est pas disponible dans AIDN.')).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(document.querySelector('a[href]')).toBeNull();
  });
});

describe('M6-EXT-06 official closure documents', () => {
  it('offers the signed closure courrier only when the server returns it for a closed phase', () => {
    show(closed);
    expect(screen.getByText('Courrier de clôture signé')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger le courrier de clôture signé' })).toBeInTheDocument();
    expect(screen.getByText(/courrier-cloture-signe\.pdf/)).toBeInTheDocument();
  });

  it('shows the circuit in progress without any document', () => {
    show({ ...external, externalTracking: { confirmedAt: '2026-12-03T09:00:00Z', closureState: 'in_signature_circuit', officialClosureTrusted: false }, closureCourrier: { state: 'in_progress' } });
    expect(screen.getByText('Clôture en cours')).toBeInTheDocument();
    expect(rowValue('Clôture de la phase')).toBe('Courrier de clôture en cours de signature');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('shows nothing of a cancelled attempt: no document, no cancellation wording', () => {
    show({ ...external, externalTracking: { confirmedAt: '2026-12-03T09:00:00Z', closureState: 'cancelled', officialClosureTrusted: false } });
    expect(screen.queryByText(/annul/i)).not.toBeInTheDocument();
    expect(rowValue('Clôture de la phase')).toBe('Non commencée');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('keeps an unproven closure neutral: no document, no official date, no anomaly detail', () => {
    show({ ...closed, externalTracking: { confirmedAt: '2026-12-03T09:00:00Z', closureState: 'anomaly', officialClosureTrusted: false }, closureCourrier: null });
    expect(screen.queryByText(/anomal/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Date de clôture officielle')).not.toBeInTheDocument();
    expect(rowValue('Clôture de la phase')).toBe('En cours de finalisation par l’ANAC');
    expect(screen.getByRole('heading', { name: 'Clôture de la phase en cours' })).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});

describe('M6-EXT-06 no applicant administrative control', () => {
  const states: Array<[string, SiteInspectionBundle]> = [
    ['open', external],
    ['confirmed', { ...external, externalTracking: { confirmedAt: '2026-12-03T09:00:00Z', closureState: 'not_started', officialClosureTrusted: false } }],
    ['circuit', { ...external, externalTracking: { confirmedAt: '2026-12-03T09:00:00Z', closureState: 'submitted', officialClosureTrusted: false }, closureCourrier: { state: 'in_progress' } }],
    ['closed', closed],
    ['leaked capabilities', { ...external, ...leaked }],
  ];

  it.each(states)('offers no confirm, revoke, deposit, transmit, cancel, return or M7 control (%s)', (_name, bundle) => {
    const post = vi.spyOn(api, 'post');
    show(bundle);
    const buttons = screen.queryAllByRole('button');
    for (const button of buttons) expect(button).toHaveAccessibleName('Télécharger le courrier de clôture signé');
    expect(screen.queryByRole('button', { name: MUTATION })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: MUTATION })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('shows no applicant action call-to-action for the external phase', () => {
    renderWithProviders(<SiteInspectionSection requestId={41} />, {
      seed: [
        [queryKeys.requests.phase(41, 'M6'), external],
        [queryKeys.requests.actions(), [{ type: 'payment_proof', requestId: 41, phaseCode: 'M6', anchor: 'paiement-M6' }]],
      ],
    });
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.getByRole('heading', { name: 'Traitement externe en cours' })).toBeInTheDocument();
  });
});

describe('M6-EXT-06 ownership, loading and errors', () => {
  it('loads its own dossier through the server-guarded route of that dossier', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: external });
    renderWithProviders(<SiteInspectionSection requestId={41} />);
    expect(await screen.findByText('Traitement externe de la phase')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/site-inspection/by-request/41');
  });

  it('shows the standard load error, and no data, when the server rejects another dossier', async () => {
    const notFound = Object.assign(new Error('Request failed with status code 404'), { isAxiosError: true, response: { status: 404, data: { message: 'Demande introuvable.' } } });
    vi.spyOn(api, 'get').mockRejectedValue(notFound);
    renderWithProviders(<SiteInspectionSection requestId={99} />);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Démonstration / inspection')).toBeInTheDocument();
    expect(screen.queryByText('Traitement externe de la phase')).not.toBeInTheDocument();
  });

  it('lets the applicant retry a failed load with the keyboard-reachable retry button', async () => {
    const get = vi.spyOn(api, 'get').mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ data: external });
    renderWithProviders(<SiteInspectionSection requestId={41} />);
    const retry = await screen.findByRole('button', { name: 'Réessayer' });
    retry.focus();
    expect(retry).toHaveFocus();
    fireEvent.click(retry);
    expect(await screen.findByText('Traitement externe de la phase')).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('renders nothing while loading, and nothing before the phase is opened', async () => {
    vi.spyOn(api, 'get').mockReturnValue(new Promise(() => {}));
    const { container } = renderWithProviders(<SiteInspectionSection requestId={41} />);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    const empty = show({ ...external, phase: null });
    expect(empty.container).toBeEmptyDOMElement();
  });
});

describe('M6-EXT-06 accessibility and mode boundary', () => {
  it('names each step state for screen readers and uses a description list', () => {
    show({ ...external, externalTracking: { confirmedAt: '2026-12-03T09:00:00Z', closureState: 'submitted', officialClosureTrusted: false }, closureCourrier: { state: 'in_progress' } });
    expect(step('Phase ouverte')).toHaveTextContent('Phase ouverte (Terminé)');
    expect(step('Traitement externe en cours')).toHaveTextContent('(Terminé)');
    expect(step('Courrier de clôture')).toHaveTextContent('Courrier de clôture (En cours)');
    expect(step('Phase officiellement clôturée')).toHaveTextContent('(À venir)');
    expect(document.querySelectorAll('dl dt').length).toBe(document.querySelectorAll('dl dd').length);
  });

  it('keeps the internal M6 view for an internal or a historical bundle', () => {
    const internal: SiteInspectionBundle = {
      phase: { id: 6, status: 'open' }, payment: null, siteVisit: null, closureMeetingCrToSign: null, resultDossier: null,
    };
    for (const bundle of [internal, { ...internal, managementMode: 'internal' as const }]) {
      const view = show(bundle);
      expect(screen.getByText('Visite sur site')).toBeInTheDocument();
      expect(screen.getByText('Avis interne', { exact: false, selector: 'p' })).toBeInTheDocument();
      expect(screen.queryByText('Traitement externe de la phase')).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('feeds the dossier progress and the closed-phase row with external wording only', () => {
    expect(buildSiteInspectionPresentation(external).title).toBe('Traitement externe en cours');
    expect(buildSiteInspectionPresentation(external).title).not.toMatch(/Facture|Visite/);
    expect(summarizeSiteInspection(closed)).toBe('Traitement externe · clôture officielle le 05/12/2026');
    expect(summarizeSiteInspection(external)).not.toMatch(/paiement/i);
  });

  it('computes no duration from inconsistent dates', () => {
    expect(treatmentDuration({ ...closed, phase: { id: 6, status: 'closed', openedAt: '2026-12-05T00:00:00Z', closedAt: null } })).toBe('-');
    expect(treatmentDuration({ ...closed, phase: { id: 6, status: 'closed', openedAt: '2026-12-05T00:00:00Z', closedAt: '2026-12-01T00:00:00Z' } })).toBe('-');
  });
});

describe('M6-EXT-07A inspection application link (inspection_portal_url)', () => {
  // Reserved test domain (RFC 2606): no real address is used anywhere.
  const SAMPLE = 'https://inspection.example.test/postulants';
  const withUrl = (applicationUrl: string | null): SiteInspectionBundle => ({ ...external, externalTracking: { ...external.externalTracking!, applicationUrl } });

  it('keeps the informative text and no link or button while no address is configured', () => {
    show(withUrl(null));
    expect(screen.getByText('L’adresse de l’application d’inspection n’est pas disponible dans AIDN.')).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('renders the configured address of its own dossier as a safe new-tab link', () => {
    show(withUrl(SAMPLE));
    const link = screen.getByRole('link', { name: 'Accéder à l’application d’inspection (nouvel onglet)' });
    expect(link).toHaveAttribute('href', SAMPLE);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByText('L’adresse de l’application d’inspection n’est pas disponible dans AIDN.')).not.toBeInTheDocument();
  });

  it.each([
    ['the reserved placeholder', 'https://inspection-url-not-configured.invalid'],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:text/html,x'],
    ['plain http', 'http://inspection.example.test'],
    ['credentials', 'https://user:secret@inspection.example.test'],
    ['a relative path', '/redirect?to=https://inspection.example.test'],
    ['an empty value', ''],
  ])('never turns %s into a link', (_name, value) => {
    show(withUrl(value));
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.getByText('L’adresse de l’application d’inspection n’est pas disponible dans AIDN.')).toBeInTheDocument();
  });

  it('shows no inspection application link for an internal M6', () => {
    show({ phase: { id: 6, status: 'open' }, payment: null, siteVisit: null, closureMeetingCrToSign: null, resultDossier: null, externalTracking: { confirmedAt: null, closureState: 'not_started', officialClosureTrusted: false, applicationUrl: SAMPLE } });
    expect(screen.getByText('Visite sur site')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /application d’inspection/ })).not.toBeInTheDocument();
  });

  it('shows no address when the server rejects another dossier', async () => {
    const notFound = Object.assign(new Error('Request failed with status code 404'), { isAxiosError: true, response: { status: 404, data: { message: 'Demande introuvable.' } } });
    vi.spyOn(api, 'get').mockRejectedValue(notFound);
    renderWithProviders(<SiteInspectionSection requestId={99} />);
    await screen.findByRole('alert');
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });
});

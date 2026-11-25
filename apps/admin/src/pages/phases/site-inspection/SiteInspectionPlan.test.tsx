import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { api } from '../../../lib/axios';
import { renderWithProviders } from '../../../test/render';
import SiteInspectionPhasePage from './SiteInspectionPhasePage';

vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { roles: ['dn_agent'] } }) }));
vi.mock('../components/DossierReadOnly', () => ({ useDossierState: () => null, useDossierReadOnly: () => false, ClosedDossierBanner: () => null, ClosedDossierNote: () => null, DossierStateValue: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('../components/WorkflowCockpit', () => ({ default: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('./hooks/useSiteInspectionBundle', () => ({ useSiteInspectionBundle: () => ({ bundle: data.bundle, loading: false, error: null }) }));
vi.mock('./components/PaymentCard', () => ({ default: () => null }));
vi.mock('./components/SiteVisitCard', () => ({ default: () => null }));
vi.mock('./components/VerdictCard', () => ({ default: () => null }));
const data = vi.hoisted(() => ({ bundle: { phase: { id: 1, status: 'open', openedAt: '', closedAt: null }, payment: null, siteVisit: null, inspection: null, currentAuditPlan: null, planningStage: 'plan_required', capabilities: { canUploadPlan: true } } }));

describe('M6 audit-plan section', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.spyOn(api, 'get').mockResolvedValue({ data: [] }); });
  it('offers transmission of an already validated external plan before payment', () => {
    renderWithProviders(<SiteInspectionPhasePage />);
    expect(screen.getByText('Plan d’audit à transmettre')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Téléverser le plan validé' })).toBeInTheDocument();
  });
});

import { Routes, Route, Navigate } from 'react-router-dom';
import type { ReactElement } from 'react';
import type { InternalRole } from '@aidn/shared';
import { AuthProvider, useAuth } from './hooks/useAuth';
import BootstrapPage from './pages/auth/BootstrapPage';
import LoginPage from './pages/auth/LoginPage';
import AppShell from './components/layouts/AppShell';
import RequestsPage from './pages/requests/RequestsPage';
import UsersPage from './pages/users/UsersPage';
import AccountRequestsPage from './pages/account-requests/AccountRequestsPage';
import PreliminaryPhasePage from './pages/phases/PreliminaryPhasePage';
import DocumentTemplatesPage from './pages/document-templates/DocumentTemplatesPage';
import SettingsPage from './pages/settings/SettingsPage';
import FormalPhasePage from './pages/phases/formal/FormalPhasePage';
import DeepEvaluationPhasePage from './pages/phases/deep-evaluation/DeepEvaluationPhasePage';
import SiteInspectionPhasePage from './pages/phases/site-inspection/SiteInspectionPhasePage';
import CertificatesPhasePage from './pages/phases/certificates/CertificatesPhasePage';
import MyInspectionsPage from './pages/inspections/MyInspectionsPage';
import CourrierTasksPage from './pages/courrier-tasks/CourrierTasksPage';
import CircuitDirecteurDnPage from './pages/dn-annotation/CircuitDirecteurDnPage';
import LegalDecisionsPage from './pages/legal-decisions/LegalDecisionsPage';
import S5PaymentsPage from './pages/payments/S5PaymentsPage';
import DashboardPage from './pages/dashboard/DashboardPage';
import MeetingsPage from './pages/meetings/MeetingsPage';
import AnalyticsPage from './pages/analytics/AnalyticsPage';
import PilotagePage from './pages/pilotage/PilotagePage';
import { PILOTAGE_ROLES } from './pages/pilotage/pilotage.access';
import { homeFor } from './lib/home-for';

const DN_ROLES: InternalRole[] = ['dn_agent', 'dn_supervisor', 'SU'];
const RECEPTION_ROLES: InternalRole[] = ['reception', 'assistant_dg', 'SU'];
const DN_CIRCUIT_ROLES: InternalRole[] = ['assistant_dn', 'SU'];
const DEEP_EVALUATION_ROLES: InternalRole[] = ['dn_agent', 'dn_supervisor', 's5_agent', 'SU'];
const SITE_INSPECTION_ROLES: InternalRole[] = [
  'dn_agent',
  'dn_supervisor',
  's5_agent',
  'r3_agent',
  'SU',
];
const DELIVERY_ROLES: InternalRole[] = ['dn_agent', 'dn_supervisor', 's5_agent', 'SU'];
const ANALYTICS_ROLES: InternalRole[] = ['dn_supervisor', 'SU'];
const PAYMENTS_ROLES: InternalRole[] = ['s5_agent', 'SU'];
const INSPECTION_ROLES: InternalRole[] = ['r3_agent', 'SU'];
const USER_MANAGEMENT_ROLES: InternalRole[] = ['SU', 'dn_supervisor'];
const SETTINGS_ROLES: InternalRole[] = ['SU'];

function hasAnyRole(userRoles: string[] | undefined, allowedRoles: InternalRole[]): boolean {
  return allowedRoles.some((role) => userRoles?.includes(role));
}

function AccessDenied() {
  return (
    <div className="mx-auto max-w-xl rounded-lg border border-anac-border bg-white p-6">
      <h1 className="text-lg font-semibold text-anac-navy">Accès refusé</h1>
      <p className="mt-2 text-sm text-anac-muted">
        Votre rôle ne permet pas de consulter cet espace de traitement.
      </p>
    </div>
  );
}

function RoleRoute({ roles, children }: { roles: InternalRole[]; children: ReactElement }) {
  const { user } = useAuth();
  return hasAnyRole(user?.roles, roles) ? children : <AccessDenied />;
}

/** SESSION1-COCKPIT-1 §9 - DN roles and SU: DN dashboard; any other
 *  operational role: its work queue (redirect, so ?id= links and the nav
 *  highlight work). */
export function HomeRoute() {
  const { user } = useAuth();
  const home = homeFor(user?.roles ?? []);
  if (home.kind === 'dn_dashboard') return <DashboardPage />;
  if (home.kind === 'queue') return <Navigate to={home.path} replace />;
  return <AccessDenied />;
}

function Gate() {
  const { user, loading, bootstrapInitialised } = useAuth();

  if (loading || bootstrapInitialised === null) {
    return (
      <div className="min-h-screen flex items-center justify-center text-anac-muted">
        Chargement...
      </div>
    );
  }

  if (!bootstrapInitialised) {
    return <BootstrapPage />;
  }

  if (!user) {
    return <LoginPage />;
  }

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route
          path="circuit-direction-juridique"
          element={
            <RoleRoute roles={['assistant_dj', 'SU']}>
              <LegalDecisionsPage />
            </RoleRoute>
          }
        />
        <Route index element={<HomeRoute />} />
        <Route
          path="demandes"
          element={
            <RoleRoute roles={DN_ROLES}>
              <RequestsPage />
            </RoleRoute>
          }
        />
        <Route
          path="demandes/:requestId/phase-preliminaire"
          element={
            <RoleRoute roles={[...DN_ROLES, 'assistant_dn']}>
              <PreliminaryPhasePage />
            </RoleRoute>
          }
        />

        <Route
          path="demandes/:requestId/phase-formelle"
          element={
            <RoleRoute roles={DN_ROLES}>
              <FormalPhasePage />
            </RoleRoute>
          }
        />

        <Route
          path="demandes/:requestId/evaluation-approfondie"
          element={
            <RoleRoute roles={DEEP_EVALUATION_ROLES}>
              <DeepEvaluationPhasePage />
            </RoleRoute>
          }
        />

        <Route
          path="demandes/:requestId/demonstration-inspection"
          element={
            <RoleRoute roles={SITE_INSPECTION_ROLES}>
              <SiteInspectionPhasePage />
            </RoleRoute>
          }
        />

        <Route
          path="demandes/:requestId/delivrance"
          element={
            <RoleRoute roles={DELIVERY_ROLES}>
              <CertificatesPhasePage />
            </RoleRoute>
          }
        />

        <Route
          path="mes-inspections"
          element={
            <RoleRoute roles={INSPECTION_ROLES}>
              <MyInspectionsPage />
            </RoleRoute>
          }
        />
        <Route
          path="courriers"
          element={
            <RoleRoute roles={RECEPTION_ROLES}>
              <CourrierTasksPage />
            </RoleRoute>
          }
        />
        <Route
          path="circuit-directeur-dn"
          element={
            <RoleRoute roles={DN_CIRCUIT_ROLES}>
              <CircuitDirecteurDnPage />
            </RoleRoute>
          }
        />
        <Route
          path="paiements-s5"
          element={
            <RoleRoute roles={PAYMENTS_ROLES}>
              <S5PaymentsPage />
            </RoleRoute>
          }
        />
        <Route
          path="reunions"
          element={
            <RoleRoute roles={DN_ROLES}>
              <MeetingsPage />
            </RoleRoute>
          }
        />
        <Route
          path="pilotage"
          element={
            <RoleRoute roles={PILOTAGE_ROLES}>
              <PilotagePage />
            </RoleRoute>
          }
        />
        <Route
          path="analytique"
          element={
            <RoleRoute roles={ANALYTICS_ROLES}>
              <AnalyticsPage />
            </RoleRoute>
          }
        />

        <Route
          path="modeles-documents"
          element={
            <RoleRoute roles={DN_ROLES}>
              <DocumentTemplatesPage />
            </RoleRoute>
          }
        />
        <Route
          path="comptes-postulants"
          element={
            <RoleRoute roles={DN_ROLES}>
              <AccountRequestsPage />
            </RoleRoute>
          }
        />
        <Route
          path="utilisateurs"
          element={
            <RoleRoute roles={USER_MANAGEMENT_ROLES}>
              <UsersPage />
            </RoleRoute>
          }
        />
        <Route
          path="parametres"
          element={
            <RoleRoute roles={SETTINGS_ROLES}>
              <SettingsPage />
            </RoleRoute>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}

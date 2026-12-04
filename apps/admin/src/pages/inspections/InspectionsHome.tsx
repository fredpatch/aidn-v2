import { useSearchParams } from 'react-router-dom';
import { canViewInspectionOversight } from '@aidn/shared';
import { useAuth } from '../../hooks/useAuth';
import MyInspectionsPage from './MyInspectionsPage';
import InspectionOversightPage from './oversight/InspectionOversightPage';

/** INSPECTION-V2G-G2 - /mes-inspections. Oversight readers (Cellule
 *  Inspection, SU) get « Pilotage des inspections »; the API re-checks their
 *  authority on every read. `?vue=missions` keeps the legacy assigned-mission
 *  queue (its historical held / verdict actions live only there). Everyone
 *  else keeps the existing queue unchanged. */
export default function InspectionsHome() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const oversight = canViewInspectionOversight(user?.roles ?? []) && params.get('vue') !== 'missions';
  return oversight ? <InspectionOversightPage /> : <MyInspectionsPage />;
}

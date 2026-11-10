import { useParams } from 'react-router-dom';
import { Button } from '../../components/ui/button';
import PreliminaryWorkflowWorkspace from './preliminary/PreliminaryWorkflowWorkspace';
import { usePreliminaryWorkflow } from './preliminary/hooks/usePreliminaryWorkflow';

export default function PreliminaryPhasePage() {
  const { requestId } = useParams<{ requestId: string }>();
  const controller = usePreliminaryWorkflow(requestId);
  if (!requestId)
    return (
      <p role="alert" className="p-6 text-anac-danger">
        Identifiant de dossier manquant.
      </p>
    );
  if (controller.isPending)
    return (
      <p role="status" className="p-6 text-anac-muted">
        Chargement du workflow préliminaire…
      </p>
    );
  if (controller.isError || !controller.data)
    return (
      <div className="space-y-3 p-6">
        <p role="alert" className="text-anac-danger">
          Impossible de charger le workflow préliminaire.
        </p>
        <Button variant="secondary" onClick={() => void controller.refetch()}>
          Réessayer
        </Button>
      </div>
    );
  return (
    <PreliminaryWorkflowWorkspace
      requestId={requestId}
      workflow={controller.data}
      controller={controller}
    />
  );
}

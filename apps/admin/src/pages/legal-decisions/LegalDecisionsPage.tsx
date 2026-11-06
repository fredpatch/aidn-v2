import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Modal } from '../../components/ui/modal';
import FileLink from '../../components/files/FileLink';
import {
  fetchLegalDecisionTasks,
  uploadLegalDecision,
  type LegalDecisionQueueItem,
} from '../../lib/api/legal-decisions.api';
import { apiErrorMessage } from '../../lib/axios';
import { queryKeys } from '../../lib/react-query/queryKeys';
import { uploadFile } from '../../lib/uploads';

export default function LegalDecisionsPage() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.legalDecisions.queue(),
    queryFn: fetchLegalDecisionTasks,
  });
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<LegalDecisionQueueItem | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: async () => {
      if (!selected || !file) throw new Error('FILE_REQUIRED');
      const asset = await uploadFile(file, 'legal-decisions');
      return uploadLegalDecision(selected.id, asset.uploadAssetId);
    },
    onSuccess: async () => {
      const requestId = String(selected!.requestId);
      setSelected(null);
      setFile(null);
      setError(null);
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.legalDecisions.queue() }),
        client.invalidateQueries({ queryKey: queryKeys.legalDecisions.byRequest(requestId) }),
        client.invalidateQueries({ queryKey: queryKeys.requests.all }),
      ]);
    },
    onError: (err) => setError(apiErrorMessage(err, 'Impossible de téléverser la Decision.')),
  });
  const items = (query.data?.items ?? []).filter((item) =>
    `${item.requestReference} ${item.organisationName} ${item.proposedApprovalNumber}`
      .toLocaleLowerCase('fr')
      .includes(search.trim().toLocaleLowerCase('fr'))
  );
  return (
    <main className="space-y-5 p-6">
      <header>
        <h1 className="text-xl font-semibold text-anac-navy">Direction Juridique</h1>
        <p className="mt-1 text-sm text-anac-muted">
          Decisions d’officialisation de l’équipe du dossier.
        </p>
      </header>
      <label className="block max-w-xl space-y-1 text-sm">
        <span>Rechercher un dossier</span>
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Référence, organisation, numéro proposé"
        />
      </label>
      {query.isLoading && <p>Chargement des tâches juridiques…</p>}
      {query.isError && (
        <p role="alert" className="text-anac-danger">
          {apiErrorMessage(query.error, 'Impossible de charger les tâches juridiques.')}
        </p>
      )}
      {query.isSuccess && !items.length && (
        <p className="card text-sm text-anac-muted">Aucune tâche juridique à traiter.</p>
      )}
      <div className="space-y-4">
        {items.map((task) => (
          <article className="card space-y-3" key={task.id}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-semibold text-anac-navy">{task.requestReference}</h2>
              <p className="text-sm">
                {task.status === 'decision_uploaded'
                  ? 'Decision téléversée'
                  : 'En attente de la Decision'}
              </p>
            </div>
            <p className="text-sm font-medium">{task.organisationName}</p>
            <dl className="grid gap-4 text-sm md:grid-cols-3">
              <div>
                <dt className="text-anac-muted">Numéro d’agrément proposé</dt>
                <dd>{task.proposedApprovalNumber}</dd>
              </div>
              <div>
                <dt className="text-anac-muted">Équipe proposée</dt>
                <dd>
                  <ul>
                    {task.proposedMembers.map((m) => (
                      <li key={m.id}>
                        {m.fullName} ({m.employeeCode})
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
              <div>
                <dt className="text-anac-muted">Date de transmission à la Direction Juridique</dt>
                <dd>{new Date(task.openedAt).toLocaleString('fr-FR')}</dd>
              </div>
            </dl>
            {task.dossierClosed && (
              <p className="text-sm text-anac-muted">Dossier clos - consultation uniquement</p>
            )}
            {task.decisionDocumentUrl && (
              <div className="flex flex-wrap gap-4 text-sm">
                <FileLink address={task.decisionDocumentUrl}>Consulter la Decision</FileLink>
                <FileLink address={task.decisionDocumentUrl} download>
                  Télécharger la Decision
                </FileLink>
              </div>
            )}
            {task.status === 'awaiting_decision' && !task.dossierClosed && !task.finalTeamId && (
              <Button
                onClick={() => {
                  setSelected(task);
                  setFile(null);
                  setError(null);
                }}
              >
                Téléverser la Decision
              </Button>
            )}
          </article>
        ))}
      </div>
      {selected && (
        <Modal
          title="Téléverser la Decision"
          subtitle={selected.requestReference}
          onClose={() => {
            if (!upload.isPending) setSelected(null);
          }}
          footer={
            <>
              <Button
                variant="secondary"
                disabled={upload.isPending}
                onClick={() => setSelected(null)}
              >
                Annuler
              </Button>
              <Button
                disabled={!file || upload.isPending}
                onClick={() => {
                  setError(null);
                  upload.mutate();
                }}
              >
                {upload.isPending ? 'Enregistrement…' : 'Enregistrer la Decision'}
              </Button>
            </>
          }
        >
          <div className="mt-4 space-y-3">
            {error && (
              <p role="alert" className="text-sm text-anac-danger">
                {error}
              </p>
            )}
            <label className="block space-y-2 text-sm">
              <span>Decision officielle</span>
              <input
                type="file"
                accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                disabled={upload.isPending}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <p className="text-xs text-anac-muted">
              Un seul téléversement officiel. Le Chef de service sélectionnera ensuite l’équipe
              définitive selon la Decision.
            </p>
          </div>
        </Modal>
      )}
    </main>
  );
}

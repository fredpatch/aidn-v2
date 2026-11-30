import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { countBuckets, INSPECTION_BUCKETS, OPERATIONAL_OWNERS } from '@aidn/shared';
import { Button } from '../../../../components/ui/button';
import { Modal } from '../../../../components/ui/modal';
import { apiErrorMessage } from '../../../../lib/axios';
import { markSiteVisitHeld } from '../../../../lib/api/site-inspection.api';
import type { InspectionExecutionView, InspectionExecutionResult, MarkInspectionPerformedCommand, SiteInspectionBundle, InspectionQueueResponse, SiteVisitView } from '../../../../lib/api/site-inspection.types';
import { queryKeys } from '../../../../lib/react-query/queryKeys';
import { useDossierReadOnly } from '../../components/DossierReadOnly';
import { formatDateTime } from '../helpers';

export default function InspectionExecutionCard({ execution, siteVisit, requestId, planId, documentVersionId, canMarkPerformed }: {
  execution: InspectionExecutionView; siteVisit: SiteVisitView | null; requestId?: string;
  planId?: number | null; documentVersionId?: number | null; canMarkPerformed: boolean;
}) {
  const client = useQueryClient();
  const readOnly = useDossierReadOnly();
  const id = useId();
  const [target, setTarget] = useState<{ meetingId: number; expectedPlanId: number; expectedDocumentVersionId: number } | null>(null);
  const [date, setDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<InspectionExecutionResult | null>(null);
  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.siteInspection.all }),
      client.invalidateQueries({ queryKey: queryKeys.requests.all }),
      client.invalidateQueries({ queryKey: queryKeys.phases.all }),
      client.invalidateQueries({ queryKey: queryKeys.analytics.all }),
    ]);
  }
  const mutation = useMutation({
    mutationFn: ({ meetingId, ...command }: MarkInspectionPerformedCommand & { meetingId: number }) => markSiteVisitHeld(meetingId, command),
    onSuccess: result => {
      setSaved(result); setTarget(null); setError(null);
      if (requestId) client.setQueryData<SiteInspectionBundle>(queryKeys.siteInspection.bundle(requestId), old => old ? { ...old, ...result, capabilities: { ...old.capabilities!, ...result.capabilities, canMarkInspectionPerformed: false } } : old);
      client.setQueryData<InspectionQueueResponse>(queryKeys.siteInspection.myQueue(), old => {
        if (!old) return old;
        const items = old.items.map(item => item.siteVisit.id === siteVisit?.id ? { ...item, ...result, bucket: 'result_incomplete' as const, actionKey: 'none' as const, state: 'waiting' as const, owner: OPERATIONAL_OWNERS.dossierTeam, blockReason: null, dueAt: null, capabilities: { canMarkInspectionPerformed: false } } : item);
        return { ...old, items, counts: countBuckets(INSPECTION_BUCKETS, items) };
      });
      void refresh();
    },
    onError: err => { setError(apiErrorMessage(err, 'Impossible d’enregistrer l’inspection réalisée.')); setTarget(null); void refresh(); },
  });
  const current = saved ?? execution;
  const canAct = canMarkPerformed && !readOnly && !saved && siteVisit?.status === 'scheduled' && !!planId && !!documentVersionId;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!target || mutation.isPending) return;
    const parsed = date ? new Date(date) : null;
    if (parsed && !Number.isFinite(parsed.getTime())) { setError('Renseignez une date valide.'); return; }
    mutation.mutate({ ...target, ...(parsed ? { performedAt: parsed.toISOString() } : {}) });
  }
  return <section className="card space-y-3" aria-label="Réalisation de l’inspection">
    <h2 className="text-sm font-medium">Inspection sur site</h2>
    {siteVisit && <p className="text-sm">{formatDateTime(siteVisit.scheduledAt)}{siteVisit.location && ` - ${siteVisit.location}`}</p>}
    {current.performedAt ? <><p className="text-sm">Inspection réalisée le {formatDateTime(current.performedAt)}</p><p className="text-xs text-anac-muted">Enregistrée dans AIDN le {formatDateTime(current.recordedAt)}</p></> : <p className="text-sm">{siteVisit?.status === 'held' ? 'Inspection réalisée (historique)' : 'Inspection programmée'}</p>}
    {canAct && <Button size="sm" onClick={() => { setError(null); setDate(''); setTarget({ meetingId: siteVisit!.id, expectedPlanId: planId!, expectedDocumentVersionId: documentVersionId! }); }}>Enregistrer l’inspection réalisée</Button>}
    {error && <p role="alert" className="text-sm text-anac-danger">{error}</p>}
    {target && <Modal title="Enregistrer l’inspection réalisée" onClose={() => { if (!mutation.isPending) setTarget(null); }}>
      <form onSubmit={submit} className="space-y-3">
        <p>Confirmez-vous que l’inspection a effectivement été réalisée ?</p>
        <label className="label" htmlFor={id}>Date de réalisation</label>
        <input id={id} className="input" type="datetime-local" value={date} onChange={e => setDate(e.target.value)} disabled={mutation.isPending} />
        <p className="text-xs text-anac-muted">Si aucune date n’est renseignée, l’heure du serveur sera utilisée.</p>
        <div className="flex gap-2"><Button type="submit" disabled={mutation.isPending}>Confirmer</Button><Button type="button" variant="secondary" disabled={mutation.isPending} onClick={() => setTarget(null)}>Annuler</Button></div>
      </form>
    </Modal>}
  </section>;
}

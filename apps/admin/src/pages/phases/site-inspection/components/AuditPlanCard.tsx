import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../../../components/ui/button';
import { Modal } from '../../../../components/ui/modal';
import FileLink from '../../../../components/files/FileLink';
import { useDossierReadOnly } from '../../components/DossierReadOnly';
import { apiErrorMessage } from '../../../../lib/axios';
import { queryKeys } from '../../../../lib/react-query/queryKeys';
import { fetchPrimaryReferenceCandidates, uploadAuditPlan, uploadFile } from '../api';
import { formatDateTime } from '../helpers';
import type { AuditPlanView, SiteInspectionBundle } from '../types';

const statusLabels = {
  pending_response: 'Plan transmis au postulant',
  confirmed: 'Plan confirmé par le postulant',
  revision_requested: 'Révision demandée par le postulant',
};

export default function AuditPlanCard({ bundle, requestId, canManagePlan }: {
  bundle: SiteInspectionBundle; requestId: string | undefined; canManagePlan: boolean;
}) {
  const plan = bundle.currentAuditPlan;
  const readOnly = useDossierReadOnly();
  const canUpload = canManagePlan && bundle.capabilities?.canUploadPlan === true && !readOnly;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const id = useId();
  const client = useQueryClient();
  const inspectors = useQuery({
    queryKey: ['site-inspection', 'primary-reference-candidates', requestId],
    queryFn: () => fetchPrimaryReferenceCandidates(requestId!),
    enabled: canManagePlan && !!requestId,
  });
  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: requestId ? queryKeys.siteInspection.bundle(requestId) : queryKeys.siteInspection.all }),
      client.invalidateQueries({ queryKey: queryKeys.requests.all }),
      client.invalidateQueries({ queryKey: queryKeys.payments.all }),
      client.invalidateQueries({ queryKey: queryKeys.phases.all }),
      client.invalidateQueries({ queryKey: queryKeys.dnCircuit.all }),
      client.invalidateQueries({ predicate: q => q.queryKey[0] === 'applicant-actions' || q.queryKey[0] === 'applicantActions' }),
    ]);
  }
  const mutation = useMutation({
    mutationFn: async (values: FormData) => {
      if (!file || !canUpload || !bundle.phase) throw new Error('Plan indisponible.');
      const start = new Date(String(values.get('plannedStartAt')));
      const endValue = String(values.get('plannedEndAt'));
      const end = endValue ? new Date(endValue) : null;
      if (end && end <= start) throw new Error('La date de fin doit être postérieure à la date de début.');
      const uploaded = await uploadFile(file);
      await uploadAuditPlan({
        phaseId: bundle.phase.id, uploadAssetId: uploaded.uploadAssetId,
        expectedCurrentPlanId: plan?.planId ?? null,
        plannedStartAt: start.toISOString(), plannedEndAt: end?.toISOString() ?? null,
        location: String(values.get('location')).trim(), scope: String(values.get('scope')).trim(),
        assignedInspectorId: Number(values.get('assignedInspectorId')),
      });
    },
    onSuccess: async () => { setOpen(false); setFile(null); await refresh(); },
    onError: async err => {
      setError(err instanceof Error && err.message.startsWith('La date de fin') ? err.message : apiErrorMessage(err, 'Impossible de transmettre le plan d’audit. Veuillez réessayer.'));
      await refresh();
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || mutation.isPending) return;
    if (!file.name.toLowerCase().endsWith('.pdf') || (file.type && file.type !== 'application/pdf')) {
      setError('Sélectionnez un document PDF.'); return;
    }
    setError(null);
    mutation.mutate(new FormData(event.currentTarget));
  }
  function close() { if (!mutation.isPending) { setOpen(false); setFile(null); setError(null); } }
  const engaged = ['awaiting_payment', 'proof_pending_validation', 'payment_validated'].includes(bundle.planningStage ?? '') || !!bundle.payment?.invoiceFileUrl;
  return (
    <section className="card space-y-3" aria-label="Plan d’audit">
      <h2 className="text-sm font-medium text-anac-navy">Plan d’audit</h2>
      {plan ? <>
        <p className="text-sm font-medium">{statusLabels[plan.applicantStatus]}</p>
        {plan.applicantStatus === 'pending_response' && <p className="text-xs text-anac-muted">En attente de réponse</p>}
        <p className="text-sm">Version {plan.versionNumber}</p>
        <dl className="space-y-1 text-xs">
          <div><dt className="font-medium">Date / période</dt><dd>{formatDateTime(plan.plannedStartAt)}{plan.plannedEndAt && ` - ${formatDateTime(plan.plannedEndAt)}`}</dd></div>
          <div><dt className="font-medium">Lieu</dt><dd>{plan.location}</dd></div>
          <div><dt className="font-medium">Périmètre</dt><dd className="whitespace-pre-wrap">{plan.scope}</dd></div>
          <div><dt className="font-medium">Référent du créneau</dt><dd>{inspectors.data?.find(i => i.id === plan.assignedInspectorId)?.fullName ?? `Référence #${plan.assignedInspectorId}`}</dd></div>
          <div><dt className="font-medium">Date de transmission</dt><dd>{formatDateTime(plan.uploadedAt)}</dd></div>
        </dl>
        <FileLink address={plan.documentAddress}>Consulter le plan d’audit</FileLink>
        {plan.respondedAt && <p className="text-xs">{plan.applicantStatus === 'confirmed' ? 'Confirmé le' : 'Réponse le'} {formatDateTime(plan.respondedAt)}</p>}
        {plan.applicantStatus === 'revision_requested' && <div className="rounded border border-anac-border p-3 text-sm"><p className="font-medium">Motif :</p><p className="whitespace-pre-wrap">{plan.applicantComment}</p></div>}
        {plan.applicantStatus === 'confirmed' && (engaged || bundle.planningStage === 'invoice_available') && <p className="text-xs">{engaged ? 'Facturation engagée' : 'Facturation disponible'}</p>}
      </> : bundle.planningStage === 'historical_continuation' ? <p className="text-xs text-anac-muted">Aucun plan d’audit transmis. Le paiement existant se poursuit.</p> : <>
        <p className="text-sm font-medium">Plan d’audit à transmettre</p>
        <p className="text-xs text-anac-muted">Téléversez le plan d’audit déjà validé en interne avant sa transmission au postulant.</p>
      </>}
      {canUpload && <Button size="sm" onClick={() => { setError(null); setOpen(true); }}>{plan ? 'Téléverser une nouvelle version' : 'Téléverser le plan validé'}</Button>}
      {canManagePlan && !!bundle.auditPlanHistory?.length && <details className="text-xs"><summary className="cursor-pointer">Versions précédentes ({bundle.auditPlanHistory.length})</summary><div className="mt-2 space-y-3">{bundle.auditPlanHistory.map(previous => <History key={previous.planId} plan={previous} />)}</div></details>}
      {open && <Modal title="Téléverser le plan d’audit validé" subtitle="Le document téléversé sera immédiatement disponible pour le postulant." onClose={close} className="max-h-[90vh] overflow-y-auto">
        <form onSubmit={submit} className="space-y-3" aria-busy={mutation.isPending}>
          <p className="text-xs text-anac-muted">Téléversez le plan d’audit déjà validé en interne avant sa transmission au postulant.</p>
          <div><label className="label" htmlFor={`${id}-pdf`}>Document PDF</label><input id={`${id}-pdf`} type="file" accept=".pdf,application/pdf" disabled={mutation.isPending} onChange={e => setFile(e.target.files?.[0] ?? null)} /></div>
          <div><label className="label" htmlFor={`${id}-start`}>Date de début</label><input className="input" id={`${id}-start`} name="plannedStartAt" type="datetime-local" required disabled={mutation.isPending} /></div>
          <div><label className="label" htmlFor={`${id}-end`}>Date de fin (optionnelle)</label><input className="input" id={`${id}-end`} name="plannedEndAt" type="datetime-local" disabled={mutation.isPending} /></div>
          <div><label className="label" htmlFor={`${id}-location`}>Lieu</label><input className="input" id={`${id}-location`} name="location" required maxLength={500} pattern=".*\S.*" disabled={mutation.isPending} /></div>
          <div><label className="label" htmlFor={`${id}-scope`}>Périmètre</label><textarea className="input" id={`${id}-scope`} name="scope" required maxLength={4000} disabled={mutation.isPending} /></div>
          <div><label className="label" htmlFor={`${id}-inspector`}>Référent du créneau</label><select className="input" id={`${id}-inspector`} name="assignedInspectorId" required disabled={mutation.isPending || inspectors.isLoading} defaultValue=""><option value="">Sélectionner un membre de l’équipe</option>{inspectors.data?.map(inspector => <option key={inspector.id} value={inspector.id}>{inspector.fullName}</option>)}</select>{inspectors.isError && <p role="alert" className="text-xs text-anac-danger">Impossible de charger les inspecteurs.</p>}</div>
          {error && <p role="alert" className="text-sm text-anac-danger">{error}</p>}
          <div className="flex justify-end gap-2"><Button variant="secondary" type="button" disabled={mutation.isPending} onClick={close}>Annuler</Button><Button type="submit" disabled={!file || mutation.isPending || inspectors.isError}>{mutation.isPending ? 'Transmission…' : 'Téléverser le plan d’audit validé'}</Button></div>
        </form>
      </Modal>}
    </section>
  );
}
function History({ plan }: { plan: AuditPlanView }) {
  return <div className="space-y-1 border-t border-anac-border pt-2"><p>Version {plan.versionNumber} - {statusLabels[plan.applicantStatus]}</p>{plan.respondedAt && <p>Réponse le {formatDateTime(plan.respondedAt)}</p>}{plan.applicantComment && <p className="whitespace-pre-wrap">Motif : {plan.applicantComment}</p>}<FileLink address={plan.documentAddress}>Consulter la version {plan.versionNumber}</FileLink></div>;
}

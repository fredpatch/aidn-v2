import { useEffect, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { SectionCard } from '../../../components/request/SectionCard';
import { Modal } from '../../../components/ui/modal';
import FileLink from '../../../components/files/FileLink';
import type { ApplicantAuditPlan, SiteInspectionBundle } from '../../../lib/api/requests.types';
import { confirmInspectionAuditPlan, requestInspectionAuditPlanRevision } from '../../../lib/api/requests.api';
import { formatDateTime } from '../../../lib/format';
import { apiErrorMessage } from '../../../lib/axios';
import { notify } from '../../../lib/notify';
import { useHashScroll } from '../../../lib/useHashScroll';

export function InspectionAuditPlanCard({ plan: currentPlan, capabilities, readOnly, refresh }: {
  plan: ApplicantAuditPlan;
  capabilities: SiteInspectionBundle['capabilities'];
  readOnly: boolean;
  refresh: () => Promise<void>;
}) {
  useHashScroll('plan-audit');
  const [dialog, setDialog] = useState<'confirm' | 'revision' | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [successfulResponse, setSuccessfulResponse] = useState<ApplicantAuditPlan | null>(null);
  const plan = successfulResponse?.planId === currentPlan.planId && successfulResponse.documentVersionId === currentPlan.documentVersionId
    ? successfulResponse : currentPlan;
  const revisionRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setDialog(null); setReason(''); setSuccessfulResponse(null); }, [currentPlan.planId, currentPlan.documentVersionId]);
  const pending = plan.applicantStatus === 'pending_response' && !readOnly;
  const canConfirm = pending && capabilities?.canConfirmPlan === true;
  const canRevise = pending && capabilities?.canRequestRevision === true;

  async function respond() {
    if (busy || (dialog === 'revision' && (!reason.trim() || reason.trim().length > 2000))) return;
    setBusy(true);
    setMessage('');
    try {
      const response = dialog === 'confirm'
        ? await confirmInspectionAuditPlan(plan.planId, plan.documentVersionId)
        : await requestInspectionAuditPlanRevision(plan.planId, plan.documentVersionId, reason.trim());
      setSuccessfulResponse(response);
      notify.success(dialog === 'confirm' ? 'Plan d’audit confirmé' : 'Votre demande a été transmise à la DN.');
      setDialog(null);
      await refresh();
    } catch (error) {
      const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
      const code = response?.data?.code;
      const text = code === 'AUDIT_PLAN_STALE'
        ? 'Une nouvelle version du plan est disponible. Veuillez la consulter avant de répondre.'
        : code === 'MEETING_SLOT_CONFLICT'
          ? 'Le créneau prévu n’est plus disponible. La DN doit mettre à jour le plan d’audit.'
          : apiErrorMessage(error, 'Impossible de répondre au plan d’audit.');
      setMessage(text);
      notify.error(text);
      if (response?.status === 409) { setDialog(null); await refresh(); }
    } finally { setBusy(false); }
  }

  return (
    <div id="plan-audit" className="scroll-mt-4" aria-busy={busy}>
      <SectionCard icon={FileText} title="Plan d’audit">
        <div className="mt-3 space-y-3 text-sm">
          {plan.versionNumber > 1 && pending && <p role="status">Une nouvelle version du plan d’audit est disponible.</p>}
          <p className="font-semibold">Version {plan.versionNumber}</p>
          <dl className="grid gap-2 sm:grid-cols-2">
            <div><dt className="text-anac-muted">Date / période</dt><dd>{formatDateTime(plan.plannedStartAt)}{plan.plannedEndAt && ` - ${formatDateTime(plan.plannedEndAt)}`}</dd></div>
            <div><dt className="text-anac-muted">Lieu</dt><dd>{plan.location}</dd></div>
            <div className="sm:col-span-2"><dt className="text-anac-muted">Périmètre</dt><dd className="whitespace-pre-wrap">{plan.scope}</dd></div>
          </dl>
          <div className="flex gap-4"><FileLink address={plan.documentAddress}>Consulter</FileLink><FileLink address={plan.documentAddress} download>Télécharger</FileLink></div>
          {plan.applicantStatus === 'confirmed' && <div role="status"><p className="font-semibold text-anac-success">Plan d’audit confirmé</p>{plan.respondedAt && <p>Confirmé le {formatDateTime(plan.respondedAt)}</p>}</div>}
          {plan.applicantStatus === 'revision_requested' && <div><p className="font-semibold">Révision demandée</p><p>Votre demande a été transmise à la DN.</p><p className="mt-2 text-anac-muted">Motif :</p><p className="whitespace-pre-wrap">{plan.applicantComment}</p></div>}
          {(canConfirm || canRevise) && <div><p className="mb-2 font-semibold">Votre réponse</p><div className="flex flex-wrap gap-2">
            {canConfirm && <button type="button" className="btn-primary rounded px-3 py-1.5" disabled={busy} onClick={() => setDialog('confirm')}>Confirmer le plan</button>}
            {canRevise && <button type="button" className="btn-secondary rounded px-3 py-1.5" disabled={busy} onClick={() => { setReason(''); setDialog('revision'); }}>Demander une révision</button>}
          </div></div>}
          {message && <p role="alert" className="text-anac-danger">{message}</p>}
        </div>
      </SectionCard>
      {dialog && <Modal title={dialog === 'confirm' ? 'Confirmer le plan d’audit ?' : 'Demander une révision'} onClose={() => { if (!busy) setDialog(null); }} initialFocusRef={dialog === 'revision' ? revisionRef : undefined}>
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void respond(); }} aria-busy={busy}>
          {dialog === 'confirm' ? <p className="text-sm">En confirmant, vous indiquez avoir pris connaissance du plan transmis et l’accepter.</p> : <div><label className="label" htmlFor="audit-plan-revision-reason">Motif de la demande de révision *</label><textarea ref={revisionRef} id="audit-plan-revision-reason" className="input min-h-[100px]" value={reason} onChange={(event) => setReason(event.target.value)} required maxLength={2000} disabled={busy} /></div>}
          <div className="flex justify-end gap-2"><button type="button" className="btn-secondary rounded px-3 py-1.5" disabled={busy} onClick={() => setDialog(null)}>Annuler</button><button type="submit" className="btn-primary rounded px-3 py-1.5" disabled={busy || (dialog === 'revision' && !reason.trim())}>{busy ? 'Envoi…' : dialog === 'confirm' ? 'Confirmer' : 'Envoyer la demande'}</button></div>
        </form>
      </Modal>}
    </div>
  );
}

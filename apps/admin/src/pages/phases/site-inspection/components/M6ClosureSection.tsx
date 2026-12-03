import { useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { Button } from '../../../../components/ui/button';
import { Modal } from '../../../../components/ui/modal';
import FileLink from '../../../../components/files/FileLink';
import { cancelM6ClosureAttempt, depositM6ClosureCourrier, recoverLegacyM6ClosureCircuit, type ResultEvidenceResult } from '../../../../lib/api/site-inspection.api';
import type { M6ClosureView } from '../../../../lib/api/site-inspection.types';
import { uploadFile } from '../../../../lib/uploads';

const BLOCKER_LABELS: Record<string, string> = {
  result_not_completed: 'Le dossier de résultat n’est pas encore publié.',
  pac_not_accepted: 'Tous les PAC requis ne sont pas encore acceptés.',
  result_integrity_broken: 'Le dossier de résultat ne passe plus les contrôles d’intégrité.',
  legacy_closure_circuit_active: 'Un ancien circuit de clôture est encore ouvert.',
  dossier_closed: 'Le dossier est fermé.',
};
const ANOMALY_LABELS: Record<string, string> = {
  m6_closed_without_trusted_closure: 'La phase M6 est clôturée sans courrier de clôture signé enregistré.',
  m7_without_trusted_closure: 'La délivrance existe sans courrier de clôture signé enregistré.',
  generic_circuit_signed_returned: 'Un ancien circuit de clôture signé existe pour cette phase.',
  attempt_circuit_incoherent: 'Le circuit de la tentative en cours est incohérent.',
  multiple_active_circuits: 'Plusieurs circuits de clôture sont ouverts.',
  trusted_closure_evidence_invalid: 'Le courrier signé ou le courrier déposé ne passe plus les contrôles d’intégrité.',
};

type Dialog = { kind: 'cancel'; closureId: number } | { kind: 'recover'; circuitId: number };

/** INSPECTION-V2F - FB-24 closure courrier, displayed from the server
 *  projection only. Deposit is internal; the DG circuit and its signed return
 *  run from the Courriers inbox (F2), which closes M6. Read-only once closed. */
export default function M6ClosureSection({ closure, requestId, readOnly, busy, run }: {
  closure: M6ClosureView;
  requestId?: string;
  readOnly: boolean;
  busy: boolean;
  run: (action: () => Promise<ResultEvidenceResult>) => Promise<boolean>;
}) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const close = () => { if (!busy) { setDialog(null); setReason(''); setReasonError(null); } };

  async function deposit(file: File | undefined) {
    if (!file || !requestId) return;
    await run(async () => depositM6ClosureCourrier(requestId, (await uploadFile(file, 'site-inspection')).uploadAssetId));
  }
  async function submitReason(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog) return;
    const normalized = reason.trim().replace(/\s+/g, ' ');
    if (!normalized) { setReasonError('Le motif de l’annulation est obligatoire.'); return; }
    const succeeded = await run(() => dialog.kind === 'cancel'
      ? cancelM6ClosureAttempt(dialog.closureId, normalized)
      : recoverLegacyM6ClosureCircuit(dialog.circuitId, normalized));
    if (succeeded) { setDialog(null); setReason(''); setReasonError(null); }
  }

  const active = closure.activeAttempt;
  return <div className="rounded-lg border border-anac-border p-3" aria-label="Courrier de clôture M6">
    <h3 className="text-sm font-semibold text-anac-navy">Courrier de clôture M6</h3>

    {closure.state === 'not_ready' && <div className="mt-2 space-y-2">
      <p className="flex items-center gap-1 text-sm text-amber-800"><AlertTriangle size={14} />Circuit de clôture non disponible</p>
      {closure.blockers.length > 0 && <ul className="list-disc space-y-1 pl-5 text-xs text-amber-900">
        {closure.blockers.map(blocker => <li key={blocker}>{BLOCKER_LABELS[blocker] ?? blocker}</li>)}
      </ul>}
      {!readOnly && closure.capabilities.canRecoverLegacyCircuit && closure.legacyCircuit && <Button size="sm" variant="secondary" disabled={busy}
        onClick={() => setDialog({ kind: 'recover', circuitId: closure.legacyCircuit!.id })}>Annuler l’ancien circuit</Button>}
    </div>}

    {closure.state === 'ready_for_courrier' && <div className="mt-2 space-y-2">
      <p className="flex items-center gap-1 text-sm text-anac-success"><CheckCircle2 size={14} />Prêt pour le courrier de clôture</p>
      <p className="text-xs text-anac-muted">Déposez la version officielle finalisée. Elle part dans le circuit de signature DG et n’est pas transmise au postulant.</p>
      {!readOnly && closure.capabilities.canDeposit && <label className="inline-block cursor-pointer text-sm font-medium text-anac-blue underline">Déposer le courrier de clôture
        <input className="sr-only" aria-label="PDF du courrier de clôture M6" type="file" accept="application/pdf" disabled={busy} onChange={event => { const picked = event.target.files?.[0]; event.target.value = ''; void deposit(picked); }} />
      </label>}
    </div>}

    {closure.state === 'awaiting_dg_signature' && active && <div className="mt-2 space-y-2">
      <p className="flex items-center gap-1 text-sm text-anac-navy"><Clock size={14} />{closure.circuitStatus === 'in_signature_circuit' ? 'En signature DG' : 'Courrier déposé - en attente du circuit DG'}</p>
      <p className="text-xs text-anac-muted">Déposé le {new Date(active.depositedAt).toLocaleDateString('fr-FR')}
        {active.officialDocument && <> · <FileLink address={active.officialDocument.fileUrl} download>Télécharger le courrier déposé</FileLink></>}
        {!active.officialDocument && ' · Document à vérifier'}</p>
      {!readOnly && closure.capabilities.canCancel && <Button size="sm" variant="secondary" disabled={busy}
        onClick={() => setDialog({ kind: 'cancel', closureId: active.id })}>Annuler la tentative</Button>}
    </div>}

    {closure.state === 'closed' && active && <div className="mt-2 space-y-2">
      <p className="flex items-center gap-1 text-sm text-anac-success"><CheckCircle2 size={14} />Courrier signé reçu - Phase M6 clôturée</p>
      <p className="text-xs text-anac-muted">Clôturée le {active.completedAt ? new Date(active.completedAt).toLocaleDateString('fr-FR') : '-'}</p>
      <p className="text-xs text-anac-muted">
        {active.officialDocument ? <FileLink address={active.officialDocument.fileUrl} download>Courrier officiel déposé</FileLink> : 'Courrier officiel à vérifier'}
        {' · '}
        {active.signedDocument ? <FileLink address={active.signedDocument.fileUrl} download>Courrier signé par le DG</FileLink> : 'Courrier signé à vérifier'}
      </p>
    </div>}

    {closure.state === 'anomaly' && <div className="mt-2 space-y-1">
      <p className="flex items-center gap-1 text-sm text-anac-danger"><AlertTriangle size={14} />Clôture M6 à vérifier (lecture seule)</p>
      <ul className="list-disc space-y-1 pl-5 text-xs text-anac-danger">
        {closure.anomalies.map(anomaly => <li key={anomaly}>{ANOMALY_LABELS[anomaly] ?? anomaly}</li>)}
      </ul>
    </div>}

    {closure.attemptHistory.length > 0 && <ul className="mt-3 space-y-1 border-t border-anac-border pt-2 text-xs text-anac-muted" aria-label="Tentatives de clôture annulées">
      {closure.attemptHistory.map(attempt => <li key={attempt.id}>
        Tentative du {new Date(attempt.depositedAt).toLocaleDateString('fr-FR')} annulée le {attempt.cancelledAt ? new Date(attempt.cancelledAt).toLocaleDateString('fr-FR') : '-'}
        {attempt.cancelReason && <> · Motif : {attempt.cancelReason}</>}
        {attempt.officialDocument && <> · <FileLink address={attempt.officialDocument.fileUrl} download>Courrier</FileLink></>}
      </li>)}
    </ul>}

    {dialog && <Modal title={dialog.kind === 'cancel' ? 'Annuler la tentative de clôture' : 'Annuler l’ancien circuit de clôture'} onClose={close}>
      <form onSubmit={submitReason} className="space-y-4">
        <p className="text-sm text-anac-text">{dialog.kind === 'cancel'
          ? 'Le courrier déposé reste conservé dans l’historique. Un nouveau courrier pourra ensuite être déposé.'
          : 'Cet ancien circuit non signé sera annulé pour permettre le courrier de clôture M6. Aucune clôture ne sera enregistrée.'}</p>
        <label className="block text-sm font-medium text-anac-navy">Motif de l’annulation
          <textarea aria-label="Motif de l’annulation" value={reason} onChange={event => setReason(event.target.value)} maxLength={2000} rows={4} className="input mt-2 h-auto py-2" />
        </label>
        {reasonError && <p role="alert" className="text-sm text-anac-danger">{reasonError}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={close}>Retour</Button>
          <Button type="submit" disabled={busy}>Confirmer l’annulation</Button>
        </div>
      </form>
    </Modal>}
  </div>;
}

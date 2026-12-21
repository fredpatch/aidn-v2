import { useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Plus } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '../../../../components/ui/button';
import { Modal } from '../../../../components/ui/modal';
import FileLink from '../../../../components/files/FileLink';
import { apiErrorMessage } from '../../../../lib/axios';
import {
  createInspectionFnc,
  recordClosureMeetingPreparedCr,
  recordClosureMeetingSignedReturn,
  recordInspectionFncDocument,
  recordSupervisionReport,
  reviewPacSubmission,
  updateInspectionFnc,
} from '../../../../lib/api/site-inspection.api';
import type { InspectionFncView, InspectionQueueResponse, InspectionResultEvidenceView, PacReadinessView, SiteInspectionBundle } from '../../../../lib/api/site-inspection.types';
import type { ResultEvidenceResult } from '../../../../lib/api/site-inspection.api';
import { uploadFile } from '../../../../lib/uploads';
import { createClientId } from '../../../../lib/client-id';
import { queryKeys } from '../../../../lib/react-query/queryKeys';
import { useDossierReadOnly } from '../../components/DossierReadOnly';
import M6ClosureSection from './M6ClosureSection';

const FNC_DESCRIPTION_REQUIRED = 'La description de la non-conformité est obligatoire.';

export default function InspectionResultEvidenceCard({ phaseId, requestId, evidence }: { phaseId: number; requestId?: string; evidence: InspectionResultEvidenceView }) {
  const client = useQueryClient();
  const readOnly = useDossierReadOnly();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [review, setReview] = useState<{ submissionId: number; decision: 'accepted' | 'revision_requested' } | null>(null);
  const [reviewReason, setReviewReason] = useState('');

  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.siteInspection.all }),
      client.invalidateQueries({ queryKey: queryKeys.siteInspection.myQueue() }),
    ]);
  }
  function retainAuthoritative(result: ResultEvidenceResult) {
    if (requestId) client.setQueryData<SiteInspectionBundle>(queryKeys.siteInspection.bundle(requestId), old => old ? { ...old, resultEvidence: result.resultEvidence } : old);
    client.setQueryData<InspectionQueueResponse>(queryKeys.siteInspection.myQueue(), old => old ? {
      ...old,
      items: old.items.map(item => item.phaseId === phaseId ? { ...item, resultEvidence: result.resultEvidence } : item),
    } : old);
  }
  async function run(action: () => Promise<ResultEvidenceResult>) {
    setBusy(true); setError(null);
    try {
      retainAuthoritative(await action());
      try { await refresh(); } catch (cause) { setError(apiErrorMessage(cause, 'L’état a été enregistré, mais l’actualisation a échoué.')); }
      return true;
    } catch (cause) {
      setError(apiErrorMessage(cause, 'Impossible d’enregistrer la preuve de résultat.'));
      try { await refresh(); } catch { /* Keep the last authoritative cache; never replay a mutation. */ }
      return false;
    } finally { setBusy(false); }
  }

  async function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review) return;
    const reason = reviewReason.trim().replace(/\s+/g, ' ');
    if (review.decision === 'revision_requested' && !reason) {
      setError('Le motif de révision est obligatoire.');
      return;
    }
    const succeeded = await run(() => reviewPacSubmission(review.submissionId,
      review.decision === 'accepted' ? { decision: 'accepted' } : { decision: 'revision_requested', reason }));
    if (succeeded) { setReview(null); setReviewReason(''); }
  }
  async function supervision(file: File | undefined) {
    if (!file) return;
    await run(async () => {
      const asset = await uploadFile(file, 'site-inspection');
      return recordSupervisionReport(phaseId, { uploadAssetId: asset.uploadAssetId, expectedRevision: evidence.revision, expectedDocumentVersionId: evidence.supervisionReport.documentVersionId });
    });
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const description = String(form.get('description') ?? '').trim();
    if (!description) { setError(FNC_DESCRIPTION_REQUIRED); return; }
    const pdfInput = event.currentTarget.elements.namedItem('pdf');
    const file = pdfInput instanceof HTMLInputElement ? pdfInput.files?.[0] : undefined;
    await run(async () => {
      const uploadAssetId = file && file.size ? (await uploadFile(file, 'site-inspection')).uploadAssetId : undefined;
      const result = await createInspectionFnc(phaseId, {
        // ANO-13 - no secure-context dependency (plain-HTTP staging).
        clientCreationId: createClientId(),
        businessReference: String(form.get('reference') ?? '').trim() || null,
        description, ...(uploadAssetId ? { uploadAssetId } : {}), expectedRevision: evidence.revision,
      });
      setAdding(false);
      return result;
    });
  }
  async function update(event: FormEvent<HTMLFormElement>, fnc: InspectionFncView) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const description = String(form.get('description') ?? '').trim();
    if (!description) { setError(FNC_DESCRIPTION_REQUIRED); return; }
    await run(async () => {
      const result = await updateInspectionFnc(fnc.id, { businessReference: String(form.get('reference') ?? '').trim() || null, description, expectedRevision: evidence.revision });
      setEditing(null);
      return result;
    });
  }
  async function fncPdf(fnc: InspectionFncView, file: File | undefined) {
    if (!file) return;
    await run(async () => {
      const asset = await uploadFile(file, 'site-inspection');
      return recordInspectionFncDocument(fnc.id, { uploadAssetId: asset.uploadAssetId, expectedRevision: evidence.revision, expectedDocumentVersionId: fnc.documentVersionId });
    });
  }

  async function closurePrepared(file: File | undefined) {
    if (!file) return;
    await run(async () => {
      const asset = await uploadFile(file, 'site-inspection');
      return recordClosureMeetingPreparedCr(phaseId, {
        uploadAssetId: asset.uploadAssetId,
        expectedRevision: evidence.revision,
        expectedDocumentVersionId: evidence.closureMeetingReport.prepared.documentVersionId,
      });
    });
  }

  async function closureSigned(file: File | undefined) {
    const preparedVersionId = evidence.closureMeetingReport.prepared.documentVersionId;
    if (!file || preparedVersionId === null) return;
    await run(async () => {
      const asset = await uploadFile(file, 'site-inspection');
      return recordClosureMeetingSignedReturn(phaseId, {
        uploadAssetId: asset.uploadAssetId,
        expectedRevision: evidence.revision,
        expectedPreparedDocumentVersionId: preparedVersionId,
      });
    });
  }

  const ready = evidence.evidenceStage === 'result_evidence_ready_for_closure_cr';
  const complete = evidence.completeness.complete;
  return <section className="card space-y-4" aria-label="Preuves de résultat de l’inspection" data-request-id={requestId}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-sm font-semibold text-anac-navy">Preuves de résultat</h2><p className="mt-1 text-xs text-anac-muted">Rapport de supervision et fiches de non-conformité individuelles</p></div>
      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${ready ? 'bg-anac-success/10 text-anac-success' : 'bg-amber-50 text-amber-800'}`}>
        {complete || ready ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}{complete ? 'Dossier de résultat complet : phase en cours' : ready ? 'Résultat à finaliser' : 'Dossier de résultat incomplet'}
      </span>
    </div>
    {/* ANO-14 - evidence readiness is NOT M6 closure readiness: before the
        result is published, announce the PAC requirement it will create. */}
    {!evidence.completedAt && evidence.fncCount > 0 && <div role="note" aria-label="PAC à venir" className="rounded-lg border border-anac-blue/20 bg-anac-blue/5 px-3 py-2 text-sm text-anac-navy">
      <p className="font-medium">{evidence.fncCount === 1 ? '1 PAC sera requis après publication du résultat.' : `${evidence.fncCount} PAC seront requis après publication du résultat.`}</p>
      <p className="mt-1 text-xs text-anac-muted">La clôture de la phase restera bloquée jusqu’à l’acceptation de tous les PAC.</p>
    </div>}
    {error && <p role="alert" className="rounded border border-anac-danger/20 bg-anac-danger/5 px-3 py-2 text-sm text-anac-danger">{error}</p>}
    {!complete && evidence.completeness.blockers.length > 0 && <ul className="list-disc space-y-1 rounded-lg border border-amber-200 bg-amber-50 py-3 pl-8 pr-4 text-sm text-amber-900">
      {evidence.completeness.blockers.map(blocker => <li key={blocker}>{blockerLabel(blocker, evidence.fncs)}</li>)}
    </ul>}
    <div className="rounded-lg border border-anac-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-medium">Rapport de supervision</h3><p className="text-xs text-anac-muted">{evidence.supervisionReport.present ? evidence.supervisionReport.document?.originalName : 'PDF obligatoire manquant'}</p></div>
        <div className="flex items-center gap-2">{evidence.supervisionReport.document && <FileLink address={evidence.supervisionReport.document.fileUrl} download>Télécharger</FileLink>}
          {!readOnly && (evidence.capabilities.canUploadSupervisionReport || evidence.capabilities.canReplaceSupervisionReport) && <label className="cursor-pointer text-sm font-medium text-anac-blue underline">{evidence.supervisionReport.present ? 'Remplacer le PDF' : 'Ajouter le PDF'}<input className="sr-only" aria-label="PDF du rapport de supervision" type="file" accept="application/pdf" disabled={busy} onChange={event => void supervision(event.target.files?.[0])} /></label>}
        </div></div>
    </div>
    <div className="flex items-center justify-between"><div><h3 className="text-sm font-semibold text-anac-navy">FNC individuelles</h3><p className="text-xs text-anac-muted">{evidence.fncCount} FNC · {evidence.fncIncompleteCount} sans PDF</p></div>
      {!readOnly && evidence.capabilities.canCreateFnc && <Button size="sm" variant="secondary" disabled={busy} onClick={() => setAdding(value => !value)}><Plus size={14} />Ajouter une FNC</Button>}
    </div>
    {adding && <FncForm busy={busy} onSubmit={create} onCancel={() => setAdding(false)} />}
    {evidence.fncs.length === 0 ? <p className="rounded-lg border border-dashed border-anac-border px-3 py-4 text-center text-sm text-anac-muted">Aucune FNC déclarée : zéro FNC est un résultat valide.</p> : <div className="space-y-3">{evidence.fncs.map((fnc, index) => <article key={fnc.id} className="rounded-lg border border-anac-border p-3" aria-label={`FNC ${index + 1}`}>
      {editing === fnc.id ? <FncForm fnc={fnc} busy={busy} onSubmit={event => update(event, fnc)} onCancel={() => setEditing(null)} /> : <>
        <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs font-semibold uppercase tracking-wide text-anac-muted">FNC {index + 1}{fnc.businessReference ? ` · ${fnc.businessReference}` : ''}</p><p className="mt-1 whitespace-pre-wrap text-sm text-anac-text">{fnc.description}</p></div><span className={`text-xs font-medium ${fnc.hasDocument ? 'text-anac-success' : 'text-amber-800'}`}>{fnc.hasDocument ? 'PDF documenté' : 'PDF individuel manquant'}</span></div>
        <div className="mt-3 flex flex-wrap items-center gap-3">{fnc.document && <FileLink address={fnc.document.fileUrl} download>Télécharger le PDF FNC {index + 1}</FileLink>}
          {!readOnly && evidence.capabilities.canEditFnc && <button type="button" className="text-sm text-anac-blue underline" disabled={busy} onClick={() => setEditing(fnc.id)}>Corriger les métadonnées</button>}
          {!readOnly && (fnc.hasDocument ? evidence.capabilities.canReplaceFncDocument : evidence.capabilities.canUploadFncDocument) && <label className="cursor-pointer text-sm text-anac-blue underline">{fnc.hasDocument ? 'Remplacer son PDF' : 'Joindre son PDF'}<input className="sr-only" aria-label={`PDF de la FNC ${index + 1}`} type="file" accept="application/pdf" disabled={busy} onChange={event => void fncPdf(fnc, event.target.files?.[0])} /></label>}
        </div></>}
      {fnc.pac && <div className="mt-3 border-t border-anac-border pt-3">
        <p className="text-sm font-semibold text-anac-navy">{fnc.pac.pacState === 'awaiting_submission' ? 'PAC requis' : fnc.pac.pacState === 'submitted' ? 'PAC soumis' : fnc.pac.pacState === 'revision_requested' ? 'Révision du PAC demandée' : 'PAC accepté'}</p>
        {fnc.pac.submissionHistory.length > 0 && <ul className="mt-2 space-y-2 text-xs text-anac-muted" aria-label={`Historique PAC FNC ${index + 1}`}>{fnc.pac.submissionHistory.map(submission => <li key={submission.id}>
          <p>Révision {submission.revisionNumber} · Soumise le {new Date(submission.submittedAt).toLocaleDateString('fr-FR')}{submission.file && <> · <FileLink address={submission.file.fileUrl} download>Télécharger le PAC</FileLink></>}</p>
          <p>{submission.reviewDecision === null ? 'Examen en attente' : submission.reviewDecision === 'accepted' ? `Acceptée le ${new Date(submission.reviewedAt!).toLocaleDateString('fr-FR')}` : `Révision demandée le ${new Date(submission.reviewedAt!).toLocaleDateString('fr-FR')}`}</p>
          {submission.reviewReason && <p>Motif: {submission.reviewReason}</p>}
        </li>)}</ul>}
        {!readOnly && fnc.pac.canTeamReviewPac && fnc.pac.currentSubmission && <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => { setReviewReason(''); setReview({ submissionId: fnc.pac!.currentSubmission!.id, decision: 'accepted' }); }}>Accepter le PAC</Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => { setReviewReason(''); setReview({ submissionId: fnc.pac!.currentSubmission!.id, decision: 'revision_requested' }); }}>Demander une révision</Button>
        </div>}
      </div>}
    </article>)}</div>}
    <div className="rounded-lg border border-anac-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-anac-navy">CR de réunion de clôture</h3>
          <p className="mt-1 text-xs text-anac-muted">{evidence.closureMeetingReport.signed.present ? 'CR signé retourné et final' : evidence.closureMeetingReport.prepared.present ? 'CR transmis au postulant' : 'Aucun CR transmis'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {evidence.closureMeetingReport.final && <FileLink address={evidence.closureMeetingReport.final.fileUrl} download>Télécharger le CR final</FileLink>}
          {!evidence.closureMeetingReport.final && evidence.closureMeetingReport.prepared.document && <FileLink address={evidence.closureMeetingReport.prepared.document.fileUrl} download>Télécharger le CR transmis</FileLink>}
          {!readOnly && (evidence.capabilities.canUploadClosurePreparedCr || evidence.capabilities.canReplaceClosurePreparedCr) && <label className="cursor-pointer text-sm font-medium text-anac-blue underline">{evidence.closureMeetingReport.prepared.present ? 'Remplacer le CR transmis' : 'Transmettre le CR validé'}<input className="sr-only" aria-label="PDF du CR de réunion de clôture validé" type="file" accept="application/pdf" disabled={busy} onChange={event => void closurePrepared(event.target.files?.[0])} /></label>}
        </div>
      </div>
      {!readOnly && evidence.capabilities.canRecordClosureSignedReturn && <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3">
        <p className="text-xs text-amber-900">Cette action peut rendre le dossier de résultat complet, le rendre accessible au postulant et figer les pièces actuelles.</p>
        <label className="mt-2 inline-block cursor-pointer text-sm font-medium text-anac-blue underline">Enregistrer le retour signé<input className="sr-only" aria-label="PDF du retour signé du CR de clôture" type="file" accept="application/pdf" disabled={busy} onChange={event => void closureSigned(event.target.files?.[0])} /></label>
      </div>}
    </div>
    {evidence.pacReadiness && <PacReadinessPanel readiness={evidence.pacReadiness} fncs={evidence.fncs} />}
    {evidence.completedAt && evidence.m6Closure && <M6ClosureSection closure={evidence.m6Closure} requestId={requestId} readOnly={readOnly} busy={busy} run={run} />}
    <p className="text-xs text-anac-muted"><FileText size={12} className="mr-1 inline" />Chaque FNC conserve sa propre identité et son propre PDF. Cette préparation ne clôture pas M6.</p>
    {review && <Modal title={review.decision === 'accepted' ? 'Accepter le PAC' : 'Demander une révision du PAC'} onClose={() => { if (!busy) { setReview(null); setReviewReason(''); } }}>
      <form onSubmit={submitReview} className="space-y-4">
        {review.decision === 'accepted'
          ? <p className="text-sm text-anac-text">Confirmez l’acceptation définitive de cette version du PAC. Aucune note ne sera enregistrée.</p>
          : <label className="block text-sm font-medium text-anac-navy">Motif de révision<textarea aria-label="Motif de révision du PAC" value={reviewReason} onChange={event => setReviewReason(event.target.value)} maxLength={2000} rows={4} required className="input mt-2 h-auto py-2" /></label>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" disabled={busy} onClick={() => { setReview(null); setReviewReason(''); }}>Annuler</Button><Button type="submit" disabled={busy}>{review.decision === 'accepted' ? 'Confirmer l’acceptation' : 'Envoyer la demande de révision'}</Button></div>
      </form>
    </Modal>}
  </section>;
}

const PAC_BLOCKER_LABELS: Record<string, string> = {
  pac_missing: 'PAC non soumis',
  pac_awaiting_review: 'PAC en attente d’examen',
  pac_revision_requested: 'Révision du PAC demandée',
  pac_document_invalid: 'PDF du PAC à vérifier',
};

/** E3 / ANO-14 - displays the server-derived aggregate only; nothing is
 *  recomputed here and no closure or delivery action is offered. */
function PacReadinessPanel({ readiness, fncs }: { readiness: PacReadinessView; fncs: InspectionFncView[] }) {
  const label = readiness.fncCount === 0 ? 'Aucun PAC requis'
    : readiness.allRequiredPacsAccepted ? 'Tous les PAC sont acceptés'
    : `PAC acceptés : ${readiness.acceptedCount} / ${readiness.fncCount}`;
  const pacBlocked = !readiness.readyForClosureWorkflow && readiness.blockers.length > 0;
  return <div className={`rounded-lg border p-3 ${pacBlocked ? 'border-amber-300 bg-amber-50' : 'border-anac-border'}`} aria-label="Avancement des PAC">
    {pacBlocked && <p role="status" className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-amber-900"><AlertTriangle size={15} />Clôture M6 bloquée - PAC en attente</p>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-semibold text-anac-navy">{label}</p>
      {readiness.readyForClosureWorkflow && <span className="inline-flex items-center gap-1 rounded-full bg-anac-success/10 px-2.5 py-1 text-xs font-medium text-anac-success"><CheckCircle2 size={13} />Prêt pour le courrier de clôture</span>}
    </div>
    {readiness.blockers.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-900">
      {readiness.blockers.map(blocker => {
        const [kind, rawId] = blocker.split(':');
        const index = fncs.findIndex(fnc => fnc.id === Number(rawId));
        const fnc = fncs[index];
        return <li key={blocker}>{PAC_BLOCKER_LABELS[kind] ?? kind} : FNC {fnc?.businessReference || (index >= 0 ? index + 1 : rawId)}</li>;
      })}
    </ul>}
  </div>;
}

function blockerLabel(blocker: string, fncs: InspectionFncView[]): string {
  if (blocker === 'inspection_not_held') return 'Inspection non réalisée';
  if (blocker === 'result_package_incoherent') return 'Dossier de résultat incohérent';
  if (blocker === 'supervision_report_missing') return 'Rapport de supervision manquant';
  if (blocker === 'closure_prepared_cr_missing') return 'CR de clôture préparé manquant';
  if (blocker === 'closure_signed_cr_missing') return 'CR de clôture signé manquant';
  if (blocker.startsWith('fnc_document_missing:')) {
    const id = Number(blocker.slice('fnc_document_missing:'.length));
    const fnc = fncs.find(row => row.id === id);
    return `PDF individuel manquant : FNC ${fnc?.businessReference || id}`;
  }
  return blocker;
}

function FncForm({ fnc, busy, onSubmit, onCancel }: { fnc?: InspectionFncView; busy: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onCancel: () => void }) {
  // noValidate: the submit handler owns validation, so a blank or whitespace-only description always gets the French message.
  return <form noValidate onSubmit={onSubmit} className="space-y-3 rounded-lg border border-anac-blue/20 bg-anac-blue/5 p-3">
    <label className="block text-xs font-semibold text-anac-muted">Référence métier (facultative)<input name="reference" defaultValue={fnc?.businessReference ?? ''} maxLength={100} className="input mt-1" /></label>
    <label className="block text-xs font-semibold text-anac-muted">Description<textarea name="description" defaultValue={fnc?.description ?? ''} maxLength={4000} rows={3} required className="input mt-1 h-auto py-2" /></label>
    {!fnc && <label className="block text-xs font-semibold text-anac-muted">PDF individuel (facultatif à la création)<input name="pdf" type="file" accept="application/pdf" className="mt-1 block text-sm" /></label>}
    <div className="flex gap-2"><Button size="sm" type="submit" disabled={busy}>{fnc ? 'Enregistrer la correction' : 'Créer la FNC'}</Button><Button size="sm" type="button" variant="secondary" disabled={busy} onClick={onCancel}>Annuler</Button></div>
  </form>;
}

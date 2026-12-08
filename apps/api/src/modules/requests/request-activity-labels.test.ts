/** DASH-ACTIVITY-LABELS-1 - one catalog says how a dossier event reads, for
 *  the Demandes reading pane and the dashboard alike: exact French titles,
 *  their tones, business phase names, and never a raw audit code. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  certificateStatusOf,
  isCataloguedRequestActivity,
  resolveRequestActivityPresentation,
} from './request-activity-labels.js';

describe('resolveRequestActivityPresentation', () => {
  const known: Array<[string, string, string]> = [
    ['LEGAL_DECISION_TASK_OPENED', 'Dossier transmis pour Decision juridique', 'info'],
    ['LEGAL_DECISION_UPLOADED', 'Decision juridique téléversée', 'info'],
    ['DOSSIER_TEAM_FINALIZED', 'Équipe du dossier officialisée', 'success'],
    ['APPROVAL_NUMBER_VALIDATED', 'Numéro d’agrément validé', 'success'],
    ['DOSSIER_TEAM_PROPOSAL_CREATED', 'Équipe du dossier proposée', 'info'],
    ['DOSSIER_TEAM_PROPOSAL_UPDATED', 'Proposition d’équipe mise à jour', 'info'],
    ['PAYMENT_VALIDATED', 'Paiement validé', 'success'],
    ['PAYMENT_REJECTED', 'Paiement rejeté', 'danger'],
    ['DOCUMENT_VERDICT_SET', 'Document évalué', 'info'],
    ['DN_ANNOTATION_RETURNED', 'Annotation du Directeur DN reçue', 'success'],
    ['CERTIFICATE_STATUS_CHANGED', 'Statut du certificat modifié', 'info'],
    ['MEETING_HELD', 'Réunion tenue', 'success'],
    ['MEETING_SCHEDULED', 'Réunion planifiée', 'info'],
    ['REQUEST_SUBMITTED', 'Demande déposée', 'info'],
    ['REQUEST_CANCELLED', 'Demande annulée', 'danger'],
    ['COURRIER_SENT_TO_SIGNATURE', 'Courrier mis en signature', 'warning'],
  ];
  for (const [action, title, tone] of known) {
    it(`${action} -> « ${title} » (${tone})`, () => {
      assert.deepEqual(resolveRequestActivityPresentation(action), { title, tone });
    });
  }

  const phases: Array<[string, string, string]> = [
    ['PHASE_OPENED', 'M3', 'Phase ouverte - Préliminaire'],
    ['PHASE_OPENED', 'M4', 'Phase ouverte - Demande formelle'],
    ['PHASE_CLOSED', 'M4', 'Phase clôturée - Demande formelle'],
    ['PHASE_CLOSED', 'M5', 'Phase clôturée - Évaluation approfondie'],
    ['PHASE_CLOSED', 'M6', 'Phase clôturée - Démonstration / Inspection'],
    ['PHASE_CLOSED', 'M7', 'Phase clôturée - Délivrance'],
  ];
  for (const [action, module, title] of phases) {
    it(`${action} + ${module} -> « ${title} », no phase code`, () => {
      const presentation = resolveRequestActivityPresentation(action, module);
      assert.equal(presentation.title, title);
      assert.doesNotMatch(presentation.title, /M[3-7]/);
    });
  }

  it('phase event with an unknown or missing module: the bare title, never the module', () => {
    assert.deepEqual(resolveRequestActivityPresentation('PHASE_OPENED', 'UNKNOWN_PHASE'), { title: 'Phase ouverte', tone: 'info' });
    assert.deepEqual(resolveRequestActivityPresentation('PHASE_CLOSED', null), { title: 'Phase clôturée', tone: 'success' });
    assert.equal(resolveRequestActivityPresentation('PHASE_OPENED', 'toString').title, 'Phase ouverte');
  });

  it('INSPECTION-V2H-H2B - the M7 closure courrier reads as the delivery courrier; other phases unchanged', () => {
    assert.equal(resolveRequestActivityPresentation('PHASE_CLOSURE_CREATED', 'M7').title, 'Courrier de clôture de délivrance déposé');
    assert.equal(resolveRequestActivityPresentation('PHASE_CLOSURE_SENT_TO_DG', 'M7').title, 'Courrier de clôture de délivrance transmis au circuit DG');
    assert.equal(resolveRequestActivityPresentation('PHASE_CLOSURE_RETURNED', 'M7').title, 'Courrier de clôture de délivrance signé reçu');
    assert.equal(resolveRequestActivityPresentation('PHASE_CLOSURE_CANCELLED', 'M7').title, 'Courrier de clôture de délivrance annulé');
    assert.equal(resolveRequestActivityPresentation('PHASE_CLOSURE_RETURNED', 'M4').title, 'Courrier de clôture signé par le DG reçu');
    assert.equal(resolveRequestActivityPresentation('PHASE_CLOSURE_CREATED', 'M3').title, 'Courrier de clôture déposé');
    assert.equal(resolveRequestActivityPresentation('M7_DELIVERABLE_FINALIZED', 'M7').title, 'Courrier d’approbation documentaire validé et retourné');
  });

  it('INSPECTION-V2H-H2C - the invitation and the handover read by their recorded status', () => {
    assert.equal(resolveRequestActivityPresentation('CERTIFICATE_STATUS_CHANGED', 'M7', 'notified').title, 'Postulant invité au retrait du certificat');
    assert.equal(resolveRequestActivityPresentation('CERTIFICATE_STATUS_CHANGED', 'M7', 'collected').title, 'Certificat remis au postulant');
    assert.equal(resolveRequestActivityPresentation('CERTIFICATE_STATUS_CHANGED', 'M7', 'printed').title, 'Statut du certificat modifié');
    assert.equal(resolveRequestActivityPresentation('CERTIFICATE_STATUS_CHANGED', 'M7', 'toString').title, 'Statut du certificat modifié');
    assert.equal(resolveRequestActivityPresentation('CERTIFICATE_STATUS_CHANGED', 'M7').title, 'Statut du certificat modifié');
    assert.equal(resolveRequestActivityPresentation('PHASE_OPENED', 'M7', 'notified').title, 'Phase ouverte - Délivrance');
    assert.equal(certificateStatusOf({ status: 'notified' }), 'notified');
    assert.equal(certificateStatusOf(null), null);
    assert.equal(certificateStatusOf({ status: 3 }), null);
  });

  it('an uncatalogued meeting status reads « Réunion mise à jour »', () => {
    assert.deepEqual(resolveRequestActivityPresentation('MEETING_SOME_NEW_STATUS'), { title: 'Réunion mise à jour', tone: 'info' });
  });

  it('an unknown action reads « Activité du dossier mise à jour », never its audit code', () => {
    for (const action of ['SOME_NEW_DOSSIER_EVENT', 'USER_CREATED', 'toString']) {
      const presentation = resolveRequestActivityPresentation(action);
      assert.deepEqual(presentation, { title: 'Activité du dossier mise à jour', tone: 'info' });
      assert.doesNotMatch(presentation.title, /some new|SOME_NEW|user created|_/i);
    }
  });
});

describe('isCataloguedRequestActivity', () => {
  it('names catalogued actions and meeting statuses only', () => {
    assert.equal(isCataloguedRequestActivity('PAYMENT_VALIDATED'), true);
    assert.equal(isCataloguedRequestActivity('MEETING_SOME_NEW_STATUS'), true);
    assert.equal(isCataloguedRequestActivity('USER_CREATED'), false);
    assert.equal(isCataloguedRequestActivity('SOME_NEW_DOSSIER_EVENT'), false);
    assert.equal(isCataloguedRequestActivity('constructor'), false);
  });
});

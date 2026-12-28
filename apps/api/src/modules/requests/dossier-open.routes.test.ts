/** K7 - every write route of the workflow modules is known. A new POST /
 *  PATCH / PUT / DELETE route makes this test fail on purpose: guard its
 *  service with requests/dossier-open.ts (a closed dossier is read-only),
 *  add it to the matrix in dossier-open.db.test.ts, then add it here.
 *  Static check, no database needed. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const modulesRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOW_MODULES = [
  'phases',
  'preliminary-evaluation',
  'preliminary-workflow',
  'formal-request',
  'deep-evaluation',
  'site-inspection',
  'certificates',
  'meetings',
  'courrier-tasks',
  'dn-annotation',
  'requests',
  'phase-closure',
  'dossier-teams',
  'legal-decisions',
];

/** Route -> why a closed dossier cannot reach it (guard or own rule). */
const KNOWN_WRITE_ROUTES: Record<string, string> = {
  'preliminary-workflow POST /meetings/:meetingId/final-report':'guarded',
  'preliminary-workflow POST /requests/:requestId/proposal-document':'guarded',
  'preliminary-workflow POST /requests/:requestId/ci-validation':'guarded',
  'preliminary-workflow POST /requests/:requestId/send-proposal-to-dg':'guarded',
  'preliminary-workflow POST /requests/:requestId/ensure-director-dn-circuit':'guarded',
  'dossier-teams PUT /requests/:requestId/team-proposal': 'guarded by lockOpenPreliminary',
  'dossier-teams POST /requests/:requestId/team/finalize': 'guarded by lockOpenPreliminary; legal-decisions.db.test.ts',
  'legal-decisions POST /:taskId/decision': 'guarded by lockOpenPreliminary; legal-decisions.db.test.ts',
  'phases POST /requests/:requestId/start-preliminary-phase': 'requires pending_review',
  'phases POST /:id/close': 'WORKFLOW-FOUNDATION-1B retired: always 409, reads and writes nothing',
  'preliminary-evaluation POST /:phaseId/make-available': 'guarded',
  'preliminary-evaluation POST /:phaseId/submit': 'guarded',
  'formal-request POST /requests/:requestId/start-formal-phase': 'guarded',
  'formal-request POST /requests/:requestId/letter': 'guarded',
  'formal-request POST /requests/:requestId/letter/mark-signed': 'guarded',
  'formal-request POST /requests/:requestId/letter/mark-pending-review': 'guarded',
  'formal-request POST /requests/:requestId/documents': 'guarded',
  'formal-request POST /phases/:phaseId/close': 'WORKFLOW-FOUNDATION-1B retired: always 409, reads and writes nothing',
  'deep-evaluation POST /requests/:requestId/start-deep-evaluation': 'guarded',
  'deep-evaluation POST /phases/:phaseId/invoice': 'guarded',
  'deep-evaluation POST /phases/:phaseId/requests/:requestId/proof': 'guarded',
  'deep-evaluation POST /phases/:phaseId/payment/validate': 'guarded',
  'deep-evaluation POST /phases/:phaseId/payment/reject': 'guarded',
  'deep-evaluation PATCH /evaluations/:evaluationId/verdict': 'guarded',
  'deep-evaluation POST /evaluations/:evaluationId/resubmit': 'guarded',
  'deep-evaluation POST /evaluations/:evaluationId/submit': 'request/M4/M5 locks; closed dossier DB matrix',
  'deep-evaluation POST /phases/:phaseId/close': 'WORKFLOW-FOUNDATION-1B retired: always 409, reads and writes nothing',
  'site-inspection POST /requests/:requestId/start-site-inspection': 'guarded',
  'site-inspection POST /phases/:phaseId/external-completion/confirm': 'transactional external completion dossier lock and closed-state check',
  'site-inspection POST /phases/:phaseId/external-completion/revoke': 'transactional external completion dossier lock and closed-state check',
  'site-inspection POST /phases/:phaseId/invoice': 'guarded',
  'site-inspection POST /phases/:phaseId/requests/:requestId/proof': 'guarded',
  'site-inspection POST /phases/:phaseId/payment/validate': 'guarded',
  'site-inspection POST /phases/:phaseId/payment/reject': 'guarded',
  'site-inspection POST /phases/:phaseId/site-visit': 'guarded',
  'site-inspection PATCH /site-visits/:meetingId/held': 'guarded',
  'site-inspection POST /phases/:phaseId/verdict': 'guarded',
  'certificates POST /requests/:requestId/start-delivery': 'guarded',
  'certificates POST /phases/:phaseId/invoice': 'guarded',
  'certificates POST /phases/:phaseId/requests/:requestId/proof': 'guarded',
  'certificates POST /phases/:phaseId/payment/validate': 'guarded',
  'certificates POST /phases/:phaseId/payment/reject': 'guarded',
  'certificates PATCH /:certificateId/fields': 'guarded',
  'certificates POST /:certificateId/type': 'guarded',
  'certificates POST /:certificateId/generate': 'guarded',
  'certificates POST /:certificateId/printed': 'guarded',
  'certificates POST /:certificateId/signed': 'guarded',
  'certificates POST /:certificateId/archived': 'guarded',
  'certificates POST /:certificateId/notify': 'guarded',
  'certificates POST /:certificateId/collected': 'guarded',
  'certificates PATCH /requests/:requestId/deliverables/applicability/:subject': 'guarded',
  'certificates POST /requests/:requestId/deliverables/:deliverableType/document': 'guarded',
  'certificates POST /requests/:requestId/deliverables/:deliverableType/finalize': 'guarded',
  'meetings POST /': 'guarded',
  'meetings PATCH /:id/status': 'guarded',
  'meetings POST /:id/reschedule': 'guarded',
  'meetings POST /:id/report': 'guarded',
  'meetings POST /:id/alternate/accept': 'guarded',
  'meetings POST /:id/alternate/refuse': 'guarded',
  'meetings POST /:id/confirm-on-behalf': 'guarded',
  'meetings POST /:id/confirm': 'guarded',
  'meetings POST /:id/propose-alternate': 'guarded',
  'meetings POST /:id/signed-report': 'guarded',
  'meetings POST /:id/final-report': 'guarded',
  'meetings POST /:id/recover-formal-authority': 'formal guard and closed dossier DB matrix',
  'courrier-tasks POST /:taskId/confirm-printed-for-signature': 'guarded',
  'courrier-tasks POST /:taskId/return-signed': 'guarded',
  'requests POST /': 'creates a new dossier (one-active rule)',
  'requests POST /:id/send-to-signature': 'guarded',
  'requests POST /:id/confirm-printed-for-signature': 'guarded',
  'dn-annotation POST /:taskId/send-to-director': 'guarded',
    'dn-annotation POST /:taskId/prepare': 'guarded',
  'dn-annotation POST /:taskId/return-annotated': 'guarded',
  'requests POST /:id/return-signed-from-dg': 'guarded',
  'requests POST /:id/cancel': 'guarded',
  'requests POST /:id/replace-document': 'guarded',
  'phase-closure POST /phases/:phaseId': 'guarded',
  'phase-closure POST /:id/in-circuit': 'guarded',
  'phase-closure POST /:id/return': 'guarded',
  'phase-closure POST /:id/cancel': 'formal closure guard and closed dossier DB matrix',
  'requests POST /:id/view': 'D3b consultation record (unread per agent): viewing stays allowed on a closed dossier',
  'site-inspection POST /phases/:phaseId/audit-plans': 'payment-root transaction checks closed dossier and phase; C1 HTTP matrix',
  'site-inspection POST /audit-plans/:planId/confirm': 'payment-root transaction and closed dossier/phase C2 HTTP matrix',
  'site-inspection POST /audit-plans/:planId/request-revision': 'payment-root transaction and closed dossier/phase C2 HTTP matrix',
  'site-inspection POST /phases/:phaseId/supervision-report': 'D2 shared result-evidence policy checks closed dossier under lock',
  'site-inspection POST /phases/:phaseId/fncs': 'D2 shared result-evidence policy checks closed dossier under lock',
  'site-inspection PATCH /fncs/:fncId': 'D2 shared result-evidence policy checks closed dossier under lock',
  'site-inspection POST /fncs/:fncId/document': 'D2 shared result-evidence policy checks closed dossier under lock',
  'site-inspection POST /fncs/:fncId/pac-submissions': 'E1 PAC service checks the locked request before any submission write',
  'site-inspection POST /pac-submissions/:submissionId/review': 'E2 PAC review policy checks the locked request before any review write',
  'site-inspection POST /phases/:phaseId/closure-meeting-cr/report': 'D3 shared result-evidence policy checks closed dossier under lock',
  'site-inspection POST /phases/:phaseId/closure-meeting-cr/signed-report': 'ANO-16 applicant signed return: shared result-evidence policy checks closed dossier under lock',
  'site-inspection POST /requests/:requestId/m6-closure/courrier': 'F1 M6 closure policy checks the share-locked request (DOSSIER_CLOSED) before any write',
  'site-inspection POST /m6-closures/:closureId/cancel': 'F1 M6 closure policy checks the share-locked request (DOSSIER_CLOSED) before any write',
  'site-inspection POST /m6-closure/legacy-circuits/:circuitId/cancel': 'F1 M6 closure policy checks the share-locked request (DOSSIER_CLOSED) before any write',
};

function writeRoutes(): string[] {
  const found: string[] = [];
  for (const mod of WORKFLOW_MODULES) {
    const dir = path.join(modulesRoot, mod);
    for (const file of fs.readdirSync(dir).filter((f) => /\.route\.ts$/.test(f))) {
      const source = fs.readFileSync(path.join(dir, file), 'utf8');
      for (const match of source.matchAll(/router\.(post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g)) {
        found.push(`${mod} ${match[1].toUpperCase()} ${match[2]}`);
      }
    }
  }
  return found.sort();
}

describe('K7 write routes of the workflow modules', () => {
  it('are all known (a new one must be guarded against closed dossiers)', () => {
    assert.deepEqual(writeRoutes(), Object.keys(KNOWN_WRITE_ROUTES).sort());
  });

  it('the service of each guarded module calls the closed-dossier guard', () => {
    // A module whose write routes are all unguarded by design (phases: the
    // M3 opening rule and the retired close) has no guard to call.
    const guarded = (mod: string) =>
      Object.entries(KNOWN_WRITE_ROUTES).some(([route, why]) => route.startsWith(`${mod} `) && why === 'guarded');
    for (const mod of WORKFLOW_MODULES.filter((m) => m !== 'requests' && guarded(m))) {
      const service = fs
        .readdirSync(path.join(modulesRoot, mod))
        .filter((f) => /\.service\.ts$/.test(f))
        .map((f) => fs.readFileSync(path.join(modulesRoot, mod, f), 'utf8'))
        .join('\n');
      assert.match(service, /assert\w*DossierOpen\(|lockOpenPreliminary\(/, `${mod}: no closed-dossier guard`);
    }
  });
});

# PRELIM-FIX-FINAL-ACCEPTANCE — final implementation report

16 November 2026. Baseline: `4c7e20f5967dd2348896d828069a02f26a3087c4`.
FIX-A/B/C implemented following the user's renewed instruction after the two-CHECK proposal below. This report supersedes the earlier preflight stop and the earlier consultation-only preliminary CR rule.

1. **Sources/cache inspected.** Final acceptance specification, previous workshop report, current-task/manifest, Admin/Portal maps, workflow service/facts/view, signed-report service, report/version/upload ownership, closure policy and file authorization.
2. **Files changed.** Admin inbox/API/workspace/fixtures/tests; API meeting policy/controller, preliminary workflow/readiness/fixtures/tests, closure projection/file policy/tests, errors, schema/migration metadata; Portal meeting panel/bundle/phase/tests; report, plan and cache. No FORMAL implementation changes.
3. **FIX-A.** The Assistante DN inbox executes transmission directly and retains secondary dossier navigation. The workspace action remains. No new file picker.
4. **Authorization reuse.** Existing `sendProposalToDg` client and existing POST `/preliminary-workflow/requests/:id/send-proposal-to-dg`, with unchanged open-M3/CI/current-proposal/role guards. No second mutation endpoint.
5. **Prepared CR.** A held preliminary meeting uses the existing versioned `meeting_report`. Existing DN upload authority remains; replacement freezes after applicant signature.
6. **Applicant signed return.** The owning applicant reads/downloads prepared evidence and sends `meeting_report_signed` through `/meetings/:id/signed-report`. Foreign applicants receive404 before upload preparation. Query refresh shows the returned evidence.
7. **DN finalization.** Supervisor/SU use the existing `/preliminary-workflow/meetings/:id/final-report` endpoint, dispatched by actual meeting type. Preliminary finalization requires current prepared and signed physical evidence; no on-site shortcut. Closed M3 rejects mutation.
8. **Evidence ownership.** Prepared/signed/final are distinct version chains keyed by actual meeting ID: `meeting_report`, `meeting_report_signed`, historical reusable `orientation_report_final`. No overwrite or new owner enum.
9. **Readiness.** Existing M3 conditions plus a held preliminary meeting with complete prepared/signed/final current, linked, nontrashed physical evidence. Missing lifecycle yields `PRELIMINARY_FINAL_REPORT_REQUIRED`. Historical closed phases are not reopened. Bulk facts preserve batched queue/cockpit loading.
10. **Orientation regression.** Existing orientation finalization and signature-on-site semantics remain. Automated lifecycle regression included; user-reported manual orientation PASS is provenance, not a fresh browser replay.
11. **FIX-C projection.** Applicant bundle exposes only `signedClosureDocument: {fileUrl} | null`. Closed-M3 UI offers protected consult/download controls. No internal circuit, actor or status metadata is added.
12. **File access.** Owning applicant receives only matching final signed closed-M3 closure evidence: signed-return circuit, phase URL, current nontrashed version, correctly linked nonorphan asset and matching protected file ID. Draft/foreign applicant/M4/M5 denied; staff policy retained. Targeted file/context/HTTP coverage33/33.
13. **Admin tests.** Full suite562/562, including direct inbox mutation/cache refresh/replay, roles and all three preliminary report states.
14. **Portal tests.** Full suite207/207, including preliminary signed upload/refetch, final read-only display and signed closure visibility only after closure.
15. **API tests.** Full suite1080/1080,222 suites,0fail/skip/cancelled, using a newly migrated disposable loopback PostgreSQL database, dropped afterward. Targeted real DB/HTTP pipeline, migration invariants, evidence tampering, closed immutability and orientation regression pass.
16. **Concurrency/idempotence.** Inbox pending guard prevents duplicate clicks; unchanged backend second-DG replay guard remains. Concurrent finalization produces one success and one conflict. Request/phase/meeting/upload locks preserve distinct evidence and reject replay.
17. **Verification totals.** Final totals and command results are recorded below. Shared package source was not changed; its typecheck/build run with the full workspace.
18. **Schema impact.** Migration0019 changes exactly `meetings_signed_cr_coherent_chk` and `meetings_final_cr_coherent`; preliminary final requires prepared and signed references. No new table/column/status/owner, no backfill. Snapshot/journal updated; Drizzle generation reports no drift. Migration applied only to disposable loopback test databases, subsequently dropped. Development/staging untouched.
19. **Remaining manual retest.** Replay Assistante DN inbox transmission; applicant preliminary signed return; DN finalization; signed closure grant/download under owner and foreign applicant. Automated tests do not claim a fresh browser acceptance run.
20. **Recommended next step.** Review the dedicated local commit and perform that focused manual acceptance before normal environment migration/deployment. No push/amend; stop here, do not resume FORMAL-V2B3.

## Verification record

- API:1080/1080 tests,222 suites,0failed/skipped/cancelled. Final full rerun after readiness-message review fix; task-owned disposable database dropped.
- Admin:562/562 tests,56 files (`npm test --workspace=apps/admin -- --maxWorkers=2 --minWorkers=2`).
- Portal:207/207 tests,21 files (same worker options). Total1849 passing tests.
- `npm run typecheck`: all four workspaces pass. `npm run build`: shared/API/Admin/Portal pass; final API build repeated after review fixes. Existing Vite chunk-size warnings remain nonblocking.
- Targeted ESLint: all changed/new application TypeScript/TSX files pass. `git -c core.safecrlf=false diff --check --ignore-submodules=all`: passes.
- Migration contract proves only two CHECK changes and matching snapshot; Drizzle generation reports no schema drift. No shared package source changes, so no additional shared test suite required.
- Independent review: missing readiness message and label encoding corrected, regression added; follow-up review found no further blockers.
- Earlier full API run caught the message assertion while changes were being integrated (1079pass/1fail); final clean rerun above is authoritative.

## Historical preflight (resolved)
# PRELIM-FIX-FINAL-ACCEPTANCE — blocage de schéma avant implémentation

13 novembre 2026. Base acceptée :
`4c7e20f5967dd2348896d828069a02f26a3087c4`.
Statut : **arrêt conformément à la consigne de migration du demandeur**.
Aucun code applicatif, schéma, fichier de migration ou donnée n’a été modifié.

## Provenance et cible révisée

La demande fournit les résultats d’un nouveau retest manuel : ouverture M3 et
publication PASS, découverte second DG fonctionnelle mais trop indirecte,
CR final et courrier de clôture PARTIAL, signature sur place orientation PASS.
Ces résultats sont rapportés par le demandeur, pas rejoués pendant ce préflight.

La cible révisée remplace explicitement les choix de la précédente correction :
CR final préliminaire préparé → retour signé postulant → finalisation DN, puis
clôture séparée ; le postulant propriétaire doit aussi lire le courrier final
signé de clôture M3. L’orientation reste inchangée ; aucun raccourci de signature
sur place ne doit être introduit pour la réunion `preliminary`.

## Limitation structurelle exacte

Deux CHECK PostgreSQL empêchent ce cycle pour le type `preliminary` :

| Contrainte | État actuel | Blocage |
|---|---|---|
| `meetings_signed_cr_coherent_chk` | Un CR signé non nul n’est permis que pour `orientation` ou `formal` | Impossible d’enregistrer le retour signé d’une réunion `preliminary` |
| `meetings_final_cr_coherent` | Un CR final non nul exige `meeting_type = 'orientation'` et une réunion tenue | Impossible d’enregistrer le final faisant autorité d’une réunion `preliminary` |

Sources : `apps/api/src/shared/db/schema.ts:627`, `:630` et contraintes réellement
déployées par `apps/api/drizzle/0016_prelim_v2a_artifacts.sql:17-18`.
Les champs préparé/signé/final, dates et utilisateur final existent déjà.
Les propriétaires versionnés `meeting_report`, `meeting_report_signed` et
`orientation_report_final` sont déjà distincts, avec meeting ID comme propriétaire.

La commande d’orientation accepte uniquement le type orientation et permet son
parcours de signature sur place :
`modules/preliminary-workflow/preliminary-workflow.service.ts`,
`finalizeOrientationReport`. Modifier uniquement le formulaire ou le garde
applicatif échouerait ensuite en base. Remplacer le préparé par le final ou écrire
le rapport d’une autre réunion perdrait la séparation documentaire demandée.

## Plus petite migration proposée — non créée, non exécutée

Un seul changement de contraintes, dans une nouvelle migration transactionnelle :

1. Étendre `meetings_signed_cr_coherent_chk` à
   `('orientation', 'formal', 'preliminary')`, en conservant les exigences
   date/URL cohérentes et préparé présent avant retour signé.
2. Étendre `meetings_final_cr_coherent` aux réunions M3 `orientation` et
   `preliminary` tenues. Pour `preliminary` uniquement, exiger aussi les références
   du préparé et du signé ; garder les conditions actuelles de l’orientation,
   y compris sa signature sur place sans préparé/retour portail.

Aucun nouveau champ, table, statut ou backfill n’est requis. Les anciens dossiers
clos ne sont ni rouverts ni dotés de preuves inventées. Les lignes existantes
restent compatibles. Prévoir les modifications Drizzle et son snapshot/journal
pour éviter une divergence entre migrations et génération future.

Le mécanisme final versionné existant peut être réutilisé par meeting ID, en
traitant explicitement son nom historique `orientation_report_final` et les
catégories de stockage selon le vrai type de réunion. Il ne faut jamais utiliser
l’ID de l’orientation pour stocker le final de la réunion préliminaire. Une nouvelle
chaîne documentaire ou un nouvel enum propriétaire n’est pas nécessaire au minimum
structurel décrit ici ; l’implémentation devra garder les trois preuves séparées.

## Changements applicatifs après autorisation de cette migration

- FIX-A : action dans la file Assistante DN utilisant exactement la mutation
  second DG existante, sans fichier à choisir ; lien dossier secondaire ; caches
  rafraîchis et double clic/replay sans circuit supplémentaire.
- FIX-B : étendre prudemment l’éligibilité du retour signé à `preliminary`, geler
  son préparé après retour, puis finaliser avec vérification des trois preuves
  liées/versionnées/courantes. Pas de raccourci sur place pour ce type. Le CR final
  complet devient le seul nouveau préalable M3, sans changer les autres règles
  ni l’orientation et sans rouvrir l’historique clos.
- FIX-C : projection externe du seul document signé de clôture M3 et droit fichier
  limité au propriétaire du dossier, au fichier final signé lié à cette clôture.
  Le préparé, les autres phases/circuits et les métadonnées internes restent exclus.

Ces changements nécessitent leurs tests ciblés puis les suites complètes prévues
par la demande. Ils ne sont pas partiellement implémentés pendant cet arrêt.
FORMAL-V2 et M5+ restent hors périmètre.

## Vérifications réalisées et décision attendue

Inspection de la demande, du rapport/cache précédent, des CHECK SQL réels, du
schéma actif, des commandes de finalisation/retour signé, de la readiness et des
résolveurs de propriétaires/stockage. Les fichiers/droits existants peuvent porter
les preuves, mais les deux contraintes interdisent leur enregistrement actuel.
Pas de test API, build, base jetable ou migration exécuté pour ce préflight
documentaire ; les résultats1070/547/203 de la tâche précédente sont historiques.
Pas de commit d’implémentation ni de push/amend.

Décision attendue : autoriser cette migration limitée aux deux contraintes, puis
reprendre les trois corrections FIX-A/B/C ensemble. L’arrêt vient de la clause
explicite « If final CR lifecycle cannot be represented safely without schema
change: STOP », pas d’une règle d’approbation ajoutée par l’agent.

# PRELIM-V2C — Intégration Portal du workflow M3

Livraison du 10 novembre 2026 sur PRELIM-V2B `3ad9a7a`.
Le postulant retrouve M3 dans son dossier existant, avec uniquement ses
rendez-vous, documents, actions et résultats externes. Le workflow interne
PRELIM-V2A reste l’autorité métier. Un commit local dédié, sans amend ni push.

## 1. Cache et sources inspectés

Rapports `docs/technical/prelim-v2a.md`, `prelim-v2b.md`, cache `manifest.json`,
`tasks/current-task.md`, `03-frontend/ADMIN_APP_MAP.md`,
`06-workflows/PRELIM_V2B_ADMIN_WORKFLOW.md` et commandes QA.
Les cartes Portal demandées n’existaient que dans une référence ancienne :
elles sont créées dans le cache actif en vérifiant le code courant.

Sources : `apps/portal/src/App.tsx`, `pages/dossiers/`, `pages/dashboard/`,
`pages/requests/`, `pages/meetings/`, composants requêtes, réunions, fichiers,
clients API, clés React Query, actions postulant et contexte de lecture seule.
API : `preliminary-evaluation/`, `preliminary-workflow/`, `meetings/`,
`applicant-actions/`, phases, clôture, politiques partagées et droits fichiers.
Les routes se trouvent dans `App.tsx` ; aucun `lib/routes.ts` ni module API
`portal/` n’existe dans ce dépôt actif.

## 2. Composants Portal réutilisés

`DossierPage` → `DossierView` → `PreliminaryPhaseSection` conserve la navigation.
`PhaseSummaryCard`, `SectionCard`, `MeetingDetails`, `MeetingConfirmationPanel`,
`MeetingReportPanel`, `FileLink`, `FileDropzone`, `ReadOnlyProvider`,
`usePhaseBundle`, `useApplicantActions` et les clés React Query sont réutilisés.
Les téléversements passent par l’infrastructure d’actifs préparés existante.

## 3. Fichiers créés

- `apps/portal/src/pages/requests/components/preliminary-presentation.ts`
- `apps/portal/src/pages/requests/components/PreliminaryPhaseSection.test.tsx`
- `apps/portal/src/pages/dashboard/DashboardPage.preliminary.test.tsx`
- `docs/superpowers/plans/2026-11-10-prelim-v2c.md`
- ce rapport
- `exploration-cache/03-frontend/PORTAL_APP_MAP.md`
- `exploration-cache/06-workflows/PORTAL_REQUEST_WORKFLOW.md`
- `exploration-cache/06-workflows/PRELIM_V2C_PORTAL_WORKFLOW.md`

## 4. Fichiers modifiés

Sous `apps/portal/src/` :

- `pages/requests/components/PreliminaryPhaseSection.tsx`
- `lib/api/{requests.types,meetings.api}.ts`, `pages/requests/constants.ts`
- `components/meetings/{MeetingConfirmationPanel,MeetingReportPanel,MeetingItems}.tsx`
- `components/request/{MeetingDetails,PhaseSummaryCard}.tsx`
- tests existants `MeetingReportPanel.test.tsx`, `dossier-actions.test.tsx`,
  `DossierView.test.tsx`, `phase-wording.test.ts`, `MeetingsPage.test.tsx`.

API : `preliminary-evaluation.service.ts`, `preliminary-evaluation.controller.ts`,
`preliminary-workflow.db.test.ts`. Cache : manifeste, tâche courante, pointeur
historique et commandes QA. Aucun fichier Admin ou package partagé modifié.

## 5. Contrat Portal/API utilisé

Lecture existante : `GET /api/preliminary-evaluation/by-request/:requestId`,
authentifiée et contrôlée par propriétaire. Le Portal ne lit jamais le modèle
interne `/api/preliminary-workflow/...`.

| Champ externe | Usage |
| --- | --- |
| `phase` | Statut, dates, `closureInProgress` |
| `meeting` | Alias compatible de l’orientation |
| `orientation` | Rendez-vous d’orientation courant, preuves et permissions |
| `preliminaryMeeting` | Rendez-vous préliminaire final courant |
| `evaluation` | Modèle, disponibilité, échéance et déclaration transmise |
| `canSubmitDeclaration` | Autorisation actuelle de dépôt, décidée par le serveur |
| `meetingHistory.orientation/preliminary` | Tentatives antérieures, métadonnées seules |

Les réunions portent les permissions individuelles `actions`,
`canSubmitSignedReport`, la disponibilité de l’invitation et les URL des CR
préparé/signé/final autorisés. L’historique expose seulement `id`, `meetingType`,
`scheduledAt`, `location`, `status`, `confirmationStatus`.

Commandes réutilisées : `/meetings/:id/confirm`, `/meetings/:id/propose-alternate`,
`/meetings/:id/signed-report`, `/preliminary-evaluation/:phaseId/submit`.
Les deux dépôts utilisent exclusivement `{ uploadAssetId }` après `/uploads`.

## 6. Corrections de projection

L’ancien bundle applicant retournait `circuit`, dont l’URL du circuit DG de la
déclaration. Ce champ est supprimé côté API par une whitelist explicite.
Le contrat staff conserve circuit et workflow. L’API ajoute seulement la capacité
de dépôt issue des politiques/guards existants et un historique externe compact.
Les alias et les preuves finales déjà présents dans V2A restent compatibles.

La lecture directe `GET /api/preliminary-evaluation/:phaseId` avait aussi un
défaut d’appartenance : un postulant pouvait demander l’identifiant d’une phase
étrangère. Le contrôleur applique désormais la même vérification de propriétaire
que le bundle et le dépôt, avec réponse 404 pour masquer l’existence du dossier.
Le comportement des lecteurs staff autorisés est conservé.

## 7. Structure finale côté postulant

Cinq sections verticales dans `/dossiers/:id` : Réunion d’orientation ;
Déclaration de pré-évaluation ; Traitement par l’ANAC ; Réunion préliminaire
finale ; Clôture de la phase. Un résumé français décrit la situation externe.
Le mapper ne reçoit que des artefacts et permissions externes. Aucun stage
interne, matrice de progression ou readiness n’est reconstruit dans React.

La présentation conserve les styles institutionnels ANAC, les cartes compactes,
les retours à la ligne, les actions à largeur souple et les sections empilées
adaptées aux écrans étroits. Pas de nouveau stepper ni de métadonnées Admin.

## 8. Orientation

Le champ explicite `orientation` prime sur l’alias historique `meeting` lorsqu’il
est fourni. Date/heure, lieu, état et confirmation sont visibles. Chaque bouton
requiert sa permission exacte : `confirm` ou `propose_alternate`. Une permission
ne crée plus implicitement l’autre. Les commandes existantes portent toutes les
règles de négociation. Absence et annulation sont distinctes d’une réunion tenue.

## 9. Comptes rendus et retour signé

Les liens des CR préparé, retour signé et final sont séparés. Un CR final
d’orientation est consultable/téléchargeable même sans copie préparée, ce qui
supporte la signature sur place. La présence d’un final ne crée aucune action
de retour. Le dépôt signé exige la capacité explicite, une orientation ouverte
et l’absence de final/retour déjà transmis. La réunion finale n’offre jamais de
retour signé. Les règles et commandes Formal M4 restent inchangées ; la garde
de lecture seule M3 est passée explicitement aux composants partagés.

## 10. Déclaration de pré-évaluation

Le formulaire publié est téléchargeable avec l’échéance fournie. Le dépôt
« Téléverser la déclaration renseignée » exige `canSubmitDeclaration === true`.
Un ancien serveur omettant cette capacité ne produit pas de contrôle de dépôt.
L’actif préparé est attaché via la commande existante, puis le bundle est relu.
Après succès, « Déclaration transmise » et sa preuve consultable remplacent le
formulaire de dépôt. L’erreur métier est affichée sans masquer le fichier choisi.

## 11. Traitement interne simplifié

Après déclaration, le résumé affiche « Traitement en cours par l’ANAC ».
Le postulant sait que sa déclaration est transmise et que le dossier se poursuit.
La section ne montre ni acteurs, ni validations internes, ni date estimée.
Les réunions et la clôture fournissent ensuite les prochains événements externes.

## 12. Réunion préliminaire finale et historique

La réunion finale dispose de sa propre carte, de son lieu, de ses confirmations
et de son identifiant. Aucun prérequis juridique ou d’équipe n’est expliqué.
Le serveur choisit la réunion courante ; les anciennes tentatives restent dans
« Historique des propositions », sans pièces ni contrôles de mutation. Lorsqu’un
historique existe, « Rendez-vous actuel » identifie la proposition principale.
Une annulation M3 est nommée « Réunion annulée », sans annoncer un dossier annulé.

## 13. Clôture

`closureInProgress` permet « Clôture en cours », tandis que le statut officiel
`phase.status === closed` donne « Phase préliminaire clôturée ». Aucune fermeture
n’est déduite de la déclaration, du CR ou d’un état de préparation interne.
L’API Portal ne fournit pas de courrier de clôture autorisé ; aucun nouveau
document ou droit de lecture de ce courrier n’est créé.

## 14. Accueil, actions et liens

Les actions de l’accueil et du dossier restent issues de `/api/applicant/actions`,
déjà limité aux obligations du postulant. Les libellés génériques « Rendez-vous
à confirmer », « Compte rendu à signer » et « Déclaration à déposer » sont sûrs
pour les deux rendez-vous M3. Les cartes de réunion de l’accueil et du registre
traduisent désormais `orientation` et `preliminary` sans ambiguïté.

Les liens `/dossiers/:requestId#rendez-vous-<id>`, `#compte-rendu-<id>` et
`#declaration` sont conservés, y compris lors du chargement tardif des cartes.
Aucune inbox de notifications postulant n’existe dans le Portal courant ;
les liens d’action existants sont préservés, sans nouvelle notification ni email.

## 15. Informations internes exclues

La réponse HTTP et l’UI excluent proposition/membres/numéro/document interne,
CI/acteur/date, annotation Directeur DN, seconde preuve DG, identifiants et
Decision juridique, équipe interne finale, `workflow`, `nextAction` et readiness.
Le test HTTP utilise un dossier ayant réellement tous ces artefacts afin de
vérifier leur absence dans le JSON sérialisé, pas seulement dans des objets mockés.
Les documents déjà autorisés du postulant restent soumis aux droits fichiers.

## 16. M3 clos

Une phase M3 close ou un dossier terminal reste en lecture/téléchargement.
Confirmation, contre-proposition, retour signé et dépôt de déclaration sont
masqués, même si une réponse périmée conserve une permission positive. Les
preuves et le résultat officiel de clôture restent lisibles. Les anciens tests
qui proposaient un retour signé sur M3 clos sont adaptés à la limite V2A.

## 17. Tests ajoutés et adaptés

La suite de section couvre les cinq cartes, réunions distinctes, chaque
permission, confirmation/contre-proposition et relecture, CR final sur place,
retour signé explicite et actif préparé, refus du retour sur réunion finale,
formulaire publié, dépôt autorisé et absence de capacité, traitement ANAC,
absence de données internes même inattendues, absence/annulation, historique,
clôture en cours/close, fermeture phase/dossier, chargement et erreur récupérable.

Deux tests d’accueil vérifient les noms des deux réunions, les libellés externes
et les trois liens profonds. Le registre vérifie l’annulation M3. Les tests
existants de dossier, ancres, CR, formulations et Formal restent exécutés.
La régression HTTP API couvre whitelist, absence des preuves internes réelles,
alias, capacité de déclaration, historique compact, fermeture et propriété.

RED observés avant correction : anciennes sections/CR final manquants,
permissions couplées, annulation mal nommée, fuite du circuit, lecture d’une
déclaration étrangère répondant 200 au lieu de 404. Réexécution après correction.

## 18. Vérification

| Commande | Résultat |
| --- | --- |
| Référence `npm test --workspace=apps/portal` | 173/173, 19 fichiers |
| `npm run typecheck --workspace=apps/portal` | Réussi, code 0 |
| `npm test --workspace=apps/portal` | **197/197**, 21 fichiers, aucun ignoré, code 0 |
| `npm run build --workspace=apps/portal` | Réussi, code 0 ; Vite 2 454 modules, 5,68 s |
| API série `node --import tsx --test --test-concurrency=1 "src/**/*.test.ts"` depuis `apps/api` | **993/993**, 215 suites, 0 échec/ignoré, 134 524 ms, code 0 |
| API ciblée | 15/15, aucun ignoré |
| `npm run typecheck --workspace=apps/api` | Réussi, code 0 |
| `npm run build --workspace=apps/api` | Réussi, code 0 |
| ESLint sur tous les TS/TSX créés/modifiés | Réussi, code 0, 0 erreur, 0 avertissement |
| `git -c core.safecrlf=false diff --check --ignore-submodules=all` | Réussi |

Les tests API utilisent une base PostgreSQL locale jetable, migrée et alimentée
uniquement pour les tests, puis supprimée. Les identifiants et le helper ne
sont pas livrés. Aucun package partagé n’a changé. Le build Portal conserve
l’avertissement Vite de chunk supérieur à 500 ko : 657,74 ko minifié,
199,37 ko gzip. Les avertissements React Router v7 existants restent présents.

## 19. Défauts du contrat découverts

Trois corrections justifiées par l’intégration : circuit interne divulgué dans
le bundle postulant ; capacité de déclaration absente malgré les guards métier
existants ; ownership absent sur la lecture directe par identifiant de phase.
L’historique est une extension de présentation externe. Aucune migration, règle
de progression, commande métier ou permission de lecture documentaire ajoutée.

## 20. Limites et suivi

La relecture indépendante n’a identifié aucun P1/P2 restant. Aucune recette manuelle
dans un navigateur n’a été exécutée, faute d’outil navigateur disponible dans
cette session. La disposition reste souple et les interactions sont testées
dans le DOM ; une recette visuelle mobile et de bout en bout reste utile.

Une permission peut devenir obsolète entre lecture et commande : les guards API
restent l’autorité, l’erreur est affichée, sans patch optimiste de progression.
Les courriers de clôture et décisions internes restent hors du contrat Portal.
Le sous-module de référence préexistant n’est ni modifié ni inclus dans le commit.

## 21. Prochaine tâche recommandée

Recette de bout en bout PRELIM-V2A/B/C avec postulant et rôles ANAC : orientation
confirmée puis signée sur place ou retournée, déclaration, traitement interne,
nouvelle proposition après absence, réunion finale et retour signé du courrier
de clôture. Vérifier les écrans sur mobile et les liens profonds réels avant
d’élargir à une éventuelle tranche Formal V2 séparée.

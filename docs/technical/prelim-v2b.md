# PRELIM-V2B — Intégration Admin du workflow M3

Livraison du 10 novembre 2026, sur la fondation PRELIM-V2A `453d21c`.
Le dossier Admin consomme le workflow serveur dans sept sections métier.
Un commit local dédié est créé après vérification, sans amendement ni push.

## 1. Cache et sources inspectés

- `exploration-cache/manifest.json`, `quick-ref.md`, `project/architecture.md`,
  `active-session/current-task.md`, cartes API/workflow et notes de session.
  Les anciens noms du brief (`QUICK-REFERENCE.md`, répertoires numérotés) ne
  correspondaient pas tous au cache existant ; les cartes demandées sont créées.
- `docs/technical/team-foundation-1.md`, `legal-decision-1.md`, `prelim-v2a.md`.
- Admin : `App.tsx`, `pages/requests/`, `pages/phases/`, clients API, clés React
  Query, permissions et propriétaires d’action, réunions, courriers, circuit DN,
  composants fichiers/téléversement et clôture.
- API : `preliminary-workflow/`, `oma-phases/`, `meetings/`, `dg-circuit/`,
  `legal-decisions/`, `dossier-teams/`, `phase-closure/`, files et routes d’accès.
- Définitions partagées des rôles, propriétaires, clôture et erreurs.

Les chemins actifs sont sous `pages/phases/`, pas `pages/dossiers/`.
Le sous-module de référence déjà modifié reste hors du commit.

## 2. Composants réutilisés

`WorkflowCockpit` conserve le contexte dossier et les liens de phases.
`ProposalEditor` conserve la sélection des membres et l’officialisation.
`MeetingNegotiationCard` conserve la négociation et la confirmation postulant.
`PhaseClosureCard` conserve le courrier de clôture. `Modal`, `Button`, `Input`,
`FileLink` et les aperçus sécurisés conservent les conventions Admin.
`uploadFile` prépare les actifs avant leur rattachement par commande métier.

## 3. Fichiers créés

Sous `apps/admin/src/` :

- `lib/api/preliminary-workflow.api.ts`
- `lib/api/preliminary-workflow.types.ts`
- `pages/phases/preliminary/PreliminaryWorkflowWorkspace.tsx`
- `pages/phases/preliminary/hooks/usePreliminaryWorkflow.ts`
- `pages/phases/preliminary/components/WorkflowEvidence.tsx`
- `pages/phases/preliminary/components/WorkflowMeetingSection.tsx`
- `pages/phases/preliminary/workflow.test.tsx`
- `test/preliminaryWorkflowFixture.ts`

Autres créations :

- `apps/api/src/modules/preliminary-workflow/preliminary-workflow.view.test.ts`
- `docs/superpowers/plans/2026-11-10-prelim-v2b.md`
- ce rapport et les quatre entrées de cache demandées : `03-frontend/ADMIN_APP_MAP.md`,
  `06-workflows/PRELIM_V2B_ADMIN_WORKFLOW.md`, `09-qa/BUILD_AND_TEST_COMMANDS.md`,
  `tasks/current-task.md`.

## 4. Fichiers modifiés ou supprimés

Admin : `App.tsx`, `components/phase-closure/PhaseClosureCard.tsx`,
`lib/api/{courrier-tasks/types,dn-annotation/types,meetings.types}.ts`,
`lib/react-query/queryKeys.ts`, `pages/courrier-tasks/courrierCopy.ts`,
`pages/dn-annotation/CircuitDirecteurDnPage.tsx`, `pages/meetings/MeetingsPage.tsx`,
`pages/phases/{PreliminaryPhasePage,components/WorkflowCockpit}.tsx`,
`pages/phases/preliminary/components/{PhaseSidebar,TeamProposalCard}.tsx`,
`pages/phases/preliminary/helpers.ts` et les tests existants de contexte dossier,
clôture, réunions et listes des dossiers clos.

Les anciennes fonctions M3 `buildChecklist`/progression/préparation de clôture
du frontend et leur suite miroir `helpers.test.ts` sont retirées. Les utilitaires
de formatage restent disponibles ; les tests métier restent côté API.

API : `preliminary-workflow.{facts,view,db.test}.ts` et
`requests/requests-cockpit.db.test.ts` (budget de requêtes de la projection).
Cache : `manifest.json`, `active-session/current-task.md`.

## 5. Contrat client

Lecture principale : `GET /api/preliminary-workflow/requests/:requestId`.
Le type Admin décrit les champs consommés : identité, phase, `workflowStage`,
`nextAction`, `readiness`, `capabilities`, preuves, réunions et historique,
proposition, CI, Decision, équipe officielle et courrier de clôture.

Les cinq commandes du client sont relatives à `/api/preliminary-workflow` :

| POST | Charge utile |
| --- | --- |
| `/meetings/:meetingId/final-report` | `{ uploadAssetId }` |
| `/requests/:requestId/proposal-document` | `{ uploadAssetId }` |
| `/requests/:requestId/ci-validation` | aucune pièce supplémentaire |
| `/requests/:requestId/send-proposal-to-dg` | aucune pièce supplémentaire |
| `/requests/:requestId/ensure-director-dn-circuit` | aucune pièce supplémentaire |

La planification passe par le client réunions existant, avec type explicite
`orientation` ou `preliminary`. Les autres commandes métier existantes sont
réutilisées. La clé de lecture est `queryKeys.preliminary.workflow(requestId)`.

## 6. Structure finale

Le résumé affiche étape courante, prochaine action et responsable du serveur.
Les sept sections sont : Orientation ; Pré-évaluation ; Circuit DG / Directeur
DN ; Proposition & consultation CI ; Second circuit DG & Decision juridique ;
Équipe officielle ; Réunion préliminaire & clôture.
Les cartes compactes utilisent les styles institutionnels existants.

## 7. Étape et prochaine action

`workflowStage` est traduit par un dictionnaire de libellés uniquement : ouverture,
orientation/CR, pré-évaluation, premier DG, Directeur DN, proposition, CI,
second DG, juridique, équipe, réunion finale, clôture, clos.
`nextAction.label` et `owner.label` sont affichés directement. La clé identifie
l’action attendue ; les contrôles utilisent les capacités du serveur et
l’autorité du rôle. Aucun état de progression M3 ni prédicat métier React.

## 8. Orientation

La réunion d’orientation affiche date, lieu, statut et confirmation. CR préparé,
retour signé postulant et CR final sont trois preuves distinctes. Le final est
présenté comme résultat faisant foi. Sa commande accepte un actif préparé,
y compris en cas de signature sur place sans les deux documents précédents,
lorsque le serveur le permet. Les contrôles figés disparaissent après relecture.

## 9. Pré-évaluation et premier circuit DG/DN

Publication, date de disponibilité, échéance, modèle et soumission sont affichés
depuis la projection. Premier retour DG et retour Directeur DN sont séparés.
La reprise historique appelle uniquement `ensure-director-dn-circuit`, sous
capacité explicite et autorité Assistante DN/SU. Les liens et libellés de source
restent cohérents dans les circuits et courriers.

## 10. Proposition, document et CI

L’éditeur existant modifie membres et numéro proposés. Le serveur expose
explicitement `proposalDocumentInvalidated` : l’ancien document n’est plus rendu
courant et le message de redépôt est affiché. Le formulaire interne utilise
`uploadAssetId`. La confirmation CI résume membres, numéro et formulaire
courant. Après réussite et relecture, date/acteur et état figé sont visibles.
Aucun rôle CI ni annulation de validation n’est ajouté.

## 11. Second DG et Decision juridique

Assistante DN/SU transmettent le formulaire validé sans sélection d’un autre
fichier, sous capacité serveur. Le document transmis est identifié. La Decision
est consultable/téléchargeable en lecture seule dans M3 ; son téléversement
reste dans l’espace Direction Juridique existant.

## 12. Équipe officielle

La proposition initiale et l’affectation officielle restent séparées. Membres
officiels, numéro validé et date d’officialisation sont affichés indépendamment.
Chef de service/SU utilisent la commande LEGAL-DECISION-1 existante. Le dialogue
prérempli accepte des membres et un numéro finaux différents de la proposition.
Le numéro des certificats reste hors de cette intégration.

## 13. Réunion préliminaire finale

Le libellé explicite distingue cette réunion de l’orientation. Les capacités
serveur autorisent planification/replanification au Chef de service/SU. La
confirmation postulant et les contre-propositions utilisent le composant
existant. La replanification ne propose que la date, conformément à la commande ;
lieu et affectation sont conservés. Les tentatives antérieures sont historiques.
Absence et annulation restent distinctes d’une réunion tenue.

## 14. Préparation et clôture

Le contrat expose `{ ready, blockerCode, blockerMessage }`, sans treize drapeaux
individuels. Le panneau affiche ce résultat serveur et son blocage en français,
sans reconstruire les treize conditions côté React. La capacité `depositClosure`
contrôle également le dépôt. Le courrier de clôture conserve son cycle propre :
prêt, déposé, circuit DG, retour signé et phase clôturée. Aucune clôture automatique.

## 15. Rôles, accès et rafraîchissement

| Rôle | Expérience M3 |
| --- | --- |
| `assistant_dn` | Lecture, circuit DN et transmission second DG/reprise si autorisés |
| `dn_agent` | Lecture opérationnelle selon les droits existants |
| `dn_supervisor` | CR final, publication, proposition/document/CI, équipe, réunions, courrier |
| `SU` | Autorité existante sur ces opérations, toujours avec disponibilité serveur |
| `assistant_dj` | Espace juridique dédié, sans ouverture du dossier DN |

`useCanAct` et les propriétaires centraux portent l’autorité. Seule la route
M3 est élargie à l’Assistante DN ; les autres phases et la liste Demandes
conservent leurs restrictions. Ses liens de preuves sont limités aux documents
déjà autorisés par l’API : proposition, circuit DN, second DG et juridique.
Orientation, déclaration, premier DG et courrier de clôture restent masqués.

Après commande, le hook invalide le workflow, les demandes/phases et la clôture,
puis les groupes concernés (réunions/analytique, équipe/juridique, courriers/DN).
L’éditeur d’équipe recharge aussi le workflow. Aucun patch optimiste du workflow.
Les erreurs métier sont affichées en français et une relecture suit aussi l’échec.
Le registre M3 reste documentaire et renvoie vers l’espace opérationnel ; M4
conserve ses contrôles existants.

## 16. M3 clos

Toutes les capacités de mutation sont fausses côté serveur pour une phase ou un
dossier clos. L’écran applique également une garde de fermeture et affiche
« Phase clôturée - consultation uniquement. » Preuves, proposition, CI, équipe
et tentatives restent consultables. Aucun rattrapage, ajout CI ou changement de
réunion/juridique n’est proposé.

## 17. Tests

La nouvelle suite Admin teste la lecture du modèle, les sept sections,
étape/action/acteur fournis malgré des artefacts volontairement contradictoires,
les trois CR, signature sur place, permissions, document invalidé, confirmation
et gel CI, second DG sans upload, juridique en lecture seule, équipe distincte,
officialisation différente, réunion finale typée, historique, absence/annulation,
readiness, clôture/capacité, fermeture, reprise historique, chargement/erreur,
relecture des mutations et conservation de l’état après échec.

Les tests partagés de contexte et courrier sont adaptés au nouveau contrat.
Le registre teste la lecture seule M3 et maintient les régressions M4.
L’API teste projection/capacités et cohérence avec les commandes pour les pièces
orphelines, non courantes, absentes et les membres devenus inéligibles.
Les plafonds de requêtes sont vérifiés à 26/27, avec deux lectures groupées des
versions documentaires, sans requête par dossier ou membre.

## 18. Vérification

| Commande | Résultat |
| --- | --- |
| `npm run typecheck --workspace=apps/admin` | Réussi, code 0 |
| `npm test --workspace=apps/admin` | 56 fichiers, **529/529** réussis, aucun ignoré, code 0 |
| `npm run build --workspace=apps/admin` | Réussi, code 0, 2 678 modules, 20,22 s pour Vite |
| `npm run typecheck --workspace=apps/api` | Réussi, code 0 |
| `node --import tsx --test --test-concurrency=1 "src/**/*.test.ts"` depuis `apps/api` | **992/992** réussis, 215 suites, 0 échec/ignoré, 215 768 ms, code 0 |
| `npm run build --workspace=apps/api` | Réussi, code 0 |
| ESLint sur tous les fichiers TS/TSX créés/modifiés | Code 0, aucune erreur, un avertissement `no-explicit-any` préexistant dans le test cockpit |
| `git -c core.safecrlf=false diff --check --ignore-submodules=all` | Réussi, aucune erreur |

La suite API utilise une base PostgreSQL locale jetable, migrée et alimentée
avec les seuls paramètres et acteur de test nécessaires. Elle est supprimée
après exécution. Les identifiants et scripts locaux ne sont pas livrés. Le
package partagé n’a pas été modifié.

Les tests ciblés ont reproduit les défauts avant correction. Le premier passage
Admin complet a aussi signalé des fixtures encore branchées sur l’ancien bundle,
le contrôle de ponctuation existant et les anciennes attentes de mutation M3
depuis le registre. Ils ont été adaptés au comportement livré. Un passage pendant
les compilations concurrentes a dépassé le délai de deux tests paiements ; la
suite complète seule passe avec les délais et la configuration inchangés.

Le build Admin conserve l’avertissement Vite sur le chunk principal supérieur
à 500 ko : 1 330,12 ko minifié, 386,94 ko gzip. Les tests conservent les
avertissements React Router v7 existants. Aucun de ces avertissements ne fait
échouer les commandes.

## 19. Défauts concrets du contrat corrigés

La lecture V2A ne fournissait pas `readiness`, les capacités d’action, les noms
des membres/acteur CI, les URL des preuves de circuit, le modèle du formulaire,
ni les tentatives de réunions historiques. Sans ces champs, l’Admin aurait dû
reconstruire les règles ou effectuer des lectures métier redondantes.

La projection est enrichie par des jointures/lectures groupées. Les documents
de circuit/proposition/juridique exposent leur disponibilité courante vérifiée :
version active, bon propriétaire, actif lié non orphelin, fichier présent.
Les capacités CI et second DG utilisent cette preuve ; l’officialisation utilise
la preuve juridique. CI vérifie aussi l’éligibilité actuelle des membres selon
les contrôles préexistants. Le retour CI inclut le nom de l’acteur.

Aucune migration, nouvelle commande, règle de progression, permission backend,
gestion de stockage ou sémantique de clôture n’est ajoutée. Les commandes
existantes restent l’autorité transactionnelle et contrôlent à nouveau les
preuves au moment de l’action ; une capacité de lecture ne réserve pas un droit.

## 20. Limites et suivi

- La relecture indépendante a identifié deux P2 (replanification et disponibilité
  documentaire des capacités) ; les deux ont une correction et une régression.
- Pas de parcours manuel dans un navigateur disponible pendant cette session.
  Les contrôles DOM, rôles, commandes et compilations couvrent l’intégration ;
  une recette visuelle multi-rôles sur des dossiers réels reste utile.
- Les pièces historiques manquantes restent signalées/indisponibles ; aucune
  réparation de données ni création artificielle de preuve n’est effectuée.
- Les commandes peuvent refuser une action devenue obsolète entre lecture et clic.
  L’UI affiche l’erreur et recharge le workflow.
- Avertissements de compilation/lint existants détaillés avec les résultats.

## 21. Prochaine tranche recommandée

PRELIM-V2C Portal : réutiliser le contrat et les protections V2A pour clarifier
orientation, retours CR, déclaration et réunion finale côté postulant. Prévoir
une recette de bout en bout avec DN, assistants DN/DG/DJ et postulant. Le Portal,
Formal/Inspection/Delivery V2, les certificats et les emails restent hors V2B.

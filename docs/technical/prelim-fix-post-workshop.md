# PRELIM-FIX-POST-WORKSHOP — corrections de recette préliminaire

13 novembre 2026. Base : `946703f984561e920f192aec6048c2d3106c08bf`.
Correction ciblée des cinq observations fournies après atelier, sans refonte,
migration ou reprise de FORMAL-V2B3. Le rapport manuel fourni annonce107 contrôles,
104 PASS,1 FAIL,1 PARTIAL,1 NOT TESTED : ce sont les résultats du demandeur,
pas une nouvelle recette manuelle exécutée pendant cette intervention.

## 1. Sources et cache inspectés

Demande PRELIM-FIX-POST-WORKSHOP et extrait CDC fournis, rapports
`prelim-v2a.md`, `prelim-v2b.md`, `prelim-v2c.md`, `prelim-v2d.md`, cache actif,
cartes Admin/Portal et workflow M3. La grille détaillée des107 lignes n’a pas été
retrouvée dans le dépôt ; les identifiants/observations proviennent de la demande.

Sources actives : cockpit et panneau Demandes, workspace préliminaire et ses
capabilities, file Circuit Directeur DN, rapports de réunion, projection Portal,
composant de clôture, droits et liens fichiers protégés. Le code actif, plutôt
que les anciennes notes OMA-FORMAL, a déterminé les corrections. Un court plan a
été présenté avant le code ; sa checklist est dans
`docs/superpowers/plans/2026-11-13-prelim-post-workshop.md`.

## 2. Fichiers modifiés

| Zone | Sources principales |
|---|---|
| Ouverture M3 | Admin `pages/requests/RequestReadingPane.tsx` et tests du panneau/page |
| Découverte Assistante DN | API `modules/dn-annotation/dn-annotation.service.ts`, types et test queue ; Admin `pages/dn-annotation/CircuitDirecteurDnPage.tsx`, libellés/tests/DTO ; union d’action `packages/shared/src/operational-queue.ts` |
| Publication / CR / clôture | Admin `pages/phases/preliminary/PreliminaryWorkflowWorkspace.tsx`, hook de rafraîchissement, types/tests ; `components/phase-closure/PhaseClosureCard.tsx` |
| Disponibilités M3 | API `modules/preliminary-workflow/preliminary-workflow.view.ts` et tests projection/HTTP |
| Lecture du CR final | Portal `components/meetings/MeetingReportPanel.tsx` et tests |

Préfixes : `apps/admin/src/`, `apps/api/src/`, `apps/portal/src/` suivant la zone.
Créations : plan, présent rapport et note workflow/cache. Aucun nouveau modèle,
route de mutation, module métier ou stockage documentaire.

## 3. FIX-01 — bouton d’ouverture

Le panneau conserve la disponibilité serveur `canStartPreliminary`, mais exige
également l’autorité existante `OPERATIONAL_OWNERS.dnSupervisor` pour cette action.
Un propriétaire générique « DN » ne suffit plus. Superviseur/SU voient le bouton ;
dn_agent, assistant_dn, réception et assistant_dg ne le voient pas. Consultation
reste possible. Le refus API403 existant reste inchangé et testé.

Les tests couvrent la matrice de rôles et le clavier : Entrée sur un dossier prêt
ne fait qu’amener le superviseur au bouton, sans mutation ; l’agent ne peut ni
faire apparaître ni invoquer ce bouton. L’ancien test clavier simulait un agent
pour ce cas positif : son rôle a été corrigé et le cas négatif explicite ajouté.

## 4. FIX-02 — tâche second DG découvrable

La file existante `/circuit-directeur-dn` accueille la tâche dans son onglet initial
« À transmettre », sans nouvelle boîte générique. Le dossier/référence, le libellé
de transmission et le lien vers sa phase préliminaire y sont visibles. La tâche
est une projection de travail, pas un faux circuit DG ou une nouvelle étape stockée.

Le GET existant `/api/dn-annotation-tasks` reste réservé à assistant_dn/SU. Les
candidats CI sont chargés en lots ; la disponibilité provient de la capability
existante `sendProposalToDg`, dérivée des artefacts M3. Avant CI, sur un historique
incomplet, sur M3 clos ou après transmission : pas de tâche active. Le lien réutilise
la phase et sa commande protégée existante, sans autorité métier supplémentaire.
Validation CI et transmission invalident la file React Query, y compris si elle
était déjà en cache. Budget mesuré fixe :5 lectures sans candidat,17 avec un ou
plusieurs candidats ; aucun appel workflow par dossier.

## 5. FIX-03 — cycle de publication

Après `madeAvailableAt`, la capability de publication devient fausse ; le workspace
masque aussi le bouton si la date publiée est présente dans une réponse ancienne
dont la capability serait encore vraie. Il affiche « Formulaire disponible » et
« Publié le … », avec les informations de consultation existantes. L’état persiste
au rechargement. Pas de republication ni de modification de l’idempotence backend.
L’autorité de publication superviseur/SU et les préalables d’orientation sont conservés.

## 6. FIX-04 — règle du CR de réunion finale

Règle CDC mise en œuvre : réunion `preliminary` tenue → CR transmis par DN/équipe
de certification → lecture/téléchargement par le postulant. **Aucun retour signé
du postulant pour ce CR.** Le courrier de clôture reste un circuit séparé.

Le backend acceptait déjà ce type avec `attachMeetingReport`, propriétaire
`meeting_report`, et excluait déjà `preliminary` du retour signé. Aucun second
modèle ni nouvelle commande n’a été créé. La projection ajoute une disponibilité
`preliminaryMeeting.canUploadReport` : réunion tenue, M3/dossier ouverts, règles
de gel existantes respectées. L’Admin combine ce domaine avec l’autorité DN de
dépôt, indépendamment de l’autorité superviseur de planification.

Le workspace affiche dépôt, consultation/téléchargement et remplacement versionné.
M3 clos reste en lecture seule. Portal présente le CR de réunion préliminaire et
ses liens, sans bouton de retour signé ni message de signature/transmission signée,
même avec d’anciennes données signées incohérentes dans la réponse.
La readiness est explicitement vérifiée vraie **avant** le dépôt facultatif du CR :
aucun nouveau prérequis de CR, signé ou non, pour la clôture M3.

## 7. Régression orientation

Le parcours préparé → retour signé postulant → CR final et le parcours logiciel
de finalisation sur place conservent leurs règles. Les tests existants de rapports
signés et la séquence backend préliminaire restent exécutés avec les nouvelles
assertions. La suppression des contrôles de signature Portal est limitée au type
`preliminary` ; elle ne s’applique pas à l’orientation. T028 reste néanmoins une
recette **manuelle** à refaire, distincte de ces vérifications automatisées.

## 8. FIX-05 — accès aux preuves de clôture

Le workspace M3 conserve la lecture des documents après clôture au lieu de la lier
aux capacités de mutation devenues fausses. Il active une option ciblée
`showPreparedAfterClosure` du composant existant : « Consulter le courrier préparé »
et « Consulter le retour signé ». Cette option vaut false par défaut ; les autres
phases et FORMAL-V2 gardent leur présentation existante. Aucun URL de stockage
brut : liens/grants fichiers protégés habituels.

Après une vraie clôture M3 par retour signé, tests HTTP des deux fichiers :

| Identité | Résultat |
|---|---|
| dn_supervisor / SU |200 |
| réception / assistant_dg |200 selon la politique de circuit existante |
| postulant propriétaire |404 |
| autre postulant |404 |

Les droits fichiers sont inchangés. Portal conserve les états externes neutres,
sans nouveau téléchargement du courrier interne de clôture.

## 9. Tests de rôle et de capability

T008 : matrice d’ouverture et clavier, API403 conservé. T059 : file réservée
assistant_dn/SU, disponibilité CI exacte, suppression après transmission et cache
chaud. Publication : avant/après, réponse ancienne et rechargement. CR final :
dépôt/remplacement superviseur et dn_agent ; assistant_dn403 ; retour signé
postulant409 ; aucune chaîne `meeting_report_signed` créée. CR courant : lecture
et téléchargement staff/SU/postulant propriétaire200, autre postulant404. Sur M3
clos : lectures200, mutations409. Aucun élargissement de la whitelist Portal.

## 10. Tests Admin

Tests ciblés :46 contrôles panneau/workspace,11 contrôles file DN/libellés ; puis
19 contrôles panneau/page incluant la correction clavier. Suite complète finale
consignée en section13. La première exécution complète a révélé uniquement
l’ancienne fixture clavier agent ; le test positif est devenu superviseur et un
test négatif agent a été ajouté, sans retirer d’assertion d’autorisation.

## 11. Tests Portal

Tests du panneau CR avant/après disponibilité, lecture seule et données signées
anciennes. Suite complète fraîche :203/203,21 fichiers. Orientation et liens
profonds préexistants restent couverts. Aucun nouveau formulaire Portal ni flux
de signature n’a été ajouté.

## 12. Tests API

Projection ciblée12/12 ; file DN et gardes8/8 ; séquence préliminaire et rapports
signés24/24 sur PostgreSQL jetable. Suite complète fraîche :1070/1070,221 suites,
aucun échec/annulation/skip,147.1s. Ce sont des tests automatisés réels, pas une
réexécution des107 lignes de recette atelier.

Les bases `aidn_workshop_<timestamp>` étaient nouvelles, locales, migrées avec les
migrations déjà commises et les paramètres/utilisateur système de fixture. Elles
sont supprimées en finally. Aucune base de développement/staging n’a été migrée,
réinitialisée, réparée ou modifiée.

## 13. Vérification complète

Résultats finaux : **API 1070/1070** (221 suites, aucun skip), **Admin 547/547**
(56 fichiers), **Portal 203/203** (21 fichiers). `npm run typecheck` et `npm run build`
passent sur les workspaces touchés, y compris le contrat partagé. ESLint ciblé
sur tous les fichiers TypeScript/TSX modifiés et diff check passent. Revue croisée
indépendante : aucun défaut matériel relevé sur le périmètre des cinq corrections.

Commandes exactes depuis la racine, sauf tests API depuis `apps/api` :

```text
npm run build --workspace=packages/shared
node --import tsx --test --test-concurrency=1 "src/**/*.test.ts"
npm test --workspace=apps/admin -- --maxWorkers=2 --minWorkers=2
npm test --workspace=apps/portal -- --maxWorkers=2 --minWorkers=2
npm run typecheck
npm run build
git -c core.safecrlf=false diff --check --ignore-submodules=all
```

ESLint local a reçu l’union des fichiers `.ts/.tsx` modifiés/ajoutés dans apps et
packages. Avertissements Router/Vite et normalisation LF→CRLF préexistants non
bloquants. Pas de nouvelle recette navigateur/manuelle revendiquée.

## 14. Schéma et exclusions

Aucune migration, modification de schéma ou de politique d’accès fichiers.
Pas de changement d’orchestration M3, readiness, orientation, circuits Directeur
DN/DG, proposition/CI, juridique, équipe, planification ou clôture. Les commandes
existantes sont réutilisées ; les corrections portent sur leur disponibilité et
leur découverte/présentation. Aucun changement de modules/formal-request,
phase-closure backend, deep-evaluation ou des migrations FORMAL. Le composant
Admin partagé de clôture n’ajoute l’option de lecture du préparé qu’à M3.

## 15. Correspondance des constats manuels

| Constat fourni | Correction et régression automatisée | Statut de recette manuelle |
|---|---|---|
| T008 | FIX01 : rôle et clavier d’ouverture |À refaire sur l’application |
| T059 | FIX02 : découverte dans À transmettre, CI→envoi |À refaire avec Assistante DN |
| T029 observation |FIX03 : publication puis rechargement |À refaire |
| T078 / T082 observation |FIX04 : CR final transmis sans retour signé |À refaire |
| T082 preuve de clôture |FIX05 : préparé et signé accessibles selon rôle |À refaire |
| T028 signature sur place |Règles intactes ; tests logiciels de régression |**Retest manuel restant** |

Les autres résultats de la grille fournie ne sont ni requalifiés ni annoncés
comme nouvellement PASS. Aucun document historique ou résultat d’atelier inventé.

## 16. Checklist de retest manuel

1. Agent DN : dossier prêt M3, bouton absent, Entrée sans ouverture. Superviseur
   puis SU : bouton présent ; tentative API agent toujours403.
2. Assistante DN : file normale avant CI, après CI et après transmission ; tâche
   visible uniquement au bon moment, référence/lien corrects, pas de doublon.
3. Publier la pré-évaluation puis rafraîchir : état/date publiés, plus de mutation.
4. Réunion préliminaire finale tenue : DN dépose puis remplace le CR ; postulant
   consulte/télécharge. Aucun retour signé proposé. Après clôture, lecture seule.
5. Superviseur/SU : consulter le préparé et le signé depuis M3 clos. Vérifier
   réception/assistant DG selon leurs surfaces existantes et refus Portal.
6. **T028** : refaire explicitement le scénario de signature sur place en atelier,
   en conservant le parcours d’orientation et son CR final.

## 17. Prochaine étape

Exécuter ce retest manuel ciblé et compléter la grille atelier avec les preuves
réelles. La présente intervention s’arrête après le commit local dédié. Aucun
push, amend ou démarrage de FORMAL-V2B3.

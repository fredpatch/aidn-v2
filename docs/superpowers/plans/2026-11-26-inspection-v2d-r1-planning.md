# INSPECTION-V2D-R1 — Révision du design FB-20 / FB-21

**PLANNING REVISION ONLY.** Aucun code applicatif, aucune migration, aucune écriture en base, aucun commit. Ce rapport remplace les propositions métier de [V2D initial](2026-11-26-inspection-v2d-planning.md), conservé comme historique.

**Objectif :** équipe finale du dossier → inspection réalisée → dépôts de pièces déjà validées hors AIDN → CR de clôture signé retourné et final → dossier de résultat complet, figé et lisible par le propriétaire. Zéro FNC est légitime. M6 reste ouvert.

**Architecture proposée :** réutiliser l’équipe finale M3, la visite exacte créée à confirmation du plan, deux tables nouvelles de résultat/FNC, les versions et fichiers protégés existants. Réutiliser les règles et primitives des CR partagés avec un adaptateur de contexte M6, sans agenda supplémentaire ni moteur parallèle. La complétude est calculée ; un reçu technique `completed_at` rend le gel irréversible sans simuler une approbation.

**Autorité :** pièce jointe `44964d02-3f80-411a-a62a-98bccbaad322/Pasted text.txt`, décisions confirmées après revue V2D. Les recommandations techniques ci-dessous ne prétendent pas être déjà implémentées. Date : 26 novembre 2026.

## 1. Baseline et limites

SHA **`49c1422622e27b4a93b2e002f6b09f283edc3ac1`**, branche `codex/inspection-v2c3`. Fondation C1 `60a17a088c522d4cd1911e868bf3660473d58415`, C2 `91c30af754756ca77d63c551d4ed8d2f86e06ea3`.

FB-16–19 restent GREEN. Les 2002 tests/20 contrôles navigateur sont les résultats consignés de C3, pas de nouveaux résultats V2D-R1. FB-20/21 ne deviennent pas GREEN avec un document. Aucun PAC, cycle individuel accepter/rejeter/clôturer les FNC, courrier M6 signé, refonte M7 ou pilotage CI FB-25 n’est implémenté ou détaillé ici. FB-11 M6 reste globalement MISMATCH tant que les chemins historiques de fermeture automatique subsistent.

## 2. Sources et cache inspectés

| Source relative au dépôt | Ce qui a été vérifié |
|---|---|
| Plan V2D initial, audit `docs/technical/inspection-v2a-audit.md`, plans V2B et rapports C1/C2/C3 | Contexte, points retirés et contraintes de compatibilité |
| `exploration-cache/06-workflows/INSPECTION_V2{A_AUDIT,C1_FOUNDATION,C2_RESPONSE_FINANCE,C3_UI_ACCEPTANCE}.md`, task records/manifest | État historique/courant ; caches antérieurs ne remplacent pas les nouvelles décisions métier |
| `apps/api/src/shared/db/schema.ts` : dossierTeamProposals, dossierTeamProposalMembers, dossierTeams, dossierTeamMembers, legalDecisionTasks | Proposition et équipe finale séparées ; uniques par dossier et par membre |
| `modules/dossier-teams/{dossier-teams.service,team-validation,dossier-teams.input,dossier-teams.route}.ts` | Lecture finale, membres éligibles DN actifs, verrous M3 et routes actuelles |
| `modules/legal-decisions/legal-decisions.service.ts` : finalizeDossierTeam | Officialisation explicite après preuve de Décision ; membres finaux écrits à partir du document, pas copie automatique de proposition |
| `modules/site-inspection/site-inspection.{service,route,controller}.ts`, `audit-plan/audit-plan.{service,response,invoice,evidence,facts}.ts` | Commande tenue actuelle, dépendance R3, visite liée exacte, locks C2 et garde d’upload inspecteur R3 |
| `modules/meetings/{meetings.route,meetings.service,meeting-signed-report.service,formal-meeting-report.service,formal-meeting-report.evidence,meeting-write,meeting-confirmation}.ts` | CR préparé remplaçable avant signature ; chaîne signée séparée ; preuve prepared/signed avant final Formal ; guards meeting/M4 |
| `modules/preliminary-workflow/preliminary-workflow.service.ts` et view/tests | Preliminary final exige prepared et signed ; orientation autorise aussi un final direct sur place : ne pas recopier cette exception |
| `modules/uploads/{upload-attachment,storage-context,uploads.types,uploads.service,uploads.admin.controller}.ts`, `modules/files/{file-context,file-access.policy,file-grant}.ts` | Owners, claim/link/version, grants, protection relink/trash et fallback de lecture M6 à limiter |
| `site-inspection/applicant-view.ts`, Admin M6/InspectionPane/MyInspections et Portal SiteInspectionSection | Projections, actions R3 et accès UI à adapter vers membership ; pas seulement masquer des boutons |
| `packages/shared/src/operational-queue.ts`, `modules/phase-closure/phase-closure.policy.ts`, `modules/certificates/certificates.service.ts` | Discovery actuelle, courrier M6 différé, ouverture M7 seulement après fermeture M6 |

Les chemins `modules/...` ci-dessus sont sous `apps/api/src/`. Les constats d’équipe et CR ont été relus pour R1. Aucun sous-module de référence n’est utilisé comme source applicative courante ni modifié.

## 3. Décisions métier incorporées et propositions retirées

| Sujet résolu | Design courant |
|---|---|
| Opérateur/rédacteur | Tout membre actif de l’équipe finale affectée au dossier ; ni R3, ni CI, ni SU par simple rôle |
| Validation des documents | Chef de service / superviseur DN hors AIDN ; l’équipe téléverse les pièces déjà validées |
| Validation interne du package | **Supprimée** : pas d’action, endpoint, permission ou approbateur interne |
| FNC | Zéro, une ou plusieurs ; chaque FNC existante doit être documentée ; aucune FNC « néant » |
| CR clôture | Préparé/transmis → signé par le postulant hors application → retour enregistré par l’équipe → final |
| Visibilité résultat | Dossier complet accessible au postulant propriétaire, lecture seule ; incomplet interne |
| Gel | Transition automatique vers complétude provoquée par la dernière preuve, pas une validation métier AIDN |
| M6/M7 | Complétude laisse M6 ouvert et M7 indisponible ; suites FB-22–24 distinctes |

Les anciens noms `validated_by_user_id`, `validated_at`, `canValidateResultPackage`, stage `result_validated` et endpoint `/result-package/validate` sont **retirés de la proposition de résultat**, sans toucher aux champs homonymes du paiement existant. L’abstraction O/E/V et les anciennes questions d’attribution sont retirées. Ne pas remplacer l’ancienne validation par un bouton « publier » déguisé.

## 4. Équipe existante : réutilisation directe

**Oui, l’équipe finale existe et peut être réutilisée sans table d’équipe M6.**

- Proposition : `dossier_team_proposals(request_id, proposed_approval_number, ci_validated_at/by, ...)` et `dossier_team_proposal_members(proposal_id,user_id)`. La consultation/validation CI de cette proposition M3 n’est pas un droit opérationnel M6.
- Équipe finale : `dossier_teams(id, request_id UNIQUE, approval_number, finalized_by, finalized_at, ...)` et `dossier_team_members(id, team_id, user_id, created_at)` avec UNIQUE(team_id,user_id) et index user_id.
- `finalizeDossierTeam` vérifie dossier/M3, proposition, tâche juridique et preuve réelle de Décision, puis écrit une équipe finale distincte et ses membres. La présence dans la proposition seule, son validateur CI, l’auteur de la Décision ou le finalisateur ne donnent aucun membership final implicite.
- Les sélecteurs de membres actuels acceptent des utilisateurs actifs `dn_agent`/`dn_supervisor`. Cela explique les comptes finaux attendus aujourd’hui ; l’autorisation M6 doit lire **la membership finale persistée**, pas réinventer une équivalence DN = membre.
- Aucun mécanisme courant d’édition de l’équipe finale après officialisation n’a été trouvé dans ces commandes. Ne pas créer ici une réaffectation ; une évolution future devra protéger les transactions M6 par les mêmes verrous.

Predicate partagé proposé `isAssignedDossierTeamMember(executor, requestId, actorUserId)` : équipe finale du request, ligne membre correspondante, utilisateur actif. Pas de création à la lecture, pas de recopie depuis proposition, pas d’équipe déduite du visiteur affecté. Équipe absente/vide ou compte inactif → refus et blocker explicite. La requête peut être batchée pour les listes.

**Affectation du plan et agenda.** Conserver `assigned_inspector_id` comme identifiant du référent principal/de réservation de créneau, sans changer la colonne existante. `meetings.dn_agent_id` ne supporte qu’un utilisateur et réserve son créneau ; ce n’est pas une liste d’équipe. Le dossier porte l’équipe plus large. Tout membre final actif peut enregistrer la réalisation et les composants, même s’il n’est pas ce référent.

**Incompatibilité C1 démontrée :** l’upload du plan exige actuellement un `r3_agent`, et le sélecteur Admin charge ce rôle. Pour les futurs plans, remplacer cette éligibilité/sélection par les membres actifs de l’équipe finale, libellé « Référent du créneau ». Conserver les pouvoirs de transmission DN/SU existants de FB-16 ; le choix du référent n’est pas une nouvelle permission de réponse ou de validation. La création de visite à confirmation reste identique, liée à cette seule référence.

Les plans déjà transmis/facturés peuvent garder un ancien référent R3 non membre comme **métadonnée historique de calendrier**. Aucun backfill, changement de PDF, nouvelle réponse, transfert de paiement ni replanification après facture. Leur opération M6 exige l’équipe finale réelle, sans exiger que l’acteur soit cet ancien référent. Les liens date/lieu/id plan-visite restent vérifiés ; l’ancien rôle ou l’absence de membership du référent ne deviennent pas un pouvoir d’écriture. Réserver les créneaux de toute l’équipe est hors périmètre.

## 5. Autorisation FB-20 révisée

Une seule responsabilité opérationnelle : **membre actif de l’équipe finale du dossier**. Routes authentifiées staff puis contrôle membership au service ; un allowlist `r3_agent`/SU existant ne doit pas bloquer un membre légitime ni autoriser un non-membre. Ne pas créer de rôle SQL inspection_operator.

DN non membre, R3 seul, CI seul et SU seul : pas de mutation. Un utilisateur portant plusieurs rôles peut agir s’il est effectivement membre final actif ; le droit vient de cette affectation, pas de son rôle CI/SU. Le compte rendu d’audit attribue l’action à cet utilisateur réel et mentionne teamId/memberId observés. Aucune usurpation du référent ou du postulant.

DN/superviseur garde une lecture de supervision selon les droits existants, sans nouveau bouton d’approbation. La lecture support SU n’autorise jamais une mutation de preuve gelée. Aucun redesign FB-25 des rôles ou de la portée de pilotage.

## 6. Prédicat d’exécution et preuve

```text
canMarkInspectionPerformed =
  dossier ouvert selon politique existante
  AND phase M6 ouverte et aucun M7
  AND paiement M6 unique et validated, validation financière cohérente
  AND plan non supersédé unique, confirmed par le propriétaire réel
  AND PDF épinglé du plan courant vérifié (version/owner/asset/physique)
  AND visite exacte = plan.site_visit_id, type site_visit, même M6
  AND visite scheduled, date/lieu/référent correspondent au plan
  AND confirmation opérationnelle selon helper existant (site_visit not_required)
  AND pas de visite opérationnelle concurrente ambiguë
  AND actor utilisateur actif membre de l’équipe finale de ce dossier
  AND absence de package ou package de reprise exactement cohérent
```

Pas de condition actor == assigned_inspector_id. Pas de rôle R3. La validité de l’utilisateur de calendrier reste référent existant et cohérence FK ; l’activité exigée pour agir est celle du membre authentifié. Pas d’approbation CI/Finance supplémentaire, ni de nouvelle confirmation meeting. Ne pas réutiliser le guard de première facture, qui exige awaiting_invoice et ne convient pas après paiement validated.

Commande renforcée : scheduled→held + `SITE_VISIT_HELD` + package vide liés exactement, **une transaction**. Heure serveur enregistrée, acteur réel, IDs plan/version/visite/team dans l’audit. `held` reste l’autorité FB-20, sans nouvelle entité d’exécution. Date terrain distincte non inventée. Les états existants rescheduled/no_show/file_cancelled restent bloquants ; pas de nouveau cycle started/paused/report après facture.

## 7. Schéma package sans validation interne

**Deux tables de domaine nouvelles seulement.** Le package est créé à la réalisation réelle, jamais au GET ni avant held.

| `inspection_result_packages` | Type / contrainte recommandée |
|---|---|
| id | serial PK |
| phase_id | integer NOT NULL FK phases.id, UNIQUE |
| audit_plan_id | integer NOT NULL FK inspection_audit_plans.id, UNIQUE |
| site_visit_id | integer NOT NULL FK meetings.id, UNIQUE |
| supervision_document_version_id | integer NULL FK document_versions.id, UNIQUE si renseigné |
| closure_prepared_document_version_id | integer NULL FK document_versions.id, UNIQUE si renseigné |
| closure_signed_document_version_id | integer NULL FK document_versions.id, UNIQUE si renseigné |
| revision | integer NOT NULL DEFAULT0, CHECK >=0 |
| created_by_user_id | integer NOT NULL FK users.id, membre qui enregistre la réalisation |
| created_at | timestamp NOT NULL heure serveur |
| completed_at | timestamp NULL, reçu technique du premier passage complet/gel |

Checks proposés : retour signé exige prepared présent ; pointeurs prepared/signed distincts ; completed_at renseigné exige supervision/prepared/signed présents. L’existence et la validité des FNC/documents, membership et états de phase sont intertables et recontrôlés sous verrous, pas dans des CHECK SQL impossibles.

Conserver la proposition de FK composite `(audit_plan_id,phase_id,site_visit_id)` vers une clé unique `(id,phase_id,site_visit_id)` du plan pour empêcher le croisement de contexte. Pas de team_id dans le package : l’équipe courante se résout par dossier, sans snapshot d’autorisation périmé. Les traces d’acteur/team restent dans l’audit. Pas de table supervision/CR, ni de colonne complete/published/validator, ni de nouveau statut de phase.

**Pourquoi completed_at est justifié :** la complétude doit rester calculée sur des preuves physiques ; une suppression de fichier hors application peut la rendre fausse plus tard. Sans reçu monotone de gel, cela rouvrirait à tort les éditions. completed_at enregistre le moment serveur où la dernière pièce a rendu le dossier disponible et fige sa révision. Ce n’est ni une validation interne ni une autorisation à ignorer un fichier manquant. Ne jamais remettre ce champ à NULL ni le déduire d’un GET.

## 8. Schéma FNC conservé

`inspection_fncs` : id serial PK ; result_package_id integer NOT NULL FK package (RESTRICT) ; client_creation_id uuid NOT NULL ; business_reference text NULL ; description text NOT NULL ; document_version_id integer NULL FK document_versions.id, unique si renseigné ; created_by_user_id integer NOT NULL FK users ; created_at timestamp NOT NULL.

UNIQUE(result_package_id,client_creation_id) pour reprise ; cet index sert aussi les lectures par package. Référence facultative trim non vide <=100 si présente ; description trim non vide <=4000, bornes techniques proposées. Pas d’unicité de référence ANAC inventée. ID interne stable et affichable ; pas de FK directe supplémentaire vers phase ou visite, résolues par package.

Document absent permis pendant préparation. Pour la recette de base, une FNC existante exige un PDF réel pour être pleinement documentée ; l’alternative « description structurée seule » reste la question métier1 (§27), sans changer l’identité de FNC. Aucun accepted/rejected/closed/future_status, PAC ou action corrective. Corrections de description/référence et document avant gel seulement. Aucune suppression silencieuse, aucun retrait assimilé à FB-23. Ne pas ajouter de champs de cycle individuel anticipés.

## 9. Zéro FNC

`fncCount = 0` est un résultat valide. La quantification est universelle : **toutes les FNC existantes** sont documentées ; sur une liste vide, cette condition est satisfaite. Le rapport de supervision constitue le résultat réel, pas une FNC fictive.

Quand les autres preuves sont prêtes, zéro FNC permet complétude, accès propriétaire et gel. UI : « Aucune non-conformité relevée (0 FNC) ». Ce texte est un rendu du résultat complet, pas une preuve synthétique insérée en base. Tant qu’incomplet, afficher « Aucune FNC enregistrée » en interne sans conclure à l’absence définitive de constat.

Le gel porte sur la liste exacte au dernier dépôt : créer toutes les identités FNC avant la pièce qui complète le dossier. Si une FNC est ajoutée en concurrence après que le zéro-FNC a gagné et gelé, elle est refusée ; pas de liste évolutive après accès postulant. Les corrections formelles ultérieures sont séparées.

## 10. Rapport de supervision

L’équipe prépare le document et obtient sa validation Chef de service/superviseur **hors AIDN**. Dans AIDN : dépôt PDF déjà validé → preuve/version courante ; remplaçable avec IDs/révision attendus tant que package non gelé. Aucun draft textuel AIDN, approbateur, visa interne ou bouton valider.

Après held seulement, comme les autres composants. Owner `inspection_supervision_report`, ownerId=package.id. Le dernier dépôt de supervision peut lui-même rendre le dossier complet si CR final et FNC sont prêts : appeler la même décision de complétude après **chaque** mutation, pas seulement après le CR.

## 11. CR signé : réutilisation et séquence exacte

**Constats existants.** Le préparé utilise `meeting_report`, remplaçable jusqu’au retour signé. Le retour utilise une chaîne distincte `meeting_report_signed` et gèle le préparé. Formal et Preliminary vérifient prepared+signed réels avant dépôt final, avec fichier final séparé `orientation_report_final`. Orientation permet aussi un final sur place sans toute cette chaîne ; cette exception ne convient pas à R1. Le retour existant est téléversé par un token postulant, alors que R1 impose un enregistrement par l’équipe. Les services ouvrent leur transaction et verrouillent un meeting/M3/M4 : ils ne peuvent être appelés tels quels en transaction M6.

**Choix : réutiliser le noyau documentaire et les règles de chaîne, avec adaptateur package.** Ne pas créer un meeting de clôture artificiel avec date/statut held inventés pour satisfaire le schéma. Ne pas réaffecter preliminary/formal/orientation au M6, ni détourner site_visit en CR. La preuve CR appartient au résultat de l’audit. Aucune nouvelle négociation, agenda, table CR ou moteur générique de workflow.

**Réutilisation future ciblée :** factoriser un petit helper transactionnel de preuves CR à partir des vérifications Formal/Preliminary : exiger la version préparée épinglée courante, une chaîne signée distincte, les assets physiques et le gel du préparé à signature. Réutiliser claimUploadAsset/linkLockedAsset/versionValues/trashCurrentVersions et les contrôles PDF/grants. Les adaptateurs meeting gardent leurs rôles, leurs trois fichiers et leurs exceptions actuelles ; l’adaptateur M6 utilise membership/phase/package et les mêmes invariants préparé-signé-final applicables. Pas de refonte globale des autres CR.

Séquence M6 recommandée :

1. Équipe dépose le CR préparé déjà validé hors AIDN ; dépôt = transmission immédiate au propriétaire, audit `INSPECTION_CLOSURE_CR_TRANSMITTED`, adresse préparée protégée disponible pour signature. Le timestamp est celui du dépôt, sans transmission par email implicite.
2. Le propriétaire consulte/télécharge, signe et retourne le CR hors AIDN. Consulter n’est pas signer ; l’application ne crée pas de signature ni de réponse sur ce geste.
3. Un membre actif de l’équipe dépose **le retour réellement signé**, en envoyant l’ID de version préparée auquel il répond. Propriété du PDF d’upload = staff réel ; audit userId du membre + propriétaire du dossier en détails, jamais applicantId comme s’il avait téléversé lui-même.
4. Dans cette même transaction, le retour est enregistré et le CR devient **final**. Le document final autoritatif est cette copie signée, pas un PDF supplémentaire artificiel. Les preuves prepared et signed restent deux chaînes distinctes. Un événement technique `INSPECTION_CLOSURE_CR_FINALIZED` accompagne le retour, sans approbation supplémentaire ni bouton de validation du package.

Les stades préparé/transmis, signé-retourné et final sont visibles dans l’historique ; signé et final peuvent avoir le même instant, puisqu’ils sont commis ensemble. `finalDocumentVersionId` est une projection de closure_signed_document_version_id, vérifiée avec le préparé ; pas un troisième pointeur stocké ni une troisième copie. `finalRecordedAt` se lit dans l’événement d’enregistrement/version, sans date terrain fabriquée.

Cette spécialisation reprend le cycle et les protections existants, **sans prétendre que Formal/Preliminary finalisent aujourd’hui automatiquement sur retour signé**. R1 dit que l’équipe enregistre le retour puis le CR devient final ; n’ajouter ni troisième dépôt obligatoire ni approbation DN interne qui ne sont pas demandés. Les autres workflows ne changent pas.

Préparé remplaçable avant retour seulement ; remplacement révoque l’accès courant à l’ancienne version préparée. Retour différent sur un CR déjà final refusé ; retry exact retourne la même preuve. Si le package reste incomplet pour autre pièce, le CR final et son préparé sont néanmoins déjà figés.

## 12. Complétude autoritative dérivée

```text
isInspectionResultPackageComplete(facts) =
  inspection réellement réalisée (visite exacte held + audit réel)
  AND package exact plan/visite/phase cohérent
  AND plan confirmé réel, paiement validé et contexte M6/dossier ouvert sans M7
  AND supervision épinglée courante valide (owner/version/asset/physique)
  AND CR clôture final : prepared exact valide + retour signé exact valide
      + événement réel d’enregistrement/finalisation correspondant
  AND chaque FNC existante a ses données requises et sa preuve requise valide
```

Aucun minimum FNC. Retourner complete, fncCount et blockers ciblés : supervision manquante, prepared absent, retour signé/final absent, FNC incomplète avec fncId, preuve cassée ou conflit de contexte. Pas de `FNC_REQUIRED` pour la seule liste vide.

Une FNC avec seulement un PDF sans identité/description n’est pas complète. Un préparé unsigned ne suffit jamais. Une URL, un champ non nul ou une extension .pdf ne remplace pas les checks physiques existants. La validation externe est un prérequis métier du dépôt, pas une décision AIDN calculée à partir du contenu du PDF.

Après chaque mutation, calculer le predicate sous verrous sur le nouvel état : si complete et completed_at NULL, écrire l’instant unique et audit `INSPECTION_RESULT_PACKAGE_COMPLETED` avec revision, FNC IDs et versions exactes. Les GET ne réparent pas un reçu manquant. Un état complet sans reçu, constaté hors chemin normal, est une anomalie d’intégrité à traiter explicitement, pas une publication à la lecture.

## 13. Accès propriétaire et publication dérivée

Résultat complet : `owningApplicant && complete && currentEvidenceValid && completionReceiptCoherent` → lecture supervision, **toutes** les FNC et CR final. Le reçu est une garantie technique de commit/gel, pas un bouton publish. Pas de published flag/date/action, pas de stade séparé de publication. Projection Portal whitelist, sans acteurs internes ni drafts/historique ; Foreign applicant404.

Incomplet : résultat détaillé réservé équipe/DN ; Finance ne reçoit pas les pièces via le fallback M6. Accès direct, viewer, téléchargement et grant natif appliquent la même règle et recontrôlent l’état lors de l’utilisation.

**Exception nécessaire au circuit de signature, distincte du dossier de résultat :** le propriétaire doit pouvoir lire le **seul CR préparé courant transmis** avant complétude pour le signer. Un panneau/action « CR de clôture à signer » et son lien protégé servent ce besoin, sans exposer supervision, FNC ni package partiel. Le retour final reste dans le résultat après complétude. Ne pas appliquer aveuglément « package incomplet ⇒ aucun accès au préparé », qui rendrait la signature impossible. Cette exception découle de la transmission confirmée, pas d’une publication partielle du résultat.

Aucun upload de retour par le postulant n’est ajouté : l’équipe enregistre son retour reçu hors AIDN, conformément à la décision métier. La projection rappelle « Retour signé enregistré par l’équipe » et ne transforme pas un dépôt staff en action authentifiée du postulant.

## 14. Gel à complétude et révision

`completed_at` monotone gèle supervision, liste/données/documents FNC et les preuves CR. La dernière commande de pièce incrémente revision pour son changement, puis vérifie la complétude et écrit completed_at/audit **dans le même commit**. Aucune édition ni revision supplémentaire après ce commit, y compris ajout FNC à une liste vide.

Le CR a en plus son gel local dès retour/final, même si le reste est encore incomplet. Avant ce point, prepared peut être remplacé ; après, pas de changement silencieux de ce que le postulant a signé.

Un fichier disparu après complétude rend le résultat indisponible/invalide en lecture et bloque le handoff, mais ne supprime jamais le reçu de gel. Pas de réouverture d’édition parce que complete devient faux. Corriger un package publié relève d’un amendement formel futur (§27), pas d’un override SU.

Tous les chemins génériques relink/trash/restore/version doivent respecter le gel et les chaînes. Réserver les nouveaux owners aux commandes métier même avant complétude ; ne pas laisser une mutation générique devenir une « dernière pièce » sans recalcul transactionnel. Pas d’immutabilité SQL absolue revendiquée contre un administrateur DB ; obligations applicatives contrôlées à toutes les entrées.

## 15. Neutralisation du verdict historique — D1

`managedInspection = existence de toute preuve inspection_audit_plans pour ce M6 OU package`. Pour managed : refus au service et HTTP de `submitInspectionVerdict`, aucune insertion site_inspections, aucune fermeture. Ne pas se limiter au plan courant valide : un document cassé ou plan supersédé ne crée pas un fallback legacy.

Supprimer l’action de verdict et le texte de clôture automatique sur ces dossiers dans page M6, queue/cockpit/discovery et workspace opérationnel. Conserver les anciennes lignes en lecture, sans conversion en résultat. Le guard est requis avant tout composant, dès D1. Les chemins legacy explicitement séparés ne prouvent jamais la complétude R1.

## 16. Invariant M6 ouvert

Après complétude : **phase.status=open, closed_at=NULL**, aucun M7 créé. Aucun appel à la fermeture générique ou à l’ouverture de certificat. Le test doit aussi appeler directement l’ouverture M7 et obtenir son refus M6_NOT_CLOSED. UI : « Dossier de résultat complet — phase en cours », jamais « Phase clôturée ».

## 17. Handoff FB-22 / FB-23

Zéro FNC : dossier complet, aucun PAC/traitement FNC requis ; se diriger ultérieurement vers le circuit de clôture, sans l’exécuter ici. Une ou plusieurs FNC : propriétaire voit les constats ; les IDs FNC gelés deviennent les références autoritatives de FB-22/23. Les modules futurs porteront décisions/actions/historique sans réécrire le constat. Aucune table ou colonne future_status/PAC ajoutée maintenant.

## 18. Handoff FB-24

Le CR de **réunion** de clôture final n’est pas le **courrier de clôture M6 signé retourné**. Un CR final ou un dossier sans FNC ne ferme donc pas la phase. FB-24 restera un circuit distinct ultérieur ; avec FNC, il dépendra de leur traitement futur. Aucun schéma de courrier, règle de résolution ou redesign M7 ici.

## 19. API révisée proposée

Préfixe `/api/site-inspection`. Actor de session uniquement ; aucun champ prétendant validatedBy, completedAt, membreId d’un tiers ou statut de phase.

| Route future | Contrat |
|---|---|
| PATCH `/site-visits/:meetingId/held` | `{expectedPlanId,expectedDocumentVersionId}` pour managed ; membership finale + faits exacts ; retourne visite/package/capacités |
| GET `/phases/:phaseId/result-package` | Interne selon audience, résultat propriétaire seulement si complet ; pas de création à la lecture |
| POST `/phases/:phaseId/supervision-report` | `{uploadAssetId,expectedRevision,expectedDocumentVersionId:number|null}` |
| POST `/phases/:phaseId/fncs` | `{clientCreationId,businessReference?,description,uploadAssetId?,expectedRevision}` |
| PATCH `/fncs/:fncId` | `{businessReference,description,expectedRevision}` ; parents/ID stables |
| POST `/fncs/:fncId/document` | `{uploadAssetId,expectedRevision,expectedDocumentVersionId:number|null}` |
| POST `/phases/:phaseId/closure-meeting-cr/report` | Dépôt/remplacement préparé + transmission immédiate ; `{uploadAssetId,expectedRevision,expectedDocumentVersionId:number|null}` |
| GET `/phases/:phaseId/closure-meeting-cr` | Projection du seul circuit préparé courant pour propriétaire ; interne équipe/DN ; aucune pièce résultat divulguée |
| POST `/phases/:phaseId/closure-meeting-cr/signed-report` | Membre équipe, `{uploadAssetId,expectedRevision,expectedPreparedDocumentVersionId}` ; retour reçu, preuve finale et éventuelle complétude/gel atomiques |

Les suffixes report/signed-report reprennent les conventions de `/api/meetings/:id/report` et `/:id/signed-report`, mais pas leur middleware de rôle/token ni leur transaction meeting. Pas de route package validate ou publish, ni bouton final-report supplémentaire requis par cette recommandation. Le final est la projection du retour signé réellement enregistré, pas un upload fictif supplémentaire.

HTTP : 400 entrée invalide ; 401 non authentifié ; 403 staff hors membership ; 404 étranger/hors audience ; 409 stale/contexte clos/M7/gel/preuve incohérente. Réponses de mutation : projection sûre + revision + complete + completedAt + capacités ; mettre le cache à jour avant refetch, pour conserver le succès même si GET échoue ensuite. Les codes distinguent freeze de stale et expliquent le blocker sans SQL/chemin disque.

## 20. Matrice d’autorisation

| Acteur | Réaliser | Rapport / FNC / CR préparé et retour | Lire incomplet interne | Lire résultat complet |
|---|---|---|---|---|
| Membre final actif du dossier | Oui, préconditions §6 | Oui, après held et avant gel ; CR préparé gelé dès retour | Oui | Oui |
| DN non membre / superviseur non membre | Non | Non ; validation externe ne confère pas d’édition | Selon lecture DN existante | Oui selon lecture DN |
| R3 seul non membre | Non nouveau flux | Non | Pas de nouveau droit global ; ancien scope legacy distinct | Pas de droit implicite |
| CI seul non membre | Non | Non | Pilotage FB-25 ultérieur, pas d’extension ici | Idem |
| SU non membre | Non | Non, y compris relink d’une preuve gelée | Support selon lecture existante | Support selon lecture existante |
| Propriétaire postulant | Non | Signe/retourne hors AIDN ; aucun endpoint de dépôt staff | Seulement CR préparé courant transmis, pas le package | Rapport, toutes FNC, CR final, lecture seule |
| Postulant étranger | Non | Non | Non | Non |
| Finance | Non | Non | Paiement/étape générique seulement | Pas de nouvelles pièces internes |

Capacités serveur : canMarkInspectionPerformed, canUploadSupervisionReport, canCreateFnc, canEditFnc, canUploadFncDocument, canManageClosureMeetingCr ; pour le CR, sous-capacités préparé/remplacement et retour selon chaîne. La lecture du préparé propriétaire est une capability séparée `canReadClosureCrForSignature`. Pas de capacité d’approbation interne.

Les membres réels peuvent porter plusieurs rôles ; réévaluer leurs droits actifs au moment de la commande et dans l’accès fichiers. Ne pas utiliser seulement les claims de rôle ou le sélecteur client. Les scopes de lecture et de mutation restent séparés.

## 21. Owners et réutilisation documentaire

| Owner proposé | ID | Preuve |
|---|---|---|
| inspection_supervision_report | package.id | Rapport courant |
| inspection_fnc | fnc.id | Document de la FNC |
| inspection_closure_meeting_cr | package.id | Préparé courant transmis |
| inspection_closure_meeting_cr_signed | package.id | Retour signé, également copie finale autoritative |

**Pourquoi ne pas employer directement meeting_report/signed/orientation_report_final :** leur ownerId désigne un meeting et leurs résolveurs, guards et contraintes le supposent. Employer un package.id risquerait collisions d’ID et fuite vers un autre meeting. Ajouter un meeting artificiel pour ses owners impose un faux créneau/held. Quatre owners sont donc le minimum sûr proposé ici ; deux pour le CR conservent prepared et signed sans que le courant de l’un trashe l’autre. Un owner final séparé est inutile quand le final est la même version signée ; aucun double lien d’un même asset.

Réutiliser pleinement upload_assets/document_versions, ownership d’upload authentifié, PDF physique, stockage M6, version history, grants et primitives transactionnelles. Stockage/contextes remontent package→phase→request→équipe/propriétaire. Le helper CR partagé est sans hypothèse ownerId=meetingId et n’accorde pas de permissions ; chaque adaptateur fournit son contexte/guards. Préserver toutes les règles existantes orientation/preliminary/formal et leurs trois chaînes quand elles sont requises. Aucune nouvelle catégorie utilisateur ou table de composants génériques.

## 22. Transactions, révision et concurrence

Ordre proposé compatible C2 : paiement FOR UPDATE → dossier FOR SHARE → M6 FOR UPDATE → équipe finale/membres FOR SHARE + utilisateur actif (ordre ID) → plans → visites → package → FNC → versions/assets (ordres ID). La lecture membership est refaite sous verrous. Les finalisations d’équipe M3 existantes prennent le dossier FOR UPDATE ; une future modification d’équipe doit prendre ce verrou avant de changer les membres. Pas de framework de locks global ni de verrou de rôle inversé par rapport aux services users.

- Réalisation : faits exacts, membership, CAS scheduled→held, package et audit atomiques ; rollback si audit/insert échoue. Retry exact cohérent retourne l’événement/package d’origine, sans nouvel audit. Ancien held sans package/audit correspondant ne s’adopte pas automatiquement.
- Chaque commande composant : contexte ouvert + membership + completed_at NULL, expectedRevision et expected versions ; claim/link/versions + revision++ + audit ; calcul final commun de complétude et pose du reçu si nécessaire, dans la même transaction.
- Préparé remplacé contre retour : expectedPreparedVersion tranche. Remplacement gagnant → ancien retour409 ; retour gagnant → prepared gelé. Pas de signature transposée silencieusement à V2.
- Retour signé : prepared réel courant, copie réelle distincte, créateur staff, puis preuve finale/audits et éventuel gel. Réponse réseau perdue : reconnaître le même asset déjà attaché, le même prepared et l’événement d’origine avant de refuser pour gel/révision ; retourner le résultat existant sans écrire. Retour différent après final409.
- FNC retry : UNIQUE(package,clientCreationId) ; même acteur/contenu normalisé/asset d’origine retourne l’ID initial malgré expectedRevision ancien ; même clé avec autre contenu409. Ne pas exiger que l’asset déjà consommé soit encore unlinked.
- Dernière pièce vs ajout/remplacement FNC : phase/package sérialisent. Si FNC incomplète est ajoutée d’abord, package reste incomplet ; si la pièce finale complète et gèle d’abord, ajout refusé. Même principe pour CR final vs remplacement supervision. Ni publication avant commit ni modification après gel.
- Deux dernières pièces concurrentes : chacune relit l’état après attente ; une seule pose completed_at et l’audit completion. Une requête stale peut devoir être renvoyée explicitement par l’utilisateur, jamais retargetée automatiquement.
- Supprimer/restaurer/relink : nouveaux owners réservés aux services métier, protection y compris SU. Aucun chemin générique asset-first qui attend ensuite le package et inverse les locks.
- Après completion, panne physique ne remet jamais completed_at à NULL. Lecture/projection dérivent intégrité et refusent une preuve cassée sans inventer un remplacement.

La révision désigne les contenus ; la dernière pièce l’incrémente puis la fige. Aucun compteur de validation ou publication séparé. Les fichiers sont préparés hors transaction puis revendiqués/revérifiés dedans, déplacements postcommit selon les primitives existantes avec leur cleanup. Les nouveaux owners doivent être intégrés à ces mêmes protections.

## 23. Historique et compatibilité

| Cas | Traitement |
|---|---|
| Plan C3 confirmé/payé, équipe finale réelle, visite scheduled exacte | Entrée FB-20 normale, même si référent historique R3 différent du membre opérateur |
| Plan ouvert sans équipe finale réelle | Lecture/finance préservées ; mutations FB-20/21 bloquées. Pas d’équipe déduite du référent, proposition ou rôle |
| Held déjà enregistré avant D1 sans package | Historique lisible ; inventaire puis récupération explicitement autorisée séparément, pas de package créé au GET |
| Facture/proof legacy sans plan | Circuit financier existant conservé, aucune fausse conformité résultat |
| Ancien verdict/site_inspections | Lecture seule historique ; pas de rapport/FNC/CR/completion dérivé |
| M6 fermé/M7 existant | Mutations refusées, aucune réouverture ni retour de phase |
| Numéro d’agrément ou membres proposés M3 | Ne donnent pas l’autorisation ; seule l’équipe finale du request est source |

Ne pas modifier rétroactivement les affectations de plan facturé ni migrer les données démo. Les nouvelles fixtures/tests doivent comporter une équipe finale cohérente ; cela ne justifie pas un backfill métier réel. Aucune nouvelle procédure de réaffectation, récupération ou amendement publiée dans ce bloc.

## 24. D1–D4 révisés, interfaces et fichiers futurs

Ces tâches ne sont pas exécutées. Les noms de fichiers nouveaux proposés sont indicatifs de responsabilité, les chemins existants sont réels. Aucune tranche de validation interne.

### D1 — Exécution, équipe et garde legacy

Créer `modules/dossier-teams/dossier-team-membership.ts` (query batch/guard transactionnel, sans dépendance M3 open), `modules/site-inspection/execution/{execution.policy,execution.service}.ts` et tests. Modifier service/route/controller/types M6, shared queue/capacités et schéma futur package/FNC ; neutraliser verdict managed dès D1. Ne pas réutiliser `lockOpenPreliminary` pour autoriser M6.

Correction d’incompatibilité limitée FB-16 : `audit-plan.service` et sélecteur Admin du référent passent de R3 aux membres finaux pour les nouveaux dépôts, sans changer confirmation/invoice freeze. Conserver matching primaire plan-visite ; droits opérationnels exclusivement membership. Adapter scopes de bundle/queue pour que les membres finaux atteignent la page sans dépendance R3. Ne pas faire de compte-rendu held une anomalie planning C2.

Interfaces : `isAssignedDossierTeamMember(executor,requestId,userId)` ; `loadInspectionExecutionDecision(executor,phaseId,actor)` → allowed/blockers/IDs ; `recordInspectionPerformed(...)` → visite/package/capacités.

- [ ] RED : membre non référent autorisé, DN non membre/R3/CI/SU seuls refusés ; exact plan/payment/visit et compte actif ; aucun fallback de rôle.
- [ ] RED : held+package+audit atomiques, reprise unique, audit failure rollback ; verdict direct managed ne ferme pas.
- [ ] Implémenter les futurs changements minimaux et rendre tests verts ; migration uniquement à la future exécution autorisée, replay jetable, aucun backfill. Revue avant D2.

### D2 — Preuves résultat et FNC

Créer `site-inspection/result-package/{result-package.policy,result-package.evidence,result-package.service,result-package.view,result-package.types,fnc.service}.ts` et tests. Étendre schema/owners, upload/file contexts, protections relink/trash/restore et API M6.

Interfaces : `loadInspectionResultFacts` ; **une seule** `isInspectionResultPackageComplete(facts)` → complete/fncCount/blockers ; `recordCompletionIfSatisfied(tx,packageId)` → reçu éventuel. Avant D3, absence de CR final maintient incomplete ; aucun placeholder le simulant.

- [ ] RED : supervision après held seulement, zéro FNC ne bloque pas à lui seul ; une/multiples FNC documentées/incomplètes, IDs stables et retries ; expectedRevision.
- [ ] RED : absence de fuite interne et chemins génériques interdits ; pièces fausses/cassées/ref owner incohérent refusées.
- [ ] Implémenter primitives, versions et contrats ; GREEN, régression Finance/FB16–19. Aucun validate/publish endpoint.

### D3 — CR partagé, complétude, accès et gel

Extraire un helper CR transactionnel ciblé sous `modules/meetings/` à partir des checks existants (adaptateurs Formal/Preliminary inchangés en comportement). Ajouter `result-package/closure-cr.service.ts` et projections/route M6 ; étendre file policy et applicant-view pour le CR de signature et le résultat complet.

- [ ] RED : prepared courant transmis, owner peut le signer sans voir le package ; version obsolète et foreign refusés ; équipe enregistre vrai retour, finalisation/preuves atomiques.
- [ ] RED : unsigned jamais complet ; zéro FNC + rapport + final signed → complete/reçu/gel/propriétaire ; une FNC sans preuve bloque ; completion après dernière pièce quelle qu’elle soit.
- [ ] RED : courses prepared/retour, dernière pièce/FNC, retry après freeze, fichiers génériques, panne physique après gel ; M6 open/M7 refusé.
- [ ] Implémenter, GREEN ; toutes suites orientation/preliminary/formal restent vertes. Aucune validation Chef de service simulée.

### D4 — UI équipe/Portal et recette

Admin : M6 API/types, SiteInspectionPhasePage, SiteVisitCard/VerdictCard, InspectionPane/MyInspections et discovery serveur/shared ; cartes compactes de résultat et circuit CR. Portal : SiteInspectionSection, action « CR de clôture à signer », résultat complet rapport/FNC/CR final ; aucun draft partiel.

Libellés : « Enregistrer l’inspection réalisée », « Téléverser le rapport de supervision validé », « Ajouter une FNC », « Téléverser le CR validé et le transmettre », « Enregistrer le retour signé ». Avertir que la dernière pièce complète, rend disponible et fige le dossier avec sa liste FNC actuelle ; ce message n’est pas une approbation interne. État final « Dossier de résultat complet — phase en cours » ; « 0 FNC — Aucune non-conformité relevée » seulement quand complet.

- [ ] RED/GREEN : membership serveur, zéro/multi FNC, signature séparée, stale409 sans retry automatique, cache succès même si refetch échoue, freeze et lecture owner complète.
- [ ] Régression complète API/Admin/Portal, typecheck/build/lint/diff, replay DB jetable/drift, revue puis recette §26. Pas de push ni de migration démo implicite.

## 25. Plan automatisé révisé

| Niveau | Assertions futures |
|---|---|
| Unit policy | Membership finale vs proposition/rôle ; exact readiness ; CR stages ; zéro FNC ; every existing FNC ; complétude/reçu/gel distingués d’intégrité |
| DB/HTTP équipe | Membre final actif non référent autorisé ; DN non membre/R3/CI/SU seuls refusés ; autre dossier, équipe absente/vide/compte inactif ; retrait membership futur sous verrous |
| DB exécution | Exact plan PDF/owner/visite/payment, scheduled→held/audit/package transactionnels, rollbacks/reprise, pas de fausse date terrain ; verdict managed direct409 |
| DB documents/FNC | Replacements pré-gel, références/IDs, plusieurs FNC, FNC incomplète bloque, zéro complète ; retry même clé unique, autre contenu409 |
| CR | Prepared/remplacement/transmission, accès propriétaire uniquement préparé ; retour authentifié staff réel, version préparée épinglée, signé puis final, unsigned incomplet ; autres workflows CR inchangés |
| Completion | Dernière supervision OU document FNC OU retour CR peut compléter ; completed_at/audit une fois ; liste vide gelée ; aucune mutation possible ensuite |
| Concurrence | Barrières DB explicites, pas sleeps comme preuve : double held, double FNC, prepared/retour, dernière pièce/ajout FNC, double completion, dossier fermé vs mutation ; aucun deadlock/partiel |
| Files/grants | Incomplete refuse report/FNC/final owner mais autorise préparé de signature ; complete owner reçoit chaque pièce ; étrangers refusés ; Finance/non-team non autorisés ; relink/trash/restore SU sans bypass ; missing file retire disponibilité sans dégel |
| Phase/historique | Complétude n’écrit pas phases.closed_at/status ni M7 ; ouverture M7 directe refusée ; ancien scalar ignoré ; closed/historical inchangés ; aucun package synthétique au GET |
| Admin/Portal | Boutons via capacités, pas rôles R3 ; zéro/multiples FNC sans accepter/rejeter/PAC ; transmission CR et retour par équipe ; package complet seulement ; stale dialogue sûr ; succès conservé après GET échoué |

Tests de source/contrat peuvent aussi garantir l’absence d’une nouvelle route validate/publish ou capability d’approbation. Les tests de paiement avec leurs validated_at/by existants ne doivent pas être affaiblis en supprimant seulement une chaîne de caractères globale.

## 26. Recette navigateur future

Base jetable, PDF TEST ONLY, équipe finale réelle de fixture avec deux membres (dont un non référent), DN non membre, R3/CI et SU non membres, Finance, propriétaire et étranger. Aucun dossier démo. Capturer IDs/versions/revisions, timestamps serveur, audits et accès directs/grants ; nettoyer seulement DB/process/assets propres. Les scénarios ci-dessous ne sont pas exécutés par cette révision.

**A — zéro FNC.** Plan confirmé → Finance valide paiement → membre non référent enregistre held → rapport déjà validé déposé → CR préparé transmis, propriétaire peut lire seulement ce CR pour signature → l’équipe enregistre retour réel signé, final → complete/gel avec zéro FNC → propriétaire voit rapport + 0 FNC + CR final. M6 open, M7 absent/refusé. Aucun package validate/publish cliqué.

**B — deux FNC.** Après réalisation, supervision et FNC1/FNC2 avec preuves distinctes, CR final → complete ; propriétaire voit les deux constats et leurs documents sans action de résolution. Retry création FNC2 ne crée pas une troisième ligne. Une mutation après completion échoue sans altérer aucune FNC.

**C — incomplet.** Rapport seul n’est pas un résultat visible au propriétaire ; prepared transmis est accessible uniquement pour signature. Créer FNC sans document : blocker ciblé. Retour signed/final seul ne complète pas tant que FNC manque ; compléter son document comme dernière pièce → visibilité complète/gel. Autre variante : signed/final + FNC prêts mais rapport absent, dernier rapport provoque le même résultat.

**D — sécurité/gel.** DN non membre, R3/CI/SU seuls ne mutent pas ; foreign ne lit ni ne répond. Ancien préparé natif ou retour pour ancienne version refusé. Laisser un dialogue de remplacement ouvert, compléter depuis un autre membre : clic409, rafraîchissement, pas de retarget ni édition gelée. Relink/trash/restore direct refusé. Verdict scalaire managed direct refusé, aucune clôture. Legacy closed/M7 et paiement sans plan restent inchangés.

## 27. Questions métier restantes uniquement

Les acteurs opérationnels, la validation externe Chef de service/DN, l’absence de validation AIDN, le zéro-FNC, le circuit signé et la visibilité complète sont **résolus**. Ils ne sont plus des prérequis d’activation inconnus.

1. **Chaque FNC exige-t-elle un PDF, ou une description structurée suffisamment complète peut-elle constituer la preuve ?** Recommandation conservatoire de base : PDF requis avant complétude pour chaque FNC existante. Ne pas appeler cette recommandation une décision atelier confirmée. L’identité structurée reste dans les deux cas.
2. **Existe-t-il une référence/numérotation ANAC FNC officielle ?** Aucune règle établie trouvée dans les modèles/commandes inspectés ; ID interne + référence facultative, sans séquence métier inventée.
3. **Un résultat complet peut-il être corrigé et par quel amendement formel ?** Aucun mécanisme conçu ici ; après gel, refus par défaut. Ne pas déduire un override SU ou un remplacement silencieux.
4. **Faut-il une date terrain de réalisation distincte de l’heure serveur d’enregistrement ?** Aucun champ réel supplémentaire sans cette décision ; l’audit décrit l’enregistrement.

Une procédure de retrait d’une FNC saisie par erreur avant completion, si nécessaire, devra être précisée comme correction éditoriale ; elle ne doit pas réintroduire accepter/rejeter/clôturer FB-23. Aucun nouvel acteur, rôle d’approbation ou question de publication ne doit être ajouté par supposition.

### Vérification documentaire et arrêt

Les 27 rubriques demandées sont couvertes. Le modèle d’équipe finale et les différences entre circuits CR ont été inspectés ; aucun rôle d’écriture n’est déduit de CI/R3/SU. Les propositions V2D retirées sont marquées historiques. Seulement ce rapport et la bannière de remplacement du document V2D sont modifiés/créés. Aucun test applicatif, build ou replay n’est revendiqué pour cette révision documentaire ; aucune migration, source applicative, base ou commit modifié. Arrêt après planification.

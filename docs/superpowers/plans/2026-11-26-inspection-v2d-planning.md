# INSPECTION-V2D — Design et plan FB-20 / FB-21

> **REMPLACÉ PAR [INSPECTION-V2D-R1](2026-11-26-inspection-v2d-r1-planning.md).** Ce document est conservé comme historique technique. Ses recommandations de validation interne, d’acteurs O/E/V non attribués, de minimum une FNC et de CR PDF simple sont retirées. Seule la révision R1 porte le design courant et les décisions métier confirmées. Ne pas exécuter les tranches ci-dessous.

**PLANNING / DESIGN ONLY — proposition à examiner, pas une autorisation d’exécuter.** Aucun code applicatif, aucune migration, aucune écriture en base, aucun commit. Arrêt après ce document.

**Goal:** prolonger le plan confirmé et le paiement validé par une inspection réellement réalisée, puis un dossier de résultat validé comprenant un rapport de supervision, au moins une FNC et un CR de réunion de clôture, sans fermer M6.

**Architecture:** conserver `meetings.site_visit.status = held` comme événement de réalisation. Ajouter, lors d’une future implémentation, deux tables seulement : `inspection_result_packages` pour le contexte et la validation, `inspection_fncs` pour les identités individuelles. Réutiliser `upload_assets`, `document_versions`, les grants protégés et les transactions existantes.

**Tech stack:** TypeScript/Express, Drizzle/PostgreSQL, React Admin/Portal, Node DB/HTTP tests et Vitest. Aucune dépendance nouvelle ni moteur de workflow.

**Spec / autorité:** demande INSPECTION-V2D, pièce jointe `f135704d-3e44-475e-b2cd-d110277cca5a/Pasted text.txt`; audit atelier V2A; baseline C3 vérifiée. Les choix signalés **RECOMMANDATION** sont des propositions techniques ; **NEEDS BUSINESS CONFIRMATION** signifie que la source ne tranche pas. Aucun rôle métier inconnu n’est réputé approuvé.

## Contraintes globales

- FB-16–19 restent GREEN et ne sont pas rouverts ; conserver confirmation propriétaire, visite liée exacte et séquence financière.
- Aucun PAC, cycle accepter/rejeter/clôturer une FNC, courrier signé M6, pilotage CI ou refonte M7.
- Pas d’approbation CI, de confirmation supplémentaire de réunion, ni d’accusé Finance supplémentaire.
- Aucun résultat synthétique, backfill, suppression historique ou réouverture automatique.
- Les preuves validées sont gelées. La validation du résultat ne clôture jamais M6.
- Les permissions métier indéterminées restent désactivées jusqu’à décision explicite ; le libellé technique `r3_agent` ne prouve pas l’attribution métier.
- Ce document n’applique aucune des modifications de schéma décrites.

## Points de revue prioritaires

1. Une ancienne visite ou un ancien plan ne doit jamais devenir la cible implicite d’une action courante.
2. Le verdict historique ne doit pas permettre de fermer un M6 géré par le nouveau flux.
3. Validation et remplacement simultanés doivent produire un gagnant cohérent, sans validation d’une autre version que celle examinée.
4. Une pièce interne ne doit pas devenir publique par le chemin générique fichiers, grant, corbeille ou reliaison SU.
5. Une identité FNC ne doit pas être dupliquée sur reprise réseau, ni changer après validation.

## 1. Baseline et périmètre

Baseline inspectée : **`49c1422622e27b4a93b2e002f6b09f283edc3ac1`**, branche `codex/inspection-v2c3`. C1 `60a17a088c522d4cd1911e868bf3660473d58415`, C2 `91c30af754756ca77d63c551d4ed8d2f86e06ea3`.

La recette C3 consignée indique API1179 + Admin596 + Portal227 =2002 tests, 20 contrôles navigateur et FB-16–19 GREEN. Ces résultats sont ceux de C3, **pas des tests exécutés pour V2D**. FB-20 reste PARTIAL et FB-21 NOT IMPLEMENTED au niveau applicatif ; ce plan ne les rend pas GREEN. FB-11 M6 reste MISMATCH ; FB-22–25 restent hors périmètre/pending/mismatch.

## 2. Sources et cache inspectés

Références relatives au dépôt, noms des fonctions faisant foi si les lignes évoluent :

| Source | Constat utile |
|---|---|
| `docs/technical/inspection-v2a-audit.md`, `exploration-cache/06-workflows/INSPECTION_V2A_AUDIT.md` | Matrice FB-20/21, absence FNC/PAC/paquet, attribution opérationnelle ambiguë, CI pilotage seulement |
| Demande initiale V2A, pièce jointe `46084993-90ef-4397-9c0f-f3f4ed2f093b` | Lignes atelier et audit des acteurs ; n’identifie pas le validateur de résultat |
| `docs/superpowers/plans/2026-11-25-inspection-v2b-planning.md` | Design approuvé FB-16–19, nom neutre assigned inspector, gel après facture |
| `docs/technical/inspection-v2c1.md`, `inspection-v2c2.md`, `inspection-v2c3.md`, QA C3 | Fondation, confirmation immuable, finance, périmètre restant et preuves de recette |
| `exploration-cache/{tasks,active-session}/current-task.md`, `manifest.json`, `06-workflows/INSPECTION_V2C3_UI_ACCEPTANCE.md` | État courant C3 et exclusions |
| `apps/api/src/modules/site-inspection/site-inspection.{service,route,controller,types}.ts` | `markAssignedSiteVisitHeld`, attribution, bundle/queue et `submitInspectionVerdict` avec fermeture automatique |
| `apps/api/src/modules/site-inspection/audit-plan/audit-plan.{facts,response,invoice,evidence,service}.ts` | Plan non supersédé explicite, visite exacte créée à confirmation, verrou paiement, contrôle des PDF, refus replanification indépendante |
| `apps/api/src/shared/db/schema.ts` | meetings, inspection_audit_plans, site_inspections, document_versions, upload_assets, rôles/contraintes |
| `apps/api/src/modules/meetings/{meetings.service,meeting-confirmation}.ts` | Statuts génériques, blocage des statuts directs site_visit, CR M3/M4/orientation seulement |
| `apps/api/src/modules/site-inspection/site-visit-held.db.test.ts` | Tests de paiement, attribution, compare-and-set/concurrence actuels |
| `packages/shared/src/operational-queue.ts` | `canRecordSiteVisitHeld` ne teste actuellement que scheduled + paiement validated ; propriétaire inspection = r3_agent/SU |
| `apps/api/src/modules/uploads/{upload-attachment,storage-context,uploads.service,uploads.admin.controller}.ts` | Préparer/claim/link, propriété d’upload, protections mutation ; extensions ciblées nécessaires |
| `apps/api/src/modules/files/{file-access.policy,file-context,file-grant}.ts` | M6 générique inclut Finance/R3 ; nouveaux owners doivent avoir une politique explicite restrictive |
| `apps/api/src/modules/site-inspection/applicant-view.ts` | Projection whitelist de visite, avis interne masqué, plan courant seulement |
| `apps/api/src/modules/phase-closure/phase-closure.policy.ts`, `certificates/certificates.service.ts` | M6 courrier différé ; ouverture M7 exige M6 fermé |
| Admin `SiteInspectionPhasePage.tsx`, `components/{SiteVisitCard,VerdictCard}.tsx`, `helpers.ts`, `pages/inspections/` ; Portal `SiteInspectionSection.tsx` | Action tenue et avis existants ; formulation actuelle de fermeture automatique à retirer du nouveau flux |

Les caches V2A décrivent un état antérieur à C1–C3 : seules leurs conclusions FB-20–25 encore vérifiées sont reprises. Le sous-module `exploration-cache/reference/sicot-monorepo` n’est pas une autorité d’implémentation et reste intact. Aucune nouvelle preuve atelier ne précise les acteurs manquants.

## 3. Modèle d’exécution FB-20 actuel

Le plan confirmé possède `siteVisitId`, créé atomiquement avec la réponse réelle du postulant. Le meeting conserve `confirmation_status = not_required` : l’acceptation métier est portée par le plan, pas par une seconde négociation.

`PATCH /api/site-inspection/site-visits/:meetingId/held` exige techniquement `r3_agent` ou `SU`. Le service impose la visite affectée à l’utilisateur, `scheduled`, paiement `validated` et dossier ouvert. SU doit actuellement être lui-même affecté. Mise à jour compare-and-set puis audit `SITE_VISIT_HELD` **hors transaction commune**. Il ne revalide pas le plan courant, M6 ouvert, absence de M7 ni activité de l’inspecteur dans une transaction unique. Aucun held_at/held_by ni état in_progress. Les tests actuels confirment ce périmètre, pas le futur contrat renforcé.

Le verdict est une autre transaction : paiement validé + dernière visite non rescheduled tenue/affectée → insertion scalaire + fermeture M6 et audits. C’est la principale incompatibilité à neutraliser pour le nouveau flux.

## 4. Preuve recommandée de réalisation

| Option | Évaluation |
|---|---|
| A — `site_visit held` + audit réel | **RECOMMANDÉE** : l’événement existe et porte le bon sens. Renforcer ses préconditions et atomicité, sans nouvelle entité d’exécution |
| B — métadonnées performed_at/performed_by supplémentaires | Pas de date réelle distincte ni signature d’exécution exigée. Doublonner l’heure d’enregistrement de l’audit n’ajoute pas de preuve métier ; à envisager seulement si une date réelle est demandée |
| C — nouvelle entité d’exécution | Surdimensionnée pour scheduled → held ; créerait deux vérités de réalisation |

Preuve FB-20 future : **visite exacte liée au plan courant en held + événement `SITE_VISIT_HELD` avec utilisateur authentifié et heure serveur**, commis dans la même transaction. Ce timestamp est l’heure d’enregistrement, pas une date terrain inventée. Retourner cet événement dans le read model. Ne pas créer rétroactivement un événement pour une ancienne visite.

Cycle utile : `scheduled → held`. Les statuts existants `rescheduled`, `no_show`, `file_cancelled` restent lisibles et bloquants, sans nouveaux boutons de report/annulation/absence dans ce bloc. `rescheduled` signifie ancien créneau retiré, pas un résultat d’audit. Pas de started/paused/in_progress. Le report après facture reste hors périmètre ; aucune duplication/replanification implicite.

## 5. Prédicat exact de readiness

Définir une décision serveur `inspectionExecutionDecision(executor, phaseId, actor)` partagée par commande, capacités et discovery. La politique comporte des faits métier et une autorisation séparée.

```text
businessReady =
  phase existe et phase_code = M6 et status = open
  AND dossier existe et ouvert selon isDossierClosed
  AND aucune phase M7 pour ce dossier
  AND exactement un plan non supersédé
  AND plan.applicant_status = confirmed
  AND responded_by_applicant_id = propriétaire courant et responded_at présent
  AND preuve PDF épinglée du plan valide (owner/version/asset/contenu physique)
  AND paiement M6 unique, status = validated, validated_at/by cohérents
  AND visite.id = plan.site_visit_id, type = site_visit, phase = M6 cible
  AND visite.dn_agent_id = plan.assigned_inspector_id
  AND date et lieu de visite correspondent aux métadonnées du plan
  AND visite.status = scheduled
  AND isMeetingOperationallyConfirmed(visite) selon helper existant
  AND inspecteur affecté existe et actif
  AND aucune visite opérationnelle concurrente ambiguë dans ce M6
  AND aucun résultat déjà validé / aucune incohérence de lien package

canMarkInspectionPerformed = businessReady
  AND actor.userId = plan.assigned_inspector_id
  AND permission métier inspection_operator résolue et accordée
```

La vérification de confirmation du meeting ne crée aucune confirmation supplémentaire : site_visit reste not_required. La preuve financière utilise la validation persistée, sans nouvel accusé Finance ni revalidation indépendante du contenu de facture/proof déjà accepté. Pas de condition dateArrivée proposée : l’existant n’en a pas et la source n’en exige pas. Le bouton signifie « enregistrer une réalisation effective », avec confirmation explicite. Si le métier exige date terrain ou interdiction d’anticipation, c’est une décision supplémentaire (§29).

Ne pas appeler `assertInspectionFirstInvoice` pour cela : cette fonction exige awaiting_invoice et refuse normalement un paiement validated. Extraire/réutiliser les faits plan/visite/preuve avec les mêmes primitives, sans modifier les règles FB-18.

## 6. Acteur métier et mapping technique

Le seul mapping prouvé aujourd’hui est **utilisateur affecté + r3_agent/SU**. `r3_agent` est affiché Agent CI ; cela ne démontre pas qu’il soit le futur opérateur. **Operational inspector mapping = NEEDS BUSINESS CONFIRMATION.**

Le domaine utilise `assignedInspectorId`, `inspection_operator` et `inspection_result_editor` comme noms de responsabilités, pas comme nouveaux rôles SQL. Un adaptateur de politique central associera les rôles techniques approuvés à ces responsabilités. Aucun nouveau rôle, colonne r3 ou FK vers un rôle. L’affectation reste une FK utilisateur existante. Aucun droit d’écriture accordé au CI par inférence. Sans décision métier, les nouvelles mutations restent refusées ; préserver les données et lire la planification reste possible.

## 7. Rapport de supervision

Un PDF courant par package, owner `inspection_supervision_report`, ownerId = package.id ; pointeur épinglé vers `document_versions.id` dans le package. Pas de table `inspection_supervision_reports` : pas d’identité/cycle séparé requis.

Téléversement après réalisation seulement, par le rédacteur autorisé **NEEDS BUSINESS CONFIRMATION**. Remplacement autorisé avant validation, avec expectedRevision et expectedDocumentVersionId ; historique conservé par le système existant. Après validation : ni remplacement, ni retrait, ni reliaison silencieuse. Validation recommandée au niveau du package, sans inventer une seconde approbation de ce seul rapport.

## 8. FNC : identité structurée minimale

Option document seul rejetée : elle ne fournit pas une identité stable pour FB-23. **RECOMMANDATION : ligne structurée + document PDF**, attachable lors de la création ou ensuite ; document requis pour la complétude finale. Exiger ce PDF est un choix documentaire proposé, pas une règle de signature établie par l’atelier ; confirmer si une FNC saisie intégralement dans AIDN doit suffire (§29).

Champs : ID interne stable, package FK, référence métier facultative, intitulé/description texte obligatoire, créateur/date, pointeur document courant facultatif tant que brouillon et clé de reprise de création. Pas de gravité, échéance, responsable PAC, acceptation, rejet, clôture ou statut de décision.

Pas de numérotation ANAC inventée : affichage `FNC #<id interne>`, référence facultative libre. Ne pas imposer une unicité de référence sans règle métier. Création et correction des seuls champs descriptifs autorisées avant gel ; ID, créateur et date restent stables. Pas de suppression/retrait d’une FNC dans ce premier bloc : une suppression logique éditoriale éventuelle exige une décision distincte, sans la confondre avec « rejeter/clôturer » FB-23. Le package doit rester corrigeable en description/document sans changer d’identité.

## 9. CR de réunion de clôture

| Option | Décision |
|---|---|
| A — nouveau meeting de clôture | Exigerait type, confirmation, créneau, rôles et potentiellement signature sans preuve de besoin |
| B — document CR lié au package/inspection | **RECOMMANDÉE**, owner `inspection_closure_meeting_cr`, ownerId = package.id |
| C — réutiliser preliminary/formal/orientation/site_visit comme réunion de clôture | Sémantique fausse ; site_visit est l’audit, pas son CR de clôture |

Un PDF courant, versionné/remplaçable avant validation seulement. Son existence ne déclare pas une seconde réunion planifiée dans l’agenda. Aucun prepared → applicant signed return → final imposé : la source n’exige que le CR dans le dossier validé. Signature, auteur du dépôt et éventuel circuit de retour = **NEEDS BUSINESS CONFIRMATION**. Ne pas élargir les contraintes CR des meetings pour ce design ; les comportements orientation/preliminary/formal restent inchangés.

## 10. Modèle de package et moment de création

Deux tables nouvelles suffisent : package (contexte + deux documents + validation) et FNC (1..n). Pas de tables report/closure séparées ni de table composants génériques.

Créer le package vide **dans la transaction de réalisation** pour le nouveau flux. Il épingle phase, plan et visite exacts. Ainsi il n’existe pas de package éditable avant held. Le dossier incomplet est un brouillon interne de résultat, sans revenir sur la transmission immédiate du plan d’audit C1–C3. Aucun pré-upload de résultat attaché avant held ; les uploads temporaires génériques ne constituent pas un composant et suivent leur expiration habituelle.

## 11. Complétude dérivée

```text
isInspectionResultPackageComplete =
  contexte nouveau flux cohérent, M6/dossier ouverts et aucun M7
  AND plan confirmé et visite exacte held, paiement toujours validé
  AND événement de réalisation réel pour cette visite
  AND package lié à ce plan/visite/phase
  AND PDF supervision épinglé courant, non trashé, asset lié et physique valide
  AND nombre de FNC >= 1
  AND chaque FNC a un intitulé valide et son PDF épinglé valide
  AND PDF CR clôture épinglé courant, non trashé, asset lié et physique valide
```

Retourner des blockers structurés (`SUPERVISION_REPORT_REQUIRED`, `FNC_REQUIRED`, `FNC_DOCUMENT_REQUIRED` avec fncId, `CLOSURE_MEETING_CR_REQUIRED`, `RESULT_EVIDENCE_INVALID`, conflits de contexte). Pas de booléen de complétude stocké. Les dates de création/lecture d’une pièce ne valent jamais validation.

Le minimum une FNC suit la demande explicite. Un audit sans non-conformité ne satisfait donc pas cette proposition. Ne jamais créer une FNC fictive « néant » : le cas zéro est une question métier isolée, pas une exception silencieuse.

## 12. Validation : action explicite recommandée

**Option A RECOMMANDÉE : action « Valider le dossier de résultat d’audit ».** Complétude = toutes les preuves présentes ; validation = décision d’un acteur habilité sur l’ensemble examiné. Le mot « validé » ne peut pas être déduit du dernier téléversement. Option B automatique réduit un clic mais assimile présence et approbation sans preuve métier ; non retenue.

`validated_at` et `validated_by_user_id` sont écrits ensemble, avec révision examinée, pièces épinglées et audit `INSPECTION_RESULT_PACKAGE_VALIDATED`. Le validateur, la nécessité de séparation auteur/validateur et la confirmation qu’il s’agit d’une action interne AIDN sont **NEEDS BUSINESS CONFIRMATION**. Cette recommandation n’affirme pas une validation CI ni une obligation de double contrôle. Aucun validate endpoint activé tant que le mapping n’est pas approuvé.

Validation inchangée en reprise exacte : retourner la validation d’origine sans nouvel audit. Demande avec autre révision/pièces : conflit. Aucune invalidation/revalidation, retour en brouillon ou réouverture de package prévue dans ce bloc.

## 13. Gel des preuves

Après validation : plan/visite liés, documents supervision/CR, liste FNC, référence, description et documents FNC immuables pour FB-21. Leur traitement ultérieur sera une autre responsabilité ; FB-23 ne devra pas réécrire le constat validé.

La protection doit porter sur les services métier **et** les opérations génériques de version/trash/restore/relink, y compris SU. Les exports/grants relisent l’autorisation courante ; les anciennes versions ne doivent pas devenir actuelles par une route de stockage. Une pièce validée disparue physiquement est une anomalie d’intégrité : conserver l’événement historique de validation, afficher l’anomalie et bloquer le futur handoff ; ne pas dévalider ni remplacer automatiquement.

## 14. Avis scalaire historique et fermeture

Conserver `site_inspections` et tous ses verdicts historiques en lecture. Ne pas les convertir en rapport, FNC, CR ou validation. Ne pas ajouter de nouvelles lignes pour le nouveau flux.

Classifier `managedInspection = existence de toute ligne inspection_audit_plans pour M6 OU d’un package`. Ne pas se baser sur « document valide aujourd’hui », ni « current plan existe », afin qu’un plan cassé/supersédé ne déclenche pas un fallback legacy.

**Protection requise dès la première tranche FB-20**, même avant la création du package : pour managedInspection, `submitInspectionVerdict` et son endpoint refusent `INSPECTION_LEGACY_VERDICT_NOT_ALLOWED`. Retirer l’action correspondante de la page, de `/mes-inspections`, de la queue, du cockpit et des prochaines actions de ce flux. Tester l’appel HTTP direct. C’est la neutralisation minimale d’une incompatibilité avérée, pas l’implémentation du nouveau courrier de clôture.

Les dossiers legacy sans plan/package gardent leur chemin historique explicitement séparé tant qu’une autre tranche ne le retire pas. La recette FB-11 reste donc MISMATCH globalement. Aucune suppression ni réinterprétation des dossiers déjà fermés.

## 15. Frontière FB-22 / FB-23

Un package validé fournit des IDs FNC stables, descriptions et document-version IDs gelés. Le futur PAC ou les décisions individuelles référenceront `inspection_fncs.id`, sans changer son identité. Aucun champ nullable « future status », table de décisions, lien PAC ou placeholder de correction maintenant. Les futurs modules pourront ajouter leurs propres FK/historiques. Le statut de décision n’est pas dérivé d’une référence ou d’un document.

## 16. Frontière FB-24 / M7

Valider le package laisse **`phases.status = open`, `closed_at = NULL`** et ne crée aucune phase M7. Aucun appel à la fermeture générique ni à l’ouverture de certificat. L’étape affichée est « Résultat d’audit validé — phase en cours », pas « Inspection clôturée ».

Orientation future seulement : résultat validé + traitement PAC/FNC ultérieur → courrier de clôture signé retourné. Ne pas définir ici ses règles de résolution ou son schéma. L’ouverture M7 actuelle reste bloquée par M6 ouvert ; tester ce refus après validation du package.

## 17. Schéma proposé — aucune migration générée

### `inspection_result_packages`

| Colonne | Type / contrainte proposée |
|---|---|
| id | serial PK, conforme aux IDs existants |
| phase_id | integer NOT NULL FK phases.id, UNIQUE |
| audit_plan_id | integer NOT NULL FK inspection_audit_plans.id, UNIQUE |
| site_visit_id | integer NOT NULL FK meetings.id, UNIQUE |
| supervision_document_version_id | integer NULL FK document_versions.id, UNIQUE quand renseigné |
| closure_cr_document_version_id | integer NULL FK document_versions.id, UNIQUE quand renseigné |
| revision | integer NOT NULL DEFAULT 0, CHECK >=0 |
| created_by_user_id | integer NOT NULL FK users.id, acteur réel de réalisation |
| created_at | timestamp NOT NULL, heure serveur de création (pas une date terrain) |
| validated_by_user_id | integer NULL FK users.id |
| validated_at | timestamp NULL |

Checks : paire validation entièrement nulle ou entièrement renseignée ; une validation exige les deux pointeurs de documents non nuls et différents. Absence de colonnes status/is_complete/published/CI/closure. Les index uniques phase/plan/visite servent la lecture et l’unicité ; ajouter seulement un index partiel validated_at IS NOT NULL si une vraie requête le justifie, pas par anticipation.

Recommandation de cohérence relationnelle : proposer à la migration future une clé unique composite `(id, phase_id, site_visit_id)` sur inspection_audit_plans et une FK composite du package `(audit_plan_id, phase_id, site_visit_id)` vers cette clé. Les FK simples package peuvent être remplacées par cette FK pour le plan ; phase/meeting restent leurs parents explicites. Cette extension ne modifie pas les lignes historiques. Le type M6/site_visit, la confirmation, le lien document-owner, les acteurs et la présence de FNC sont des invariants intertables recontrôlés sous verrous, pas des CHECK SQL intertables invalides.

### `inspection_fncs`

| Colonne | Type / contrainte proposée |
|---|---|
| id | serial PK |
| result_package_id | integer NOT NULL FK inspection_result_packages.id, suppression RESTRICT |
| client_creation_id | uuid NOT NULL, fourni pour reprise de création |
| business_reference | text NULL ; si présent trim non vide, longueur <=100 |
| description | text NOT NULL, trim non vide, longueur <=4000 |
| document_version_id | integer NULL FK document_versions.id, UNIQUE quand renseigné |
| created_by_user_id | integer NOT NULL FK users.id |
| created_at | timestamp NOT NULL DEFAULT now() |

UNIQUE `(result_package_id, client_creation_id)` garantit la reprise sans double FNC et fournit l’index package. Référence facultative non unique. Pas de duplication phase_id/meeting_id/assigned_inspector_id : résolution par package. Pas de suppression en cascade des preuves. Métadonnées modifiées et documents remplacés génèrent un audit avec avant/après ; pas de table d’historique éditorial supplémentaire.

Les nombres 100/4000 sont des bornes techniques proposées, pas une règle de numérotation ANAC. Dates de domaine cohérentes avec l’existant (timestamp), transport ISO UTC explicite ; tests PostgreSQL ne doivent pas confondre heure locale et heure métier. Aucun changement de type temporel global.

## 18. Ownership documentaire et versioning

Trois nouveaux owners enum proposés, pas trois catégories utilisateur ni trois tables :

| Owner type | Owner id | Pointeur autoritatif |
|---|---|---|
| inspection_supervision_report | package.id | supervision_document_version_id |
| inspection_fnc | fnc.id | document_version_id |
| inspection_closure_meeting_cr | package.id | closure_cr_document_version_id |

PDF réels via `prepareUploadAttachment` puis claim/link sous verrous. Owner, adresse, MIME et auteur dérivés côté serveur. Réutiliser le contrôle physique et la discipline une version courante par owner ; ne pas considérer une URL textuelle comme preuve. À remplacement : expected ancien ID exact, ancienne version retirée du courant selon primitives existantes, nouvelle version liée et pointeur changé atomiquement, revision du package incrémentée. Pas de nouvel historique UI obligatoire.

Ajouter le contexte de rangement par dossier/M6 et la résolution package→phase→dossier dans storage-context/file-context. Étendre les protections de mutation actuelles du plan aux nouveaux owners. Politique explicite avant le fallback M6 : Finance et postulant n’obtiennent pas les fichiers par défaut ; le grant natif revérifie le même contrôle. Ne pas utiliser les owners meeting_report/report, qui ont d’autres règles.

## 19. API proposée

Conserver le préfixe `/api/site-inspection`, les routes existantes et les commandes à uploadAssetId.

| Commande future | Corps / résultat |
|---|---|
| PATCH `/site-visits/:meetingId/held` | Renforcer la route existante ; body `{ expectedPlanId, expectedDocumentVersionId }` obligatoire pour managedInspection ; retourne visite + performedRecordedAt/by autorisés + package + capabilities |
| GET `/phases/:phaseId/result-package` | Projection interne autorisée du package, composants/FNC courants, revision, validation, blockers/capabilities ; pas de création à la lecture |
| POST `/phases/:phaseId/supervision-report` | `{ uploadAssetId, expectedRevision, expectedDocumentVersionId: number|null }` |
| POST `/phases/:phaseId/fncs` | `{ clientCreationId, businessReference?:string, description, uploadAssetId?:number, expectedRevision }` |
| PATCH `/fncs/:fncId` | `{ businessReference, description, expectedRevision }` ; identité/parents non modifiables |
| POST `/fncs/:fncId/document` | `{ uploadAssetId, expectedRevision, expectedDocumentVersionId:number|null }` |
| POST `/phases/:phaseId/closure-meeting-cr` | mêmes champs que supervision |
| POST `/phases/:phaseId/result-package/validate` | `{ expectedRevision }`, garantit l’ensemble de pièces lu à cette révision |

Les routes ci-dessus sont relatives au préfixe. L’ancien PATCH held sans body ne devient pas une échappatoire pour managedInspection ; le contrat legacy explicitement séparé peut le conserver. Aucun paramètre permettant de choisir l’inspecteur réel, un performedAt, un validatedBy, un état financier ou un statut de clôture.

GET par requête M6 peut embarquer la même projection pour éviter un écran de plus ; la policy et les capacités sont communes. Réponses de mutation : projection sûre + revision pour actualiser immédiatement le cache avant refetch. Codes : 400 entrée invalide ; 401 non authentifié ; 403 acteur connu sans permission ; 404 cible hors audience/inexistante ; 409 contexte fermé/M7, stale, package gelé/incomplet ou intégrité invalide. Ne pas exposer de chemins stockage/SQL.

## 20. Matrice d’autorisation proposée

E = responsabilité d’éditeur de résultat, O = opérateur affecté, V = validateur. Ces responsabilités ne sont **pas encore des mappings de rôles approuvés**. Une capability n’est vraie que lorsque permission métier résolue ET préconditions réunies.

| Acteur métier / rôle technique actuel | Réaliser | Rapport | Créer FNC / pièce FNC | CR | Valider | Lire package |
|---|---|---|---|---|---|---|
| Inspecteur affecté, mapping futur inconnu | O + affectation exacte | E si attribué | E si attribué | E si attribué | V si attribué | Lecture de sa mission recommandée |
| dn_agent | Non par simple rôle DN | E ? | E ? | E ? | V ? | Lecture interne DN recommandée |
| dn_supervisor | Non par simple supervision | E ? | E ? | E ? | V ? | Lecture interne DN recommandée |
| r3_agent actuel (libellé CI) | Aujourd’hui oui si affecté ; futur O ? | Aucun nouveau droit implicite | Aucun implicite | Aucun implicite | Aucun implicite | Aujourd’hui mission affectée ; futur dépend distinction CI/O |
| CI métier | Non | Non | Non | Non | Non | Projection lecture future FB-25 ; pas d’extension de périmètre ici |
| SU | Aucun contournement de prérequis/affectation/gel | Support seulement selon E approuvé | Idem | Idem | Pas de V métier automatique | Lecture support existante ; aucune réécriture gelée |
| Postulant propriétaire | Non | Non | Non | Non | Non | Statut visite, pas de drafts ; documents selon décision §21 |
| Autre postulant | Non | Non | Non | Non | Non | Non |
| Finance s5_agent | Non | Non | Non | Non | Non | Paiement/étape générique seulement, pas pièces internes nouvelles |

Chaque « ? » = **NEEDS BUSINESS CONFIRMATION**, et refus par défaut. L’habilitation d’un rédacteur peut être indépendante de l’affectation terrain ; ne pas inventer cette règle. Vérifier les droits côté service aussi, pas seulement dans requireRole ou en masquant des boutons. La lecture détaillée de l’inspecteur et de la DN est une recommandation de projection, pas une extension Finance/CI générale.

## 21. Visibilité postulant

Statut scheduled/held de sa visite exacte reste visible, sans utilisateur interne. **Défaut sûr : drafts internes ; pas de nouvelle exposition de documents, même après validation tant que le métier n’a pas choisi.** Valider n’est pas publier implicitement.

Si le métier confirme une diffusion après validation, la règle pourra être dérivée `owningApplicant && validated && exactPinnedCurrentDocument && integrityValid`, sans colonne published ni nouvelle action de publication. Elle devra être identique en bundle et accès direct/grant, avec tests de révocation/conflit. Aucun document de brouillon ni historique interne dans Portal. La suite FB-22 peut avoir besoin de FNC visibles, mais ce besoin futur ne vaut pas autorisation actuelle.

## 22. CI lecture future

Les lignes ne sont pas « possédées par le CI » : elles référencent phase, plan, visite, auteur et validateur utilisateurs. La future projection read-only peut agréger ces mêmes données sans modifier le schéma. Définir un scope de lecture séparé de `canEditResult`; ne pas faire de r3_agent une permission d’écriture par défaut et ne pas élargir aujourd’hui la queue CI à tous les dossiers. FB-25 n’est pas résolu ici.

## 23. Étapes dérivées et capacités serveur

Conserver les planningStage C1–C3. Ajouter une projection **executionStage/resultStage**, sans nouveaux statuts persistés de phase :

| État dérivé | Preuve / présentation |
|---|---|
| awaiting_execution_prerequisites | Paiement non validé ou autres prérequis manquants ; blockers explicites |
| audit_ready | Préconditions métier réunies, visite scheduled ; date affichée, pas de doublon audit_scheduled |
| result_incomplete | Visite held/package cohérent, au moins une pièce/FNC manquante |
| result_complete | Même contexte, toutes preuves complètes, pas encore validé |
| result_validated | Marqueur de validation réel ; intégrité contrôlée séparément |
| historical / read_only / integrity_blocked | Contexte legacy/clos/M7 ou anomalie ; aucune action masquée en fallback |

`audit_performed` est le fait visite held affiché dans la section Inspection, pas un stage stocké intermédiaire avant result_incomplete.

Capacités : `canMarkInspectionPerformed`, `canUploadSupervisionReport`, `canCreateFnc`, `canEditFnc`, `canUploadFncDocument`, `canUploadClosureMeetingCr`, `canValidateResultPackage`. Les actions éditoriales exigent O/E/V approprié, contexte ouvert cohérent, visite held, package non validé et preuve de réalisation réelle ; validate exige en plus la complétude. La disponibilité est recontrôlée au POST, jamais inférée de l’affichage.

UX Admin : conserver la page M6 et ses vues de rôle. Section « Inspection » : « Plan confirmé », « Paiement validé », « Inspection programmée le … », bouton **« Enregistrer l’inspection réalisée »**, confirmation « Confirmez-vous que l’inspection a effectivement été réalisée ? ». Après commande : « Inspection réalisée — enregistrée le … ».

Section compacte « Résultat d’audit » après réalisation : « Rapport de supervision », liste « FNC » (référence facultative, description, PDF, date), « CR de réunion de clôture ». Actions « Téléverser le rapport », « Ajouter une FNC », « Joindre le document », « Remplacer le document ». Aucun Accepter/Rejeter/Clôturer/PAC. Pour V approuvé : **« Valider le dossier de résultat d’audit »**, uniquement activable quand complet, avec liste des blockers et confirmation de gel. Après : « Résultat d’audit validé le … — phase en cours », lecture seule. Pas de bouton clôturer M6, pas de promesse de PAC déjà disponible.

## 24. Transactions et concurrence

Réutiliser l’ordre C2 : **paiement FOR UPDATE → dossier FOR SHARE → phase FOR UPDATE → plans (ordre ID) → visites (ordre ID) → package → FNC (ordre ID) → versions/actifs (ordre ID)**. Les branches stockage doivent rejoindre ce même chemin pour modifier un composant protégé ; pas de chemin asset-first qui attend ensuite la phase. Les uploads se préparent hors transaction, puis leurs droits/état sont revérifiés sous verrous.

- Réalisation : résoudre la cible sans mutation, verrouiller ce contexte, recontrôler readiness, CAS scheduled→held, insérer package une fois, écrire audit dans la même transaction. Une panne d’audit annule l’ensemble.
- Reprise held exacte : si visite/package/plan/événement d’origine cohérents et même opération authentifiée, retourner l’enregistrement initial sans nouvel événement. Autre cible, ancien plan, held legacy sans preuve correspondante ou phase fermée : conflit, aucune adoption implicite.
- Composants : verrou commun, contrôle expectedRevision et expected document, remplacement/création + revision++ + audit atomiques. Une version inconnue ne se remplace pas sur le seul ID de phase.
- Création FNC : après droits/contexte, rechercher `(package, clientCreationId)` avant d’exiger une nouvelle revision. Même acteur et contenu normalisé, même asset réellement attaché à cette FNC : retourner l’original sans ajout/audit, même si le retry porte l’ancienne revision. Même clé avec autre contenu/acteur : 409. La comparaison de document doit retrouver l’asset/version possédé, pas réexiger un asset « unlinked » déjà consommé.
- Validation : verrou commun, contrôler expectedRevision, vérifier pièces et FNC exactes, écrire validation/audit, **sans changer revision** (la révision désigne les composants validés). Reprise validée à cette même revision : retour d’origine après autorisation/contexte ; toute autre demande : conflit. Pas de deuxième audit.
- Validation contre remplacement/ajout FNC : le gagnant détient phase/package. Si l’édition gagne, revision change et l’ancienne validation échoue ; si la validation gagne, l’édition échoue gelée. Ne jamais valider les nouveaux composants sans nouvelle revue.
- Fermer dossier / progression M7 contre mutation : verrou partagé dossier et verrou phase + relecture, pas un contrôle hors transaction uniquement.
- Déplacement de fichiers après commit selon infrastructure existante avec cleanup/compensation ; un commit ne doit pas laisser une preuve annoncée à une adresse introuvable. Pas de nouveau système global de verrous ni d’outbox imposée ici.

Le gel de package est assuré par le service et les routes génériques protégées ; l’application n’obtient pas une immutabilité SQL absolue contre un administrateur DB. Les invariants intertables restent testés sur PostgreSQL. Pas de trigger global ajouté sans besoin démontré.

## 25. Compatibilité historique

| Cas | Traitement proposé |
|---|---|
| Nouveau plan confirmé + facture/paiement validé + scheduled lié | Entrée normale FB-20 avec guards renforcés |
| Nouveau plan lié à visite déjà held avant cette tranche | Lecture de l’état et audit réel existants ; adoption du package seulement par procédure explicite ultérieure après inventaire. Aucun package créé par GET/migration |
| Legacy open, facture/proof sans plan | Finance continue comme C2/C3 ; pas de faux plan ni readiness FB-20 nouvelle |
| Legacy held sans plan ou avec audit incomplet | Historique lisible ; pas de création de résultat automatique ni changement de timestamp |
| Legacy scalar opinion | Lecture historique, jamais une preuve de résultat complet/validé |
| M6 fermé automatiquement | Lecture seule, aucun package synthétique, aucune réouverture |
| M7 déjà présent, même si M6 incohérent | Mutations FB-20/21 refusées ; aucune régression de phase |

Les cas open legacy ne sont pas forcément fautifs, mais **nécessitent un inventaire puis une récupération explicitement décidée avant de rejoindre ce modèle**. Cette procédure n’est pas conçue dans V2D : pas de migration de conformité, pas de fallback laxiste, pas de reprise financière fictive. Le plan n’empêche pas leur circuit de paiement historique existant.

## 26. Tranches d’implémentation futures et fichiers

Noms de tranches proposés, sans exécution ni commit à ce stade. Chaque tranche conserve les suites précédentes et dépend des décisions métier pertinentes ; on peut coder les politiques en refus par défaut, pas valider la recette métier tant que les acteurs restent inconnus.

### D1 — réalisation atomique et frontière legacy

**Fichiers futurs :** créer `apps/api/src/modules/site-inspection/execution/{execution.policy,execution.service}.ts`, tests `.test.ts` et `.db.test.ts` ; modifier `site-inspection.{service,controller,route,types}.ts`, `audit-plan/audit-plan.service.ts` pour réutiliser les faits, schéma et migration dédiée future pour package/FNC/owners ; adapter `packages/shared/src/operational-queue.ts` sans élargir les rôles. Protéger le verdict managed dès cette tranche. Ne pas laisser le read model C2 émettre un blocker de visite incompatible simplement parce qu’une réalisation valide est held : préserver le gel plan et distinguer statut normal d’exécution d’une anomalie, sans rouvrir facturation/replanification.

**Contrat :** `inspectionExecutionDecision(tx, phaseId, actor)` → `{allowed, blockerCodes, planId, siteVisitId}` ; `recordInspectionPerformed(meetingId, expectedPlanId, expectedDocumentVersionId, actor)` → projection exacte visite/package/capacités.

- [ ] Écrire le test RED : paiement validated + plan exact confirmed + opérateur affecté → held/package/audit atomiques ; noter que l’ancienne implémentation échoue sur package/transaction et ignores certains guards.
- [ ] Ajouter refus plan pending/supersédé, visite étrangère, utilisateur inactif/non affecté, M6 fermé/M7, audit en échec et bypass verdict direct.
- [ ] Implémenter le contexte verrouillé et l’idempotence exacte, puis rendre ces tests verts ; aucune route composant active avant sa politique de fichiers.
- [ ] Vérifier rejouabilité PostgreSQL jetable et intégrité du schéma proposé, sans base démo ni backfill. Revue D1 avant D2.

### D2 — composants, FNC et fichiers internes

**Fichiers futurs :** créer `site-inspection/result-package/{result-package.service,result-package.policy,result-package.evidence,result-package.view,result-package.types,fnc.service}.ts` et tests DB/HTTP ; modifier `site-inspection.route/controller`, `uploads/{storage-context,uploads.service,uploads.admin.controller}.ts`, `files/{file-context,file-access.policy}.ts` et les points réels de trash/restore/relink trouvés à l’implémentation.

**Contrat :** `loadInspectionResultFacts(tx, phaseId)` ; `isInspectionResultPackageComplete(facts)` → `{complete, blockers}` ; mutations composants avec expectedRevision et IDs épinglés ; read model interne unique.

- [ ] RED : avant held aucun composant attachable ; après held supervision seule incomplète ; deux FNC distinctes et documents, CR, remplacement exact font évoluer revision/complétude.
- [ ] RED : autre acteur/asset déjà lié/autre owner/fichier manquant/version obsolète et grants internes refusés ; même clé de création répétée = une FNC, contenu différent = conflit.
- [ ] Implémenter deux owners package + owner FNC et protections génériques, puis GREEN ; vérifier absence de leak Finance/postulant et absence de faux CR meeting.

### D3 — validation et gel

**Fichiers futurs :** `result-package.validation.ts`, tests `.db.test.ts` / HTTP ; extension ciblée des protections documentaires et projections.

**Contrat :** `validateInspectionResultPackage(phaseId, expectedRevision, actor)` → validation d’origine + projection ; ne modifie pas phases ni M7.

- [ ] RED : package complet reste non validé jusqu’à commande ; incomplet/refus rôle impossible ; validation réussie gèle chaque composant, répéter retourne même date/acteur.
- [ ] RED : barrières DB remplacement/validation et ajout FNC/validation ; perdant409 ; verdict direct managed interdit ; M6 open/closed_at null et démarrage M7 refusé après validation.
- [ ] Implémenter seulement après décision V ; GREEN ; revue des accès directs/génériques, pas de dévalidation/republication tacite.

### D4 — UI, discovery et recette

**Fichiers futurs :** Admin API M6/types, `SiteInspectionPhasePage`, `SiteVisitCard`, `VerdictCard`, `helpers`, `pages/inspections/{MyInspectionsPage,components/InspectionPane}.tsx`, cockpit/discovery serveur `requests/cockpit-next-action.ts` et shared action contracts ; créer cartes compactes `InspectionExecutionCard.tsx`, `InspectionResultPackageCard.tsx` et tests. Portal `SiteInspectionSection` et projection API uniquement pour statut de visite/visibilité métier approuvée. Les fichiers exacts de capabilities/queues sont à suivre via leurs imports, sans créer une seconde règle d’éligibilité client.

- [ ] RED : seuls acteurs approuvés voient leurs actions, blockers et confirmation de gel ; aucun ancien verdict dans managed ; compteurs/next actions suivent la même décision serveur.
- [ ] Implémenter UI française §23, cache de réponse succès puis refetch ; maintenir les IDs/revision d’un dialogue obsolète jusqu’à son refus, sans retarget automatique.
- [ ] Tests verts Admin/Portal affectés ; régression complète API/Admin/Portal, typecheck/build, lint ciblé, diff, drift et replay jetable. Recette réelle §28, revue finale. Aucun commit/push/migration démo sans instruction d’implémentation ultérieure.

## 27. Plan de tests automatisés

Les tests ci-dessous sont à écrire lors de l’implémentation, pas exécutés ici.

| Niveau | Contrats à prouver |
|---|---|
| Unit policy | Chaque fait readiness faux isolément → blocker stable ; rôle technique ne confère pas O/E/V sans mapping ; stages dérivés ; complétude exige toutes les FNC documentées |
| DB réalisation | Plan exact + paiement + affectation ; held/audit/package atomicité ; rollback si audit échoue ; double commande une seule réalisation ; ancien ID refuse ; donnée held legacy non adoptée |
| DB documents/FNC | Un owner courant, pointeur exact, ancien document conservé hors courant ; identité stable, référence optionnelle, plusieurs FNC ; création idempotente sous clé, autre contenu409 ; aucun composant avant held |
| DB validation | Incomplet refusé ; complet non validé automatiquement ; acteur/date réels ; freeze métadonnées/liste/PDF ; reprise même revision ; aucune fermeture M6 ni M7 |
| Concurrence PostgreSQL | Barrières explicites sur verrous, pas sleeps comme preuve : double réalisation, double FNC même clé, validation vs remplacement, validation vs ajout FNC, fermeture dossier vs mutation ; absence de deadlock/partiel |
| HTTP | Accès direct hors UI, attributs d’acteur falsifiés, phase/visit/plan/version/revision étrangers ; closed/M7 ; legacy verdict managed409 ; preuve d’upload et permissions au service |
| Files / grants | Brouillon interne refusé postulant/Finance ; ancien grant ne contourne pas droits ; relink/trash/restore SU ne modifie pas le gel ; ownerID/version/asset incohérent et PDF physique absent bloquent |
| Admin | Actions readiness, confirmation réalisation, required fields, version409, rendu incomplet/complet/validé, liste multi-FNC sans actions FB23, bouton validate selon V, no legacy auto-close copy/action |
| Portal | Préservation facture/proof/visite ; pas de drafts/documents nouveaux par défaut ; si diffusion approuvée, owner + validation + fichier exact en UI et HTTP |
| Régression | FB16–19 A/B/C actuels, financier historique sans plan, M3/M4/orientation CR inchangés, M6 closed/M7 intacts, dernière réponse visible si GET suivant échoue |

Exemple de test contractuel à traduire avec les fixtures du dépôt :

```ts
it('valide le résultat sans clore M6', async () => {
  const fixture = await createPaidConfirmedInspectionWithApprovedActors();
  await recordRealPerformedVisit(fixture);
  const complete = await attachSupervisionFncAndClosureCr(fixture);
  const first = await validateResult(fixture, complete.revision);
  const replay = await validateResult(fixture, complete.revision);
  assert.equal(replay.validatedAt, first.validatedAt);
  assert.equal(await phaseStatus(fixture.phaseId), 'open');
  assert.equal(await phaseClosedAt(fixture.phaseId), null);
  assert.equal(await countM7(fixture.requestId), 0);
  await assert.rejects(() => openM7(fixture), /M6_NOT_CLOSED/);
});
```

Ces noms de helpers décrivent la fixture à créer dans le futur test, pas des fonctions existantes. Leur implémentation doit utiliser de vrais uploads/documents et acteurs métier approuvés ; aucun faux validateur ou « confirmation de conformité » implicite.

## 28. Plan de recette navigateur future

Environnement PostgreSQL jetable + PDF TEST ONLY, sessions distinctes DN, O, E, V, propriétaire/étranger et Finance ; mêmes profils peuvent être la même personne uniquement si confirmé métier. Aucun dossier démo. Capturer IDs plan/visite/package/FNC/version, révision, audits/date serveur, captures et nettoyage des seuls assets de fixture.

**A — résultat complet.** Plan confirmé → facture → preuve → Finance valide → O enregistre inspection réalisée → E joint supervision → FNC1 + PDF → CR → V examine et valide. Vérifier timestamp réel, une visite/package, documents accessibles uniquement à leurs audiences, gel, M6 toujours open et M7 indisponible.

**B — incomplet.** Après réalisation, supervision seule : validation bloquée, deux blockers FNC/CR. Ajouter FNC sans PDF : blocker ciblé FNC. Ajouter son PDF puis CR : complet mais pas automatiquement validé. Valider explicitement. Vérifier absence de faux statut signé ou de clôture.

**C — plusieurs FNC.** FNC1 et FNC2 conservent leurs IDs/documents indépendants. Rejouer création réseau FNC2 : pas de troisième FNC. Corriger la description d’une FNC avant gel sans toucher l’autre. Aucun Accepter/Rejeter/Clôturer/PAC. Après validation, modification de l’une refusée, l’autre intacte.

**D — obsolescence/concurrence.** Laisser un dialogue validate à revisionN, E remplace une pièce à N+1 : clic409 puis rafraîchissement, aucune validation silencieuse. Validation gagnante contre upload : upload409 et ancien PDF validé inchangé. Nouvelle réalisation doublée : une preuve seulement. Retenir confirmation terrain sur mauvais plan/version : refus.

**E — négatifs/historique.** Paiement non validé, visite étrangère, acteur non affecté/inactif, Finance, CI lecture, postulant et autre dossier : mutations refusées. Dossier fermé/M7 présent ne se rouvre pas. Verdict scalaire direct sur managed refusé. Legacy closed reste lisible, legacy invoice/proof sans plan progresse sans package synthétique. Tester un fichier interne par URL/grant direct, pas seulement l’absence de lien Portal.

Ces scénarios ne sont pas exécutés par V2D. Leurs résultats futurs détermineront l’acceptation FB-20/21 ; pas d’annonce GREEN avant implémentation et recette.

## 29. Questions métier authentiques et décisions d’activation

Toutes les lignes suivantes sont **NEEDS BUSINESS CONFIRMATION**, sauf le défaut explicitement tiré de la demande.

| Question | Défaut/recommandation du plan | Impact si réponse différente |
|---|---|---|
| 1. Qui est l’inspecteur opérationnel et quel rôle AIDN lui correspond, distinct du CI lecture ? | O = utilisateur affecté ; mapping technique non attribué | Adaptateur de permissions et éligibilité d’affectation ; pas une nouvelle table d’exécution |
| 2. Qui téléverse le rapport de supervision ? | Responsabilité E non attribuée | Même policy, choisir scope affecté/DN/autre rôle approuvé |
| 3. Qui crée/corrige les FNC et joint leurs documents ? | E non attribuée | Peut être distinct du rédacteur du rapport ; adapter la matrice sans changer d’identité FNC |
| 4. Qui téléverse le CR de clôture ? | E non attribuée | Même point d’entrée, permission spécifique si nécessaire |
| 5. La validation doit-elle être explicite dans AIDN ou attestée autrement ? | Action explicite recommandée ; présence des pièces ne vaut pas approbation | Si validation externe, il faut définir sa preuve réelle ; ne pas fabriquer un validateur/horodatage |
| 6. Qui valide ; auteur et validateur peuvent-ils être identiques ? | V non attribué ; aucune séparation ni CI imposés | Predicate V et éventuellement séparation des tâches après accord |
| 7. Le postulant voit-il le résultat ; quelles pièces, avant/après validation ? | Interne par défaut ; diffusion après validation seulement si approuvée | Projection et accès fichiers doivent évoluer ensemble ; pas de publication implicite |
| 8. Le CR exige-t-il une signature et un retour postulant ? | Un PDF autoritatif suffit à la proposition minimale ; aucun cycle de signature établi | Si obligatoire, revoir ce composant avant migration ; ne pas élargir les meetings par supposition |
| 9. Une FNC doit-elle porter un PDF ou la description structurée suffit-elle ? | PDF obligatoire pour complétude recommandé | Ne change que le predicate documentaire ; conserver identité structurée |
| 10. Un audit peut-il être validé avec zéro FNC ? | La demande dit une ou plusieurs ; minimum1, jamais une FNC « néant » artificielle | Si zéro autorisé, définir preuve positive d’absence de FNC, sans la déduire d’une liste vide |
| 11. Faut-il une date terrain distincte, une interdiction d’enregistrer avant le créneau, ou corriger un enregistrement erroné ? | Heure serveur d’enregistrement seulement, pas de date réelle inventée ni correction post-validation | Une vraie exigence peut justifier option B et une politique de correction explicite |
| 12. Comment retirer une FNC créée par erreur avant validation ; existe-t-il une numérotation métier imposée ? | Pas de suppression, ID interne + référence facultative, correction description/document seulement | Si retrait nécessaire, concevoir un retrait éditorial audité avant gel, distinct de FB-23 ; confirmer numérotation avant unicité/génération |

Les décisions 1–6 bloquent une mise en production métier des mutations correspondantes. Les décisions 7–10 et 12 peuvent confirmer les défauts proposés ou modifier les predicates avant migration ; elles ne doivent pas être présentées comme des exigences atelier déjà établies. La récupération des open legacy et toute correction après validation restent une instruction séparée.

### Vérification de ce livrable de planification

Les 29 rubriques demandées sont couvertes ; alternatives exécution/FNC/CR/validation évaluées ; acteurs inconnus isolés ; deux tables et trois owners justifiés ; verrous, reprises, gel et bypass legacy traités. Aucun schéma PAC/décisions/clôture/CI ajouté, aucun nouveau statut de phase. Aucun test applicatif/build/rejeu DB n’est revendiqué pour une modification documentaire seule. Les seuls nouveaux fichiers attendus pour cette tâche sont ce document ; les fichiers antérieurs non suivis et le sous-module restent préservés. **Ne pas implémenter, migrer ou committer à partir de cette livraison.**

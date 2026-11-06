# PRELIM-V2A — orchestration backend M3

## Modèle livré

1. **Workflow M3.** Les artefacts déterminent `workflowStage`, `nextAction`
   (clé, libellé et responsable) et la readiness. Aucune colonne de progression
   parallèle. Le service dédié lit un instantané `repeatable read`. Le cockpit
   charge les artefacts en lots : nombre fixe de requêtes, aucun appel par dossier.
2. **Ouverture.** HTTP réserve l’ouverture M3 au `dn_supervisor`/`SU` ; le
   préalable M1 DG puis Directeur DN retournés reste obligatoire.
3. **Orientation.** Le type `orientation` distingue la première réunion M3 de la
   réunion `preliminary` finale. La migration renomme les anciens rendez-vous M3
   en conservant identifiants, états, dates, documents, versions et négociations.
4. **CR d’orientation.** Le CR préparé et le retour signé du postulant gardent
   leurs chaînes documentaires. Le Chef de service dépose un CR final distinct,
   versionné et immuable. La signature sur place permet ce dépôt sans CR préparé
   ni retour portail. Après finalisation, les deux autres dépôts sont bloqués.
5. **Pré-évaluation.** Mise à disposition et soumission exigent une orientation
   tenue et son CR final. La mise à disposition appartient au Chef de service/SU.
6. **Premier DG.** La soumission crée toujours `pre_evaluation`, avec sa copie
   indépendante du fichier. Impression et retour M3 sont sérialisés par dossier.
7. **Directeur DN.** Le premier retour DG crée atomiquement un circuit
   `pre_evaluation_dn_annotation`, doté de sa propre copie. La file DN distingue
   explicitement demande initiale et pré-évaluation. Son retour ne modifie pas le
   statut M1 du dossier.
8. **Proposition.** Membres et numéro proposé sont éditables après retour DN.
   Le formulaire interne complété se dépose par une commande séparée. Modifier
   les champs structurés invalide le document courant : un nouveau dépôt est requis.
9. **Consultation CI.** Le Chef de service/SU enregistre sa validation après
   consultation. Membres DN actifs, numéro et document réellement lié, courant
   et présent sur disque sont requis. La validation fige champs, membres et document.
10. **Second DG.** L’Assistante DN/SU lance `pre_evaluation_proposal` après CI.
    Le backend copie le document validé ; aucun nouvel upload n’est demandé.
11. **Juridique.** Le retour du second DG et l’ouverture de la tâche juridique
    partagent la même transaction, y compris versions, liens et audit. La tâche
    référence ce circuit et expose son document retourné à l’Assistante DJ.
12. **Équipe définitive.** Le dépôt de la Decision puis l’officialisation explicite
    par le Chef de service restent les commandes LEGAL-DECISION-1. Le numéro de
    certificat Delivery demeure indépendant.
13. **Réunion préliminaire finale.** Planification et replanification appartiennent
    au Chef de service/SU, après Decision et équipe définitive. Les deux réunions
    sont confirmables par le postulant. Absence/annulation M3 n’officialisent aucun
    résultat et permettent une nouvelle proposition de rendez-vous. Un ancien
    échec ne peut créer un doublon lorsqu’un rendez-vous actif existe déjà.
14. **Readiness.** Les treize conditions sont requises : orientation tenue, CR
    final, déclaration soumise, premier DG retourné, DN retourné, proposition,
    document interne, validation CI, second DG retourné, Decision, équipe avec
    membres, numéro définitif non vide, réunion préliminaire finale tenue. Une
    absence ou annulation ne vaut jamais réunion tenue. Le courrier de clôture
    obligatoire reste séparé ; seul son retour signé clôt M3.
15. **Postulant.** Le bundle conserve `meeting` comme alias de l’orientation et
    ajoute `orientation`/`preliminaryMeeting`. Le CR final est lisible. Les actions
    internes, CI, propositions et décisions ne figurent pas dans sa projection.
    Le retour signé concerne seulement orientation et formal M4 ; aucun dépôt
    signé n’est proposé sur la réunion préliminaire finale ou un M3 clos.
16. **Audit.** Les événements ajoutés sont `ORIENTATION_REPORT_FINALIZED`,
    `PRE_EVALUATION_DN_CIRCUIT_CREATED`, `PRE_EVALUATION_DN_RETURNED`,
    `DOSSIER_TEAM_PROPOSAL_CI_VALIDATED` et
    `PRE_EVALUATION_PROPOSAL_DG_CIRCUIT_CREATED`. Les événements existants
    représentent réunions, proposition, retour DG, juridique et clôture.
    Les événements nouveaux sont reliés au dossier.
17. **Compatibilité.** Un M3 ouvert reprend à son premier artefact manquant.
    Aucun CR final, CI, Decision ou équipe n’est inventé. Une ancienne évaluation
    déjà retournée par DG peut créer explicitement son circuit DN en attente via
    `ensure-director-dn-circuit`, après CR final, à partir d’un vrai document
    retourné encore lié/courant et présent. Cette reprise est idempotente ; elle
    ne simule jamais une annotation DN. En l’absence de preuve, le dossier reste
    à l’étape manquante. Les anciennes tâches juridiques ou équipes déjà figées
    ne sont pas réécrites pour fabriquer des validations historiques. Un M3 clos
    conserve uniquement ses lectures et téléchargements, sans réouverture ni backfill.
18. **Migrations.** `0015_prelim_v2a_enums` ajoute les valeurs ;
    `0016_prelim_v2a_artifacts` convertit les réunions et ajoute les champs/FK/checks.
    Le runner conserve le journal Drizzle, applique chaque migration dans une
    transaction et sérialise les runners par verrou consultatif. Ainsi PostgreSQL
    valide les nouvelles valeurs enum avant leur utilisation par la migration suivante.
19. **Validation.** Voir résultats de livraison ci-dessous. La suite DB couvre la
    séquence complète, les signatures sur place, l’immuabilité, l’invalidation du
    formulaire interne, CI/impression concurrentes, rollback juridique, reprise
    historique, autorisations HTTP et projection postulant. Un test reconstruit
    les quinze migrations antérieures, conserve documents/historique M3 et M4,
    applique les deux migrations puis rejoue le runner sans nouvelle modification.
20. **Revue.** Revue indépendante en lecture seule, suivie de corrections :
    verrouillage de l’impression DG, reprise historique explicite, document source
    juridique accessible, autorité sur l’acceptation d’un nouveau créneau M3,
    prévention des doublons, capacités cohérentes des M3 clos, prérequis conservés
    sur les anciens circuits. La dernière revue n’a relevé aucun P1/P2 restant.
21. **Commit.** Un commit dédié, sans amend ni push ; SHA fourni dans la réponse
    de livraison. Aucun changement du sous-module préexistant n’est inclus.

## Commandes et lectures ajoutées

Sous `/api/preliminary-workflow` :

- `GET /requests/:requestId` : workflow interne DN/Assistante DN/SU.
- `POST /meetings/:meetingId/final-report` : CR final, Chef de service/SU.
- `POST /requests/:requestId/proposal-document` : formulaire interne, Chef de service/SU.
- `POST /requests/:requestId/ci-validation` : validation CI, Chef de service/SU.
- `POST /requests/:requestId/send-proposal-to-dg` : second DG, Assistante DN/SU.
- `POST /requests/:requestId/ensure-director-dn-circuit` : reprise historique, Assistante DN/SU.

Les uploads utilisent uniquement `uploadAssetId` et l’infrastructure existante.
Les nouveaux propriétaires documentaires participent aux droits, au rangement
des fichiers, à la réécriture des adresses et au nettoyage des données de démo.

## Périmètre

```text
Admin PRELIM-V2 redesign: none/minimal contract adaptation only
Portal PRELIM-V2 redesign: none/minimal contract adaptation only
new CI role: none
Formal V2 changes: none
Inspection V2 changes: none
Delivery V2 changes: none
```

Aucun fichier source Admin ou Portal n’est modifié. Leurs builds et typechecks
vérifient la compatibilité ; PRELIM-V2B reste responsable de l’intégration UX complète.

## Résultats de livraison

- API complète, exécution série sur PostgreSQL jetable : **982/982**, aucun test
  ignoré. Cela inclut réunions M3/M4, actions postulant, courriers, Directeur DN,
  équipes, juridique, clôture, fichiers/versions et dossiers clos.
- PRELIM-V2A ciblé : **4/4** (trois scénarios DB/HTTP et conservation/rejeu de migration).
- `npm run typecheck` : shared, API, Admin et Portal réussis.
- `npm run build` : shared, API, Admin et Portal réussis ; build API confirmé
  après les dernières corrections.
- ESLint ciblé : **66 fichiers**, aucune erreur ni avertissement.
- `db:check:committed` et `db:check:replayable` : réussis, **17 fichiers SQL /
  17 entrées**, aucune migration supplémentaire générée.
- Budget de lecture vérifié : cockpit 25 requêtes sans viewer / 26 avec viewer,
  indépendant du nombre de dossiers ; file DN toujours 4 requêtes.
- `git diff --check` : réussi. Base PostgreSQL jetable et scripts temporaires
  de vérification supprimés avant livraison.

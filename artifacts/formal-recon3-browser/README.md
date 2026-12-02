# Dossier navigateur FORMAL-RECON-3

Dossier enregistré dans la base locale `aidn-v2` : **DEMO-FORMAL-RECON3-001**,
identifiant **28**, phase M4 **29**. Migration0020 appliquée.

État initial demandé : lettre facultative déposée, formulaire010 absent,
M4 ouvert, aucune réunion/CR/clôture, M5 non ouvert. Le blocage attendu est
`FORMAL_GATE_DOCUMENT_REQUIRED`. L’historique M3 est simulé uniquement pour
commencer cet essai directement en Phase II.

## Connexions

Mot de passe des trois comptes de démonstration : **DemoFormal2026!**

| Rôle | Identifiant | Application |
|---|---|---|
| Postulant propriétaire | postulant.formal-recon3@example.test | http://localhost:5174/dossiers/28 |
| Chef de service DN | DEMO-FORMAL-DN | http://localhost:5173/demandes/28/phase-formelle |
| Réception / Assistante DG | DEMO-FORMAL-DG | http://localhost:5173/courriers |

Les comptes de personnel existants peuvent aussi être utilisés avec leurs
autorisations habituelles. Les comptes de démonstration n’imposent ni OTP ni
changement de mot de passe initial. Dans l’Admin, déconnectez-vous pour changer
de rôle ; le compte postulant utilise le portail distinct.

## Parcours à dérouler

1. **Lettre seule, bloquée** : connectez-vous comme DN. Le dossier contient la
   lettre, mais la réunion ne doit pas être planifiable. M4 reste ouvert.
2. **Ajout du formulaire010** : dans le portail postulant, déposez
   `01-formulaire-010.pdf` dans le slot DN-AIR-R2-3-F-E-010. Laissez les dix
   autres pièces manquantes pour vérifier qu’elles ne bloquent pas ce parcours.
3. **Circuit DG du formulaire** : avec DEMO-FORMAL-DG, ouvrez Courriers à
   traiter et trouvez le dossier par sa référence. Imprimez/consultez le vrai
   PDF, confirmez la mise en circuit, puis déposez
   `02-formulaire-010-retour-DG.pdf` comme retour signé. La lettre reste
   facultative et conservée ; le formulaire est désormais le document du circuit.
4. **Réunion formelle** : comme DN, planifiez une date/heure. Comme postulant,
   confirmez la proposition. Comme DN, marquez la réunion **Tenue**.
5. **CR préparé** : comme DN, déposez `03-CR-formel-prepare.pdf`.
6. **CR signé** : comme postulant, consultez/téléchargez le CR et déposez
   `04-CR-formel-signe-postulant.pdf`. Le remplacement du CR préparé doit
   désormais être bloqué.
7. **CR final** : comme DN, déposez `05-CR-formel-final.pdf` avec l’action de
   finalisation. Le postulant peut lire/télécharger le final ; aucune nouvelle
   action de signature ne doit être proposée.
8. **Clôture non signée** : comme DN, déposez
   `06-cloture-M4-non-signee.pdf`. Comme DG/Réception, mettez le courrier en
   circuit. Dans ces deux états, M4 doit rester **ouvert** et M5 indisponible.
9. **Retour signé de clôture** : comme DG/Réception, déposez
   `07-cloture-M4-retour-signe.pdf`. M4 doit devenir **clôturé**. Comme DN,
   vérifiez que l’ouverture de M5 est proposée ; M5 ne s’ouvre pas automatiquement.

Toutes les pièces sont de vrais PDF portant la mention DONNÉES FICTIVES, sans
valeur officielle. Les mentions de signature sont simulées pour l’essai logiciel.
`00-lettre-facultative.pdf` est la copie locale de la lettre déjà enregistrée.

Cet unique dossier déroule la variante choisie « lettre seule → ajout010 ».
La variante «010 seul» nécessite un autre état initial et ne peut pas être
rejouée après ce parcours sans réinitialisation. Le script conserve les progrès :
il ne supprime/réinitialise jamais ce dossier.

## Vérifications de préparation effectuées

- Trois connexions réelles à l’API réussies.
- Pages Admin/Portal accessibles ; lettre stockée lisible par son propriétaire.
- Bundle M4 réel : ouvert, lettre présente, gateSatisfied=false,
  verifiedGateReturn=false, aucune réunion, clôture refusée faute de formulaire010.
- Migration0020 présente ; aucune étape future n’a été prévalidée dans ce dossier.

Recréation idempotente (préserve les progrès), depuis `apps/api` :
`node --import tsx src/scripts/seed-formal-workshop-demo.ts`.

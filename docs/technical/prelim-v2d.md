# PRELIM-V2D — Recette réelle multi-rôles et corrections

Recette exécutée le **11 novembre 2026**, sur PRELIM-V2C `bd25279`.
Les scénarios fonctionnels demandés passent après deux familles de corrections ciblées :
refus métier HTTP sur M3 clos et liens profonds Portal.

## 1. Environnement

Windows/PowerShell, Node **24.14.1**, Chrome headless **157.0.8103.39**,
Puppeteer déjà installé, PostgreSQL local sur une base jetable dédiée.
API réelle sur `localhost:4000`, Admin Vite sur `localhost:5173`, Portal Vite
sur `localhost:5174`. Viewports : Admin **1366×900**, Portal **390×844**.

Neuf comptes staff synthétiques, quatre organisations et quatre postulants
distincts ; aucun compte métier ni dossier de développement modifié. Les
dossiers commencent avec les deux annotations d’entrée validées, conformément
au point de départ M3 du brief. SMTP est explicitement dirigé sur loopback sans
serveur d’envoi. Aucun email externe envoyé.

Les actions d’ouverture, réunions, CR, déclaration, proposition/CI, transmission
du second DG, Decision, équipe finale et clôture ont été exercées dans les pages.
Les premiers retours DG/DN et les contrôles négatifs utilisent aussi les vraies
commandes HTTP depuis les sessions navigateur authentifiées. Il ne s’agit pas
de mocks d’API. Le rollback juridique utilise un trigger temporaire dans la seule
base jetable ; les tests API complets utilisent une seconde base jetable séparée.

## 2. Dossiers et scénarios

| Dossier synthétique | Identifiant | Parcours |
| --- | --- | --- |
| `V2D-A-1794381822227` | 1 | Parcours principal complet en 26 étapes, signature normale, CI, divergence, clôture |
| `V2D-B-1794381822231` | 2 | Signature sur place puis réunion finale annulée/remplacée/tenue |
| `V2D-C-1794381822232` | 3 | Orientation avec absence, puis nouveau rendez-vous courant |
| `V2D-C2-1794381822234` | 4 | Orientation annulée, nouvelle proposition puis confirmation déléguée par SU |

Les dossiers ont été rechargés dans Admin et Portal aux transitions externes
significatives. La base et ses fichiers générés ont été supprimés après recette.
[Preuves runtime sans identifiants d’authentification](../qa/prelim-v2d/runtime-evidence.json).

## 3. Rôles et droits réellement vérifiés

Les sept rôles staff distincts et le postulant ont été authentifiés. Accès M3,
présence/absence des contrôles et lecture des fichiers ont été vérifiés dans
les applications et par requêtes authentifiées. Le Chef de service et SU voient
la replanification sur une orientation ouverte ; l’agent et l’Assistante DN ne
voient aucun contrôle de mutation réservé au Chef de service.

Dans le tableau, « oui » signifie téléchargement HTTP 200, « non » signifie
refus 404 qui masque le fichier. Les preuves appartiennent au dossier A.

| Rôle | Route M3 | CR/déclaration | 1er DG | Directeur DN | Proposition | 2e DG | Decision | Clôture |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `assistant_dn` | oui | non | non | oui | oui | oui | oui | non |
| `dn_agent` | oui | oui | oui | oui | oui | oui | oui | oui |
| `dn_supervisor` | oui | oui | oui | oui | oui | oui | oui | oui |
| `assistant_dj` | non | non | non | non | non | oui | oui | non |
| `SU` | oui | oui | oui | oui | oui | oui | oui | oui |
| `reception` | non | non | oui | non | non | oui | non | oui |
| `assistant_dg` | non | non | oui | non | non | oui | non | oui |
| postulant propriétaire | dossier Portal | oui | oui* | non | non | non | non | non |

*Le premier circuit DG reste lisible par son postulant selon la politique
préexistante, explicitement testée dans `file-access.policy.test.ts`. Son URL
n’est pas exposée par le bundle M3 Portal. Cette politique est conservée ; les
annotations Directeur DN, proposition, second DG, Decision et clôture restent
inaccessibles au postulant. Un autre postulant reçoit 404 pour le dossier et ses
pièces. L’API de workflow interne lui répond 401.

Les espaces Réception/Assistant DG et Direction Juridique sont accessibles aux
rôles correspondants. L’Assistante DJ ne peut pas ouvrir le workspace DN. SU a
réellement confirmé un rendez-vous ouvert pour le postulant avec une note ; sa
tentative sur M3 clos est refusée. L’agent ne peut pas planifier M3 (403),
l’Assistante DN ne peut pas enregistrer CI (403), et le Chef de service ne peut
pas transmettre le second DG à la place de l’Assistante DN (403).

DG et Directeur DN restent des intervenants institutionnels du circuit physique,
représentés par les rôles opérationnels existants ; aucun rôle supplémentaire.

## 4. Orientation normale — A

M3 est ouvert dans l’Admin ; rendez-vous planifié et confirmé dans le Portal,
puis marqué tenu dans l’Admin. Le Chef de service dépose le CR préparé ; le
postulant lit la pièce et transmet sa copie signée, puis le Chef de service
finalise. Les trois preuves sont distinctes : actifs 5, 6 et 7. Le final est
présenté comme résultat faisant foi dans l’Admin et reste lisible dans le Portal.
Plus aucun retour signé n’est proposé après finalisation.

## 5. Signature sur place — B

Après la réunion tenue, dépôt direct du final sans CR préparé ni retour Portal.
Le serveur accepte la séquence, autorise la publication du formulaire et le
Portal affiche le final, sans avertissement de pièce intermédiaire manquante
ni dépôt signé artificiel. Les champs préparé/signé restent réellement nuls.

## 6. Orientation manquée ou annulée — C/C2

Absence et annulation laissent la phase ouverte et la préparation de clôture
fausse. La publication de déclaration n’est pas autorisée. Une nouvelle
proposition devient courante (4→5 pour C, 6→7 pour C2), l’échec reste historique.
Une seconde tentative de créer simultanément une réunion active reçoit 409.
Le Portal offre une seule confirmation pour la réunion courante et ne décrit
jamais le dossier comme annulé à cause de l’annulation d’une réunion.

## 7. Invalidation du formulaire de proposition — D

A/B et OMA-001 sont saisis, puis le document est déposé. La modification du
numéro supprime immédiatement son adresse courante côté serveur, affiche
« Le formulaire doit être redéposé après modification de la proposition. »
et retire l’action CI. Après correction/redépôt, CI redevient disponible.
La base confirme deux versions, une seule courante, l’ancienne étant historisée
et marquée comme retirée. Aucune réparation de progression côté React.

## 8. Gel CI — E

Le dialogue résume membres, numéro et formulaire avant validation. Ensuite les
contrôles d’édition/dépôt disparaissent, les capacités sont fausses et une vraie
tentative de changer membres/numéro reçoit 409. Une tentative de remplacer le
document d’une proposition validée sur B, dont M3 reste ouvert, reçoit aussi 409.
Seule l’Assistante DN/SU peut transmettre la copie validée au second DG, sans
nouvelle sélection de fichier. Aucun contrôle de dévalidation n’existe.

## 9. Second DG → juridique atomique — F

Après mise en circuit du second DG, un trigger de test fait échouer la création
de la tâche juridique pendant le retour. La commande HTTP échoue ; le circuit
reste en signature, aucune tâche juridique n’existe et l’actif retourné reste
non lié. Le trigger est retiré, puis la même commande réussit : retour DG et
tâche juridique apparaissent ensemble. L’Admin ne présente aucun succès partiel.

## 10. Decision et équipe différente — G

La Decision est téléversée dans l’espace DJ. Le Chef de service officialise
A/C et **OMA-004**, tandis que la proposition historique conserve A/B et
**OMA-001**. Les deux sections Admin restent distinctes et le JSON Portal
ne contient ni proposition, ni équipe finale, ni Decision interne.
[Capture Admin](../qa/prelim-v2d/11-proposal-final-divergence.png).

## 11. Réunion finale — H

La planification devient disponible selon la capacité serveur après Decision et
équipe. Sur A : planification Admin, confirmation Portal, réunion tenue Admin.
Sur B : réunion finale 8 annulée, nouveau rendez-vous 9 confirmé puis tenu.
L’ancienne tentative reste historique et n’offre aucune action. Aucun retour
signé n’existe pour une réunion finale. Les ancres ont été vérifiées dans leur
section exacte : orientation et finale ne se confondent pas.

## 12. Préparation ≠ clôture — I

Avant réunion finale tenue : `ready=false`. Après : `ready=true`, mais phase
toujours ouverte et courrier encore à déposer. L’Admin affiche « Conditions
réunies ». Dépôt du courrier, consultation dans le viewer Réception,
« Impression OK - mettre en circuit DG », puis scan du retour signé.
La phase reste ouverte en circuit ; seul le dernier retour la clôture.
Le Portal distingue « Clôture en cours » et le résultat officiel.
[Capture Admin prêt, encore ouvert](../qa/prelim-v2d/13-admin-ready-not-closed.png).

## 13. M3 clos — J

Admin et Portal conservent les preuves, sans contrôle de mutation. Les capacités
serveur sont toutes fausses et les actions postulant sont vides. Dix commandes
réelles ont été refusées avec 409 : final CR, déclaration, proposition, CI,
reprise DN, Decision, officialisation, dépôt de clôture, contre-proposition et
retour signé. La confirmation est également refusée ; l’état des preuves et
numéros reste inchangé. Les téléchargements autorisés restent fonctionnels.

## 14. Liens profonds

Après correction : huit cibles distinctes vérifiées en accès direct puis après
rafraîchissement : orientation/report/déclaration/finale sur A clos, finale
courante/historique sur B, orientation courante/historique sur C. Un chargement
du bundle retardé de 400 ms ouvre aussi la bonne tentative historique.
Un état terminal du dossier a été simulé uniquement dans la fixture, puis
restauré : le lien CR reste lisible sans mutation. Les cibles orientation/finale
sont contrôlées par leur section réelle, pas seulement par leur existence.
[Historique ciblé](../qa/prelim-v2d/23-historical-deep-link-fixed.png),
[CR dans M3 clos](../qa/prelim-v2d/25-closed-report-anchor-fixed.png).

## 15. Responsive et documents

Portal inspecté à 390×844 : orientation, dépôt de déclaration, traitement ANAC,
réunion finale, clôture, historique, nom de fichier long et erreur de format.
Les mesures capturées donnent une largeur document de 390 px, sans débordement
global. Le nom et l’erreur restent lisibles. Admin inspecté à 1366×900 : les
sections, preuves, équipe officielle et actions restent utilisables. Aucun
changement de charte visuelle ni refonte cosmétique.
[Erreur et libellés longs sur mobile](../qa/prelim-v2d/21-upload-error-mobile.png).

Le formulaire DOCX publié est réellement téléchargé via son bouton navigateur
et les droits fichiers : **157 613 octets**. Les PDF de test sont de vrais PDF
générés par Chrome, téléversés par l’infrastructure existante. Les preuves
DG/Decision/clôture ont aussi été lues avec les sessions autorisées.

## 16. Défauts constatés

| Défaut | Comportement observé / cause | Attendu |
| --- | --- | --- |
| Refus M3 clos renvoyé comme erreur serveur | Confirmation réelle → 500 ; `lockOpenPreliminary` lève `PRELIMINARY_NOT_OPEN`, absent du mapping commun HTTP | 409 avec message métier français, sans mutation |
| Liens vers phase close | Section montée seulement après ouverture manuelle ; la régression du lien direct confirme l’absence de cible | Ouvrir la section contenant la cible, même après réponse tardive |
| Ancres des réunions historiques/tenues | Anciens identifiants absents du DOM navigateur ; l’ancre courante disparaît aussi une fois le panneau de confirmation remplacé | Garder une cible stable, historique sans action et réunion courante distincte |

## 17. Corrections appliquées

- API `shared/utils/error.ts` : mapping commun de l’erreur métier existante vers
  409. Aucun guard, droit ou règle de progression modifié.
- Portal `ClosedPhaseRow.tsx` : monter les cibles potentielles en présence d’un
  hash ; le hook n’ouvre que les ancêtres de la cible correspondante. Sans hash,
  le montage des phases closes reste paresseux.
- Portal `useHashScroll.ts` : suivre le hash courant, ouvrir ses ancêtres
  repliés puis défiler. Le contexte du routeur est optionnel, afin de conserver
  les cartes partagées rendues seules.
- Portal `PreliminaryPhaseSection.tsx` : identifiants stables sur les réunions
  tenues et les lignes historiques, sans ajouter de contrôle de mutation.

La suite complète a détecté pendant la correction une dépendance indue au
routeur dans une carte de paiement isolée. Elle a été supprimée sans affaiblir
le test existant ; la suite complète repasse.

## 18. Régressions ajoutées

Quatre cas Portal ciblent les liens CR/rendez-vous/déclaration dans une phase
close et le rendez-vous historique après chargement du bundle. Ils échouaient
avant correction puis passent. Un cas API HTTP vérifie quatre commandes sur
M3 clos : confirmation, contre-proposition, statut, replanification, avec données
inchangées ; 500 avant, 409 après. Aucun nouveau miroir du workflow complet.
Fichiers : `DossierView.test.tsx`, `PreliminaryPhaseSection.test.tsx`,
`preliminary-workflow.db.test.ts`.

## 19. Vérification complète

| Commande depuis la racine, sauf indication | Résultat final |
| --- | --- |
| `npm run typecheck --workspace=apps/admin` | Réussi, code 0 |
| `npm test --workspace=apps/admin -- --maxWorkers=2 --minWorkers=2` | **529/529**, 56 fichiers, 52,09 s, aucun ignoré |
| `npm run build --workspace=apps/admin` | Réussi ; Vite 6,72 s |
| `npm run typecheck --workspace=apps/portal` | Réussi, code 0 |
| `npm test --workspace=apps/portal -- --maxWorkers=2 --minWorkers=2` | **201/201**, 21 fichiers, 14,58 s, aucun ignoré |
| `npm run build --workspace=apps/portal` | Réussi ; Vite 4,63 s |
| `npm run typecheck --workspace=apps/api` | Réussi, code 0 |
| `node --import tsx --test --test-concurrency=1 "src/**/*.test.ts"` depuis `apps/api`, DB séparée | **994/994**, 215 suites, 104 926 ms, aucun échec/ignoré |
| `npm run build --workspace=apps/api` | Réussi, code 0 |
| ESLint des sept fichiers TS/TSX modifiés | Réussi, 0 erreur / 0 avertissement |
| `git -c core.safecrlf=false diff --check --ignore-submodules=all` | Réussi |

Deux workers limitent la contention des suites DOM ; assertions et délais
existants sont conservés. Les builds gardent leurs avertissements Vite de chunk
>500 ko (Admin 1 330,12 ko, Portal 658,13 ko minifiés). Les avertissements
React Router v7 existants ne font pas échouer les tests.

Formal M4, circuits DG/DN, espace juridique, certificats, réunions, droits de
fichiers, versioning et dossiers clos restent couverts par les suites complètes.
Aucun fichier source Admin, schéma ou package partagé n’a été modifié. La
relecture indépendante, y compris la compatibilité des cartes sans routeur,
n’a identifié aucun point bloquant.

## 20. Limites et nettoyage

Recette sur Chrome headless avec largeur mobile émulée, pas sur un appareil
physique ni sur tous les navigateurs. La signature manuscrite, l’impression
papier et la consultation institutionnelle CI restent des opérations humaines ;
leurs dépôts et confirmations applicatifs sont vérifiés. Aucun test d’email
externe ni nouvelle automatisation n’entre dans cette tranche.

Services de recette arrêtés ; bases runtime et vérification supprimées.
32 fichiers enregistrés par la base runtime ont été supprimés par leur chemin
contrôlé. Les preuves conservées sont synthétiques et ne contiennent aucun
mot de passe, cookie ou secret. Helpers, fichiers temporaires et identifiants ne
font pas partie du commit. Le sous-module de référence préexistant est préservé.

## 21. Conclusion fonctionnelle

**Oui : PRELIM-V2 peut être déclaré fonctionnellement complet sur le périmètre
M3 et les scénarios demandés, après ces corrections.** La validation repose sur
les applications réelles, la matrice des rôles, les preuves documentaires et les
suites de non-régression, avec les limites de plateforme précisées ci-dessus.
Un commit local dédié regroupe uniquement corrections, régressions et preuves
de recette ; aucun push ni amendement.

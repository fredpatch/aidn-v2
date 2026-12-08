# Inspection V2G G2 verification results

Verified on 2026-12-04 on branch `codex/inspection-v2f-f2`, from `037da01` (G1). G2 changes the Admin app only: the « Pilotage des inspections » page and the read-only dossier view for the Cellule Inspection (`r3_agent`). API and shared packages are unchanged, and there is no migration.

## Browser acceptance (real sessions, disposable PostgreSQL)

Run: `node docs/qa/inspection-v2g-g2/environment.mjs`, wait for `READY`, run `node docs/qa/inspection-v2g-g2/browser-recipe.mjs`, then create `.superpowers/inspection-g2/browser-stop`. The CI actor is a pure `r3_agent` on no final team. The final run was on the final code, after the review fixes.

| Check | Result |
| --- | --- |
| A - active inspection | CI lands on `/mes-inspections` « Pilotage des inspections »; the menu shows « Inspections » and not « Mes inspections ». The managed dossier opens read-only with plan, visit, result, supervision report, FNC/PAC, team names and M6 history. There are no action buttons, no upload inputs and no forms. |
| B - PAC progress | 3 FNC: 1 accepted, 1 with a revision requested, 1 awaiting review. The list shows « PAC acceptés : 1 / 3 », « 1 en révision » and « 1 en attente de validation ». The dossier shows each state and the revision reason, with no reviewer identity and no review action. |
| C - closure lifecycle | The CI sees each state in turn: « Prêt pour clôture », « Courrier déposé », « En signature DG », then « Phase clôturée » with « Courrier signé reçu - Phase M6 clôturée » and the signed courrier, then « M7 ouverte ». The CI takes no action at any step. |
| D - file access | Direct read and download link both give 200 for: the plan, supervision report, FNC, the three PACs plus the FNC 2 history version, the signed CR, the official courrier while active, and the signed courrier. Both give 404 for: the prepared CR, invoice, payment proof, generic closure document and the cancelled attempt's courrier. |
| E - mutation denial | From the CI session, PAC review, FB-24 deposit and cancel give 403 (team membership required). DG send, signed return and M7 opening give 403 (role). Audit, closure, review, circuit, M7 and phase-closure counts are unchanged afterwards. |
| Legacy | A legacy dossier belonging to another agent shows « Inspection historique » with existing data only: no plan, FNC/PAC or FB-24, no internal opinion, and no Finance or generic closure links. The CI agent's own in-flight legacy mission keeps the old card path, without Finance links, and its action stays under « Mes missions historiques » (`?vue=missions`). |

Screenshots: `A-ci-pilotage-list.png`, `A-ci-dossier-read-only.png`, `B-ci-pac-progress.png`, `C-ci-closed-m7.png`, `Legacy-ci-missions.png`. `cleanup.json` records that the database was dropped, 37 uploads and the private configuration were removed, and every process was stopped.

Fixture notes, disposable database only:
- Dossier A's plan is relinked to a real PDF.
- The legacy dossiers, their Finance files and their generic closure file are seeded directly in the database.

Runner notes:
- The first run hit Vite's first-compile navigation timeout. The recipe now waits for the dev servers to be warm before starting.
- Two intermediate runs failed on recipe errors, not product errors: the revision upload has a different input label, and one legacy fixture was assigned to the CI agent itself. The server correctly served that case as a legacy assignment.

Certificate files were not exercised in the browser. They are refused by the G1 file policy and its unit tests.

## Automated tests

- **Oversight list and navigation** (`InspectionOversightPage.test.tsx`), 9 tests:
  - the list comes from the oversight endpoint only, with server counts;
  - « Anomalies » appears only when counted, and a hidden tab falls back to « En cours »;
  - stage labels, PAC « X / Y », M7 and legacy badges;
  - read-only pane, and Enter on a row focuses « Ouvrir le dossier »;
  - search;
  - empty state, and a 403 without retry (the retry predicate is tested directly);
  - non-oversight roles and `?vue=missions` keep the legacy queue.
- **Dossier view** (`OversightInspectionView.test.tsx`), 8 tests:
  - the `oversight` branch is chosen whatever the role;
  - no input, form or action button;
  - PAC history and revision reason, with no reviewer;
  - payment milestone only, no prepared CR, history without a Finance name;
  - FB-24 courrier states, M7, anomaly wording;
  - legacy data only;
  - the legacy assigned-agent path renders no Finance file link.
- **Landing** (`App.landing.test.tsx`): a pure `r3_agent` lands on « Pilotage des inspections » under « Inspections », with one « Pilotage » entry.
- **Targeted Admin run after the review fixes**: 148/148 (17 files).
- **Admin full suite** on the final code (`vitest run --maxWorkers=2 --minWorkers=1`): 659/659 (68 files).

## Regression decisions and static checks

- **Portal**: no Portal or shared code changed. Portal typecheck, as part of the workspace typecheck, is the verification.
- **API**: unchanged since G1, so the full API run was not repeated. The authoritative result stays G1's: 1365 tests, 1284 passed, 81 failed, failure-set SHA-256 `6d3d2f67…57de8d6`, 0 new failures.
- **Static checks**: workspace typecheck has 0 errors. The Admin build passes with only Vite's existing chunk-size warning. ESLint on the changed sources and `git diff --check` are clean.

## Review

One independent read-only review found no blocker and no major issue. Fixed:

- keyboard: Enter focuses « Ouvrir le dossier »;
- a single safe message on 403;
- the retry predicate is tested directly;
- the legacy view's back link goes to « Mes missions historiques » for oversight readers;
- the row anomaly wording is « Anomalie de clôture - à signaler à la DN »;
- a hidden « Anomalies » tab falls back to « En cours ».

Known limitations:

- **Start-phase mutation hook**: the M6 page still creates the existing start-phase mutation hook (`useSiteInspectionBundle`) before it branches. The oversight presenter mounts no mutation and nothing calls that hook.
- **Official courrier after closure**: G1 returns the official courrier together with the signed one after a trusted closure, as the approved matrix allows, so the closed view lists both.
- **List vs dossier view**: G1's list uses database facts only, while the dossier view re-validates files. A missing file can therefore look healthy in the list and unavailable in the dossier. G2 renders each value as returned.
- **Asset ids in links**: `fileUrl` contains the asset id. This is an accepted G1 limitation.

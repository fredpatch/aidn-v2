# INSPECTION-V2H-H2C - M7 Admin + Portal + final acceptance

Baseline `93ad312` (H2B), branch `codex/inspection-v2f-f2`. Presentation only: no migration, no change to the H2A/H2B business rules.

## Verification (all on the final code)

| Check | Result |
| --- | --- |
| Full API regression | 1462 tests, 1381 passed, 81 failures. The baseline had 1461 / 1380 / 81; the extra test is the new H2C activity-label test. Failure set SHA-256 `6d3d2f678681e304dbba113820541114ebcec24ded053728adce81cdb57de8d6` is identical: `newFailures: []`, `baselineOnlyFailures: []` (`full-api-comparison.json`) |
| Admin full suite (`--maxWorkers=2 --minWorkers=1`) | 70 files, 694/694 (baseline 659) |
| Portal full suite | 25 files, 239/239 (baseline 232); no Portal change after this run |
| Workspace typecheck | exit 0 |
| Builds (shared, API, Admin, Portal) | exit 0 (only the existing chunk-size warning) |
| ESLint (affected files) | clean |
| Migrations | 29 journal entries / 29 SQL files; `drizzle-kit generate`: no schema changes; no diff under `apps/api/drizzle` or `apps/api/src/db` |
| `git diff --check` | clean |

## Browser acceptance

The final run is on `inspection_h2c_browser_1796712784050`, after the review fixes. Scenarios A-G all PASS:

- **A**: full modern M7 in the UI. The DN works through the letters and deposits the closure courrier; Reception sends it to the DG circuit; the Assistant DG records the signed return. M7 then stays open until the DN records the invitation and the handover, and the dossier is completed.
- **B**: Quality Manual integrated into the MPM. Both Quality Manual letters are not applicable, the closure becomes available, and the applicant never sees those letters.
- **C**: Quality Manual separate. Both letters are required: one missing blocks the closure, and both finalized make it available.
- **D**: capability list integrated. Its approval letter is not required and never reaches the applicant.
- **E**: one required letter left unfinalized. A safe blocker is shown, there is no deposit action, a direct deposit is refused with 409 `M7_DELIVERABLE_NOT_FINALIZED`, and no circuit starts.
- **F**: access boundaries.
  - Finance sees the payment only: deliverables 403, files 404.
  - CI sees no M7 documents: deliverables 403, files 404.
  - Reception sees only the closure courrier task: closure 200, letters and certificate 404.
  - A foreign applicant sees nothing: bundle and files 404.
- **G**: grandfathered pre-H2 invitation. Historical notices are shown, the handover is available, no synthetic document is produced, and the dossier completes.

`browser-results.json` keeps the earlier attempts as history. Their non-PASS entries were recipe corrections (the inbox check was too broad, the collapsed closed phase, 404 used by design for file refusals) or infrastructure failures (about 350 MB of free RAM, Chrome targets closing, and the API's own certificate Puppeteer exiting on EBUSY). No attempt showed a product failure. Every disposable database was dropped (`cleanup.json`).

Screenshots: `A-dn-letters-returned.png`, `A-portal-letters.png`, `A-inbox-m7-send.png`, `A-dn-signed-return.png`, `A-dn-completed.png`, `A-portal-collected.png`, `G-dn-grandfathered.png`.

## Known limitations (not changed in H2C)

- After a deposit, the file input still shows the previous file name. This is a cosmetic, pre-existing pattern.
- The CI oversight activity label stays generic for `CERTIFICATE_STATUS_CHANGED`, so CI never sees M7 detail.
- When the API generates a certificate PDF with Puppeteer and the Chrome profile is locked, Node exits on an unhandled EBUSY. This is a pre-existing robustness issue, seen only under memory pressure.

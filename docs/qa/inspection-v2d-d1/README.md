# INSPECTION-V2D-D1 — focused browser acceptance

**10/10 checks PASS.** Actual Chrome/151.0.7922.47, headless Puppeteer, 1440×1000. The nine business checks ran on 26 November 2026, 14:33:39–14:34:14 UTC. The final authenticated reception-member navigation check ran on 30 November 2026; its exact finish time is recorded in [browser-results.json](browser-results.json). This is execution D1, not acceptance of FB-21 result documents or later workflow.

Baseline `49c1422`, working changes on `codex/inspection-v2d-d1`. Isolated database `inspection_d1_browser_1795703536653`, API4153, Admin5183 and Portal5184. Migration journal includes0023. The demonstration database/dossier and original servers4000/5173/5174 were not used or stopped.

## Fixture boundary

Prior-phase M5-closed state and the final team are explicit TEST ONLY fixtures. Team member A has reception role and is the primary calendar reference; B has dn_agent role and is the non-primary operator. Separate DN, R3/CI, SU and Finance nonmembers plus the owning applicant use real password authentication and separate browser contexts. A reception-role final member deliberately tests membership independently of role; it is not a change to current M3 team-finalization eligibility.

M6 opening, watermarked PDF upload and applicant confirmation use real business commands; the upload and D1 realization use the actual Admin UI. The final fixture uses **real authenticated HTTP Finance invoice, applicant proof and Finance validation commands**, with distinct real uploaded PDF assets. No SQL-only validated payment lacking an invoice remains in the final evidence. This focused test does not repeat the entire C3 financial UI acceptance.

SMTP and Personnel ANAC are restricted to a local closed port; no external messages are sent. All accounts, PDFs and dossiers are labelled TEST ONLY. Passwords, cookies, JWTs, grants and database credentials are excluded from the evidence JSON. Recipe scripts contain only disposable fixture login data and read the local connection at runtime.

## Checks and captures

| Check | Result / evidence |
|---|---|
| Real M6 opening and final A+B membership | PASS, IDs in JSON |
| Primary-reference candidates from final team, including A/reception and excluding R3 nonmember | PASS |
| Real plan PDF upload, owner confirmation and financial command prerequisites | PASS |
| DN/R3(CI)/SU nonmembers have no action and direct execution is403 | PASS; [DN](B-dn-no-execution.png), [R3](B-r3-no-execution.png), [SU](B-su-no-execution.png) |
| Managed direct legacy verdict before execution | PASS409 INSPECTION_LEGACY_VERDICT_NOT_ALLOWED |
| Non-primary B performs through actual dialog with exact pinned plan/version and optional occurrence date | PASS; [ready](A-ready-nonprimary-B.png), [dialog](A-execution-dialog.png) |
| One held visit, one package, one audit; occurrence differs from server recording; M6 open/M7 absent | PASS; [two dates](A-performed-two-dates.png) |
| Managed verdict remains absent/refused after held; direct M7 open refuses M6_NOT_CLOSED | PASS; [after held](C-no-legacy-after-held.png) |
| Exact retry returns original; changed occurrence conflicts; no duplicates | PASS |
| Final reception-role member reaches M6 and team queue after B executed | PASS; [M6](A-reception-M6-after-held.png), [team queue](A-reception-team-queue-after-held.png) |

R3 is the current technical role labelled Agent CI; there is no distinct CI login role in the schema. The reception-member check verifies the final route-gate correction without changing the performed operation or recorded actor. Screenshots were visually inspected.

The execution request uses the current plan/document IDs and an explicitly supplied occurrence corresponding to 25 November2026 09:30 local time. Server recording is 26 November2026 14:34:10.530 UTC. JSON records the exact normalized occurrence, authenticated B actor, linked IDs, package and audit. Phase remains open, closed_at NULL; M7 count0. No result files, FNC, completeness or publication is simulated.

## Reproduction recipes

Run from the repository root with installed Node/workspace dependencies, local PostgreSQL and Puppeteer Chrome. The environment rejects non-loopback PostgreSQL and creates a unique disposable database. It needs local create/drop database permission. It reads apps/api/.env without editing it.

```powershell
New-Item -ItemType Directory -Force .superpowers/inspection-d1 | Out-Null
Copy-Item docs/qa/inspection-v2d-d1/environment.mjs .superpowers/inspection-d1/browser-environment.mjs
Copy-Item docs/qa/inspection-v2d-d1/browser-recipe.mjs .superpowers/inspection-d1/browser-run.mjs
Copy-Item docs/qa/inspection-v2d-d1/reception-recipe.mjs .superpowers/inspection-d1/browser-reception.mjs
Copy-Item docs/qa/inspection-v2d-d1/vite-server.mjs .superpowers/inspection-d1/browser-vite.mjs
Copy-Item docs/qa/inspection-v2d-d1/cleanup-recipe.mjs .superpowers/inspection-d1/finalize-browser.mjs
```

1. Terminal1: `node .superpowers/inspection-d1/browser-environment.mjs`. Wait for READY and both Vite listeners. Keep this terminal alive.
2. Terminal2: `node .superpowers/inspection-d1/browser-run.mjs`. It writes business-check JSON/screenshots here, using the new database and real application commands.
3. Run `node .superpowers/inspection-d1/browser-reception.mjs` for the additional final-team route check.
4. **Finally**, even on failure: `node .superpowers/inspection-d1/finalize-browser.mjs`. It signals the owned environment to stop, verifies its exact database was dropped and private configuration was removed. The environment removes only the exact storage keys from its own database. Verify ports4153/5183/5184 stopped and remove its temporary browser-plan.pdf; no shared upload directory should be recursively deleted.

Browser/compiler subprocesses may require local execution permission in restrictive sandboxes. The recorded preparation encountered slow Vite startup, a transient Chrome TargetCloseError and an incorrectly encoded reception-script text selector. These harness issues were corrected; no application behavior was changed to accommodate them. Earlier SQL-only payment fixture captures and obsolete failure screenshots were removed. The checked-in recipe uses the coherent real financial-command fixture.

## Cleanup verified

[cleanup.json](cleanup.json) records the **same database as the final result**, dropped on 30 November2026. Its seven exact upload assets are verified absent, private configuration and test PDF are removed, and all three owned ports are verified stopped. No existing demonstration data, original servers or unrelated files were removed.

The task adds package foundations only. No D2/D3/FB-22–25 browser result is claimed.

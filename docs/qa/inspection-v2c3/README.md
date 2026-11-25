# INSPECTION-V2C3 browser acceptance

Result: **20 PASS**, including scenarios A/B/C, permissions, stale native grants, slot conflict, historical payment continuation, and a real confirmation on the final Portal implementation. No product defect remained during this run.

- Baseline: `91c30af` (C2); C1: `60a17a0`. Application changes were uncommitted while testing on `codex/inspection-v2c3`.
- Executed: **2026-11-25 09:10:48–09:24:01 UTC** (10:10:48–10:24:01 Europe/Paris). Cleanup completed **09:25:23 UTC**.
- Browser: Puppeteer, **Chrome/151.0.7922.47**, headless, viewport **1440 × 1000**. Screenshots are full-page captures.
- Isolated API: `127.0.0.1:4153`; Admin: `127.0.0.1:5183`; Portal: `127.0.0.1:5184`. Each Vite process used its application working directory and a programmatic proxy override to 4153. Product Vite configuration was unchanged.
- Fresh PostgreSQL database: `inspection_c3_browser_1795597828405`, migrations `0000`–`0022` (**23** journal entries). The original database and existing servers were untouched.
- SMTP was explicitly restricted to `127.0.0.1:9`; Personnel ANAC external calls were disabled and its URL pointed to the same local sink. No external email was sent.

## Sessions and fixture boundary

Separate browser contexts used real password-based `/api/auth/login` or `/api/applicant-auth/login` sessions. Login was performed by browser `fetch`, so cookies were issued by the real server; business operations used actual UI controls. Actors: DN `1`, Finance `2`, unauthorized reception actor `3`, assigned R3 inspector `4`; an independent bootstrap SU `5` satisfied normal application initialization. Owner applicants `1`–`8` each had their own organisation and separate session. A ninth applicant context retained the stale C confirmation dialog.

All accounts/dossiers were explicitly labelled `TEST ONLY` / `C3-TEST-*`. Dossiers A/B/C were requests `1`/`2`/`3`, M6 phases `9`/`10`/`11`. Additional foreign, historical, closed, M7 and slot fixtures were requests `4`–`8`. **Only the upstream M5-closed prerequisite was mocked**; M6 was opened through the real start endpoint. Plan, invoice and proof PDFs were rendered by Chrome with a conspicuous TEST ONLY watermark. No demonstration dossier or historical production data was used.

The historical fixture explicitly mocked an existing invoice/payment state, using its own real uploaded invoice asset and current `document_versions` row. Its owner could access that invoice. Subsequent proof submission and Finance validation were real UI operations. No plan or applicant confirmation was fabricated.

## Results and evidence

[**browser-results.json**](browser-results.json) contains each check's timestamp and result, exact fixture IDs, server response timestamps, critical HTTP results, and final SQL snapshots of plans, visits, payments, audit events and migration journal IDs. Passwords, session cookies, JWTs and native file-grant tokens are excluded.

| Scenario | Result | Evidence |
| --- | --- | --- |
| A: no plan → V1 → read/download → confirmation → invoice → proof → validation | PASS | [No plan](A1-no-plan.png), [pending V1](A2-pending.png), [confirmed](A4-confirmed.png), [payment validated](A7-payment-validated.png) |
| B: required reason → revision → V2 → confirmation → invoice/proof/review | PASS | [Exact multiline reason in DN](B4-revision-exact-reason.png), [Portal current V2 only](B5-current-v2-only.png) |
| C: confirmed V1 replaced while both stale dialogs remain open | PASS | [Actual stale Finance modal](C3-stale-finance-modal.png), [invoice refused/refetched](C5-stale-finance-refused.png), [stale applicant refreshed to V2](C6-stale-applicant-refreshed.png), [Finance task restored](C7-finance-restored.png) |
| Slot collision | PASS | [Clear conflict, no false confirmation](slot-conflict.png) |
| Historical invoice/payment without plan | PASS | [Validated payment, no forced planning](historical-payment-no-plan.png) |
| Final Portal code, after refresh-error handling fix | PASS | [Real confirmed response](final-portal-confirmation.png) |

Key database assertions: A and B confirmation created exactly one visit linked to their accepted plan. Revision created none. Replacing confirmed C V1 retained its original `responded_at`, retired only its linked scheduled visit as `rescheduled`, and left V2 pending. Actual stale Finance submission returned **409**, created no invoice and closed/refetched the dialog. Actual stale applicant confirmation returned **409 AUDIT_PLAN_STALE**, made exactly one response request, refreshed to V2 and did not silently resubmit. Confirming V2 restored `invoice_to_send`.

Foreign applicant reads/responses returned **404**; unauthorized staff and Finance plan uploads **403**; DN applicant response **401**. Superseded applicant file access returned **404**, and an already-issued native grant returned **403**. Closed M6 and an existing M7 refused planning with **409**, without creating plans or reopening phases. A real conflicting slot produced **409 MEETING_SLOT_CONFLICT** and retained `pending_response`. For the final-code confirmation, only that dedicated conflicting fixture visit was subsequently retired; the plan then confirmed normally.

Finance eligibility/buckets were checked against real server responses throughout. Once invoiced, DN had no replacement action. Portal showed only the current plan, with no historical version or internal actor fields. The screenshots were visually inspected. Relevant unit tests cover refresh failures; the final browser confirmation itself used normal successful GET refreshes.

## Reproduce on a local disposable database

The scripts are complete recipes, executed from the repository root on Windows with Node, installed workspace dependencies, PostgreSQL and Puppeteer's installed Chrome. `apps/api/.env` is read only to obtain the local PostgreSQL connection; the environment recipe rejects non-loopback database hosts. The database account needs permission to create/drop a fresh database.

Copy the recipes to their expected temporary filenames:

```powershell
Copy-Item docs/qa/inspection-v2c3/environment.mjs .superpowers/inspection-c3-browser-env.mjs
Copy-Item docs/qa/inspection-v2c3/vite-server.mjs .superpowers/inspection-c3-browser-vite.mjs
Copy-Item docs/qa/inspection-v2c3/browser-recipe.mjs .superpowers/inspection-c3-browser-run.mjs
Copy-Item docs/qa/inspection-v2c3/cleanup-recipe.mjs .superpowers/inspection-c3-browser-cleanup.mjs
```

1. In terminal 1, run `node .superpowers/inspection-c3-browser-env.mjs` and wait for `READY`. It creates a uniquely named database, migrates, seeds test accounts and M5 prerequisites, and starts only the three isolated servers. Keep this terminal running.
2. In terminal 2, run `node .superpowers/inspection-c3-browser-run.mjs`. It performs UI scenarios and writes screenshots/JSON in this directory. A new database name prevents reuse of prior-run checkpoints. Browser/compiler subprocesses require permission under restrictive execution sandboxes.
3. **Finally**, run `node .superpowers/inspection-c3-browser-cleanup.mjs`. This signals the environment process to close its servers, deletes only exact storage keys selected from its own database, drops that database, removes test PDFs/private config and verifies that all three owned ports stopped. If the browser run fails, still run cleanup. Temporary recipe/log files can be retained locally for investigation.

The recorded run used several fresh browser sessions while correcting harness selectors and fixture setup, retaining the same isolated database and completed checkpoints. These harness-only failures were resolved; obsolete failure screenshots were removed. The final Portal confirmation ran after its last UI fix.

## Cleanup

[**cleanup.json**](cleanup.json) records the dropped database, **20 exact own upload assets verified removed**, removed test PDFs/private configuration, and stopped ports 4153/5183/5184. No shared upload directory was recursively deleted. Existing application servers were not stopped.

This is focused C3 acceptance, not M6 workshop completion. FB-20–FB-25 remain outside this slice, and FB-11 M6 remains a mismatch.

# Inspection V2F F2 verification results

Verified on 2026-12-03 on branch `codex/inspection-v2f-f2`, starting from `e48af21` (F1 `9eb7aad` plus the FB-24 plan). The independent review led to two Admin-only fixes. Every API result below comes from the final API code. The Admin full suite was rerun after those fixes.

## Full API comparison

One run, on a fresh disposable loopback PostgreSQL database, serial, with per-file process isolation. It was compared with the corrected comparator (`docs/qa/inspection-v2f-f1/compare-full-api-results.mjs`) against the recorded baseline artifact `inspection-v2e-e3-api-post-final.xml`, whose 81-failure set is the authoritative one. A fresh `9eb7aad` baseline was not rerun: F1's final tree differs from that artifact only in tests, and its two new failures were fixed and rerun in F1.

| Tree | Tests | Passed | Failed | Failure-set SHA-256 |
| --- | ---: | ---: | ---: | --- |
| Baseline (recorded) | 1303 | 1222 | 81 | `6d3d2f67…57de8d6` |
| F2 final | 1342 | 1261 | 81 | `6d3d2f67…57de8d6` |

`newFailures = 0` and `baselineOnlyFailures = 0`, so the failure set is identical. The full comparison is in `full-api-comparison.json`.

## Targeted, frontend and static checks

- **F2 pure tests**: policy, trust predicate and read-model state, 9/9 (`m6-closure.f2.policy.test.ts`). With the F1 policy and E3 readiness suites: 28/28.
- **F2 PostgreSQL suite**: 9/9 (`m6-closure.f2.db.test.ts`). It covers:
  - the full lifecycle;
  - actor authorization;
  - send-to-DG replay;
  - stale v1, wrong pin, replay and conflicting asset;
  - readiness degradation;
  - six fault-injection points (signed document, asset link, attempt update, circuit, phase close, audit);
  - trust predicate and M7 failure cases, plus legacy M7;
  - races: competing returns, duplicate return, cancel vs return, M7 vs completion.

  The F1 PostgreSQL suite is 9/9 after its inbox expectations were updated.
- **Targeted regression** (courrier inbox, files, phase closure, certificates, site inspection, PAC, result evidence): 424 tests. All 25 failures are baseline-known fixture failures, except one `applicant-view` whitelist expectation, which was updated for the new `closureCourrier` key.
- **File-access policy unit tests**: 22/22, including new FB-24 applicant and Reception cases.
- **Admin full suite**: 641/641 (66 files), run after the review fixes with `--maxWorkers=2`. An earlier run with default parallelism showed timing flakes in files F2 does not touch; those files pass in isolation (156/156).
- **Portal full suite**: 232/232 (24 files).
- **Static checks**: workspace typecheck and build pass; the only warning is Vite's existing chunk-size warning. ESLint on every changed source and `git diff --check` are clean.
- **Migrations**: 28/28, no new migration. `drizzle-kit generate` reports no schema changes.

## Browser acceptance (real sessions, disposable PostgreSQL)

| Scenario | Result |
| --- | --- |
| A - zero FNC | The team deposits. Reception sends to DG from the Courriers inbox. Assistant DG records the signed scan. M6 closes, and `closed_at` equals `completed_at`. The applicant sees "Clôture en cours" before, then "Courrier de clôture signé" / "Phase clôturée" and downloads only the signed file; the official file is refused. The explicit M7 command succeeds, and no M7 existed before it. |
| B - two accepted PACs | Same flow: Assistant DG sends to DG and Reception records the return. M6 stays open and M7 is refused until the signed return. M7 is never created automatically. |
| C - readiness broken after deposit | Send to DG gets 409 `INSPECTION_M6_CLOSURE_NOT_READY`. The attempt is kept in `submitted`, M6 stays open and M7 is refused. |
| D - cancel and redeposit | A signed return against v1 gets 409 `INSPECTION_M6_CLOSURE_STALE`. v2 stays active and M6 open. |
| E - competing returns | Reception wins. The Assistant DG session gets 409 `INSPECTION_M6_CLOSURE_ALREADY_COMPLETED` and its inbox refreshes to the returned state. There is one signed document and one `PHASE_CLOSED`. |
| F - M7 trust | M7 is refused before the return and while the courrier is in signature. The explicit open succeeds after the return. |

Screenshots: `A-inbox-in-signature.png`, `A-portal-signed-courrier.png`, `A-admin-closed.png`, `E-competing-return-refreshed.png`. `cleanup.json` records that the database was dropped, 41 owned uploads and the private configuration were removed, and all processes stopped.

## Independent review

One read-only review found no blocker and no major issue. Resolved:

- **Admin retry**: retrying a signed return with the same file reuses the uploaded asset, so the server's exact-replay path is reachable and no orphan upload is left.
- **Admin 409 refresh**: it now applies only to FB-24 tasks; other courriers keep their modal for a correction.

Accepted as known limitations:

- Send-to-DG replay identity is read from the `PHASE_CLOSURE_SENT_TO_DG` audit row; there is no dedicated column, because the brief forbids a new migration.
- Every protected FB-24 file access revalidates the full trusted predicate, which re-parses both PDFs.
- A non-signature actor sending an invalid file gets the 400 file error before the 403 role error. Nothing leaks.
- If the signed file breaks, a completed FB-24 inbox task falls back to showing the official courrier. The dossier page shows the anomaly.

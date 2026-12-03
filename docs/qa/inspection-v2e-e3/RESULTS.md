# Inspection V2E E3 verification results

Verified on 2026-12-03 against baseline `baa48c69568893f55a6c4c4d8f3be86a04883ccf`. Every result below was produced after the final code change, which was the fix for the independent review's findings.

## Full API baseline comparison

Both trees ran on a fresh disposable loopback PostgreSQL database with the same `.env`, UTC session time, serial execution and per-file process isolation.

| Tree | Tests | Passed | Failed | Cancelled | Skipped | Todo |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline | 1286 | 1205 | 81 | 0 | 0 | 0 |
| E3 final | 1303 | 1222 | 81 | 0 | 0 | 0 |

There are no new failures and no baseline-only failures. Both failure sets hash to `c70d4e05a716b87b68c2e41c95b6ae9a14dfca577d49aaa2a8f0e661483ef480`, the same pre-existing fixture-failure set recorded for E2. The 17 extra tests are the E3 suites. Exact identities are in `full-api-comparison.json`.

## Focused, frontend and static checks

- E3 policy and PostgreSQL suites: 17/17.
- Phase-closure DB suite run alone: 27/27, on both the baseline and E3 trees.
- Admin full suite: 630/630 (64 files). Portal full suite: 231/231 (24 files).
- Workspace typecheck and build passed. The only build warning is Vite's existing chunk-size warning.
- ESLint on the affected sources and `git diff --check` are clean.
- Migrations: 27/27 committed, and the replay/drift check generated no new migration.

## Browser acceptance (real sessions, disposable PostgreSQL)

| Scenario | Result |
| --- | --- |
| A - zero FNC | Readiness 0/0, ready for the closure workflow. "Aucun PAC requis" is shown, there is no Portal PAC UI and M6 stays open. M7 is refused with `M6_NOT_CLOSED`. |
| B - 1 accepted, 1 submitted | 1/2, not ready, with blocker `pac_awaiting_review:<fnc2>`. M6 stays open and M7 is refused. |
| C - 2/2 accepted | "Tous les PAC sont acceptés" and "Prêt pour le circuit de clôture" are shown. No closure circuit exists, there is no closure or delivery action, M6 stays open and M7 is refused. |
| D - generic and historical closure | Starting a closure on the ready dossier C is refused (409 `INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED`), and no circuit is created. Recording the return of a seeded in-signature circuit is refused the same way: the circuit stays unchanged and M6 stays open. |
| E - M7 bypass | A managed M6 closed as a seeded anomaly gets 409 `INSPECTION_M7_TRUSTED_M6_CLOSURE_REQUIRED`, and no M7 is created. A legacy, non-managed dossier still opens M7 (201). |
| F - broken accepted PAC | v1 is marked accepted as a fixture, and the accepted v2 PDF is deleted. Readiness is 0/1 with `pac_document_invalid:<fnc>`, not ready: there is no fallback to v1. |

Screenshots: `A-zero-fnc-ready.png`, `B-incomplete-pac-set.png`, `C-all-pacs-accepted-m6-open.png`, `F-broken-accepted-pac.png`. The PAC panel crops are `B-pac-panel-incomplete.png`, `C-pac-panel-ready.png` and `F-pac-panel-broken.png`; the page scrolls inside a container, so full-page captures stop above the panel. `cleanup.json` records that the database was dropped, the 35 owned uploads and the private configuration were removed, and all processes stopped.

## Independent review

One read-only review found no blocker or major issue. It raised two minor findings, both fixed before the final verification:

1. Managed M6 could receive `INSPECTION_M6_CLOSURE_NOT_READY`, which implied the generic courrier would work once ready. A managed M6 now always receives `INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED`.
2. The guards computed full readiness, including PDF file checks, under the M6 row lock without using the result. The guards now lock only the request (share) and the M6 phase (update). The full lock chain plus readiness evaluation remains `lockM6ClosureWorkflowReadiness` for FB-24, and a DB test exercises it.

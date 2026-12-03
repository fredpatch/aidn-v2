# Inspection V2F F1 verification results

Verified on 2026-12-03 against baseline `9c36128`. Every product-code result below was produced after the final product change, which was the fix for the independent review's findings.

## Full API comparison

The F1 tree ran once on a fresh disposable loopback PostgreSQL database, with serial execution and per-file process isolation. The baseline was not rerun: the recorded E3 final run used exactly `9c36128` in the same mode.

| Tree | Tests | Passed | Failed |
| --- | ---: | ---: | ---: |
| Baseline `9c36128` (recorded E3 final run) | 1303 | 1222 | 81 |
| F1 | 1322 | 1239 | 83 |

The corrected comparator (see README) found no baseline-only failures and two new failures. Both were F1 test-inventory updates, not product defects:

1. `dossier-open.routes.test.ts` › "are all known": the three new write routes had to be registered with their closed-dossier justification.
2. `inspection-queue.db.test.ts` › "bounded batch of queries": F1 adds exactly three constant queries (attempts, circuits, official documents). The budget went from 19 to 22. The real invariants still hold: the query count is identical as missions grow and for SU.

After those test-only fixes, plus a new DB assertion proving the `DOSSIER_CLOSED` refusal, the affected files were rerun: 20/20, covering `m6-closure.db`, `inspection-queue.db` and `dossier-open.routes`. Product code is byte-identical to the full run. With the corrected parser, the baseline failure-set SHA-256 is `6d3d2f678681e304dbba113820541114ebcec24ded053728adce81cdb57de8d6`. The E2/E3 hash `c70d4e05…f480` was computed with the old parser over the same 81 failures.

## Targeted, frontend and static checks

- F1 policy unit tests 10/10. F1 PostgreSQL suite 9/9, with E3 suites included in the run: 36/36 including E3, plus the final rerun above.
- Admin full suite: 638/638 (65 files). Portal full suite: 231/231 (24 files).
- Workspace typecheck and build passed. The only build warning is Vite's existing chunk-size warning.
- ESLint on all affected sources and `git diff --check` are clean.
- Migrations: 28/28 committed. Every disposable test database replayed migration 0027. The drift check generated no new migration.

## Browser acceptance (real sessions, disposable PostgreSQL)

| Scenario | Result |
| --- | --- |
| A - zero FNC | Final-team deposit creates one attempt and a `submitted` circuit. The DG inbox lists it, labelled M6, with no action. M6 stays open and M7 gets 409 `M6_NOT_CLOSED`. The applicant cannot download the courrier, and an applicant deposit gets 401. |
| B - two accepted PACs | The second (non-primary) team member deposits; one attempt. |
| C - PAC submitted | No deposit control. A direct HTTP deposit gets 409 `INSPECTION_M6_CLOSURE_NOT_READY`. No attempt and no circuit are written. |
| D - cancel and redeposit | The reasoned cancellation keeps v1 current in its own owner, and its circuit is `cancelled`. v2 is the only active attempt. |
| E - pre-E3 generic circuit | Deposit is blocked. The audited recovery (`managedRecovery: true`) runs, then deposit succeeds on a new circuit. |

Screenshots: `A-zero-fnc-deposited.png`, `C-not-ready.png`, `D-cancel-redeposit.png`, and the section crops `A-closure-section-awaiting.png`, `C-closure-section-not-ready.png` and `D-closure-section-history.png`. `cleanup.json` records that the database was dropped, 31 owned uploads and the private configuration were removed, and all processes stopped.

## Independent review

One read-only review found no blocker. Resolved:

- **Cross-phase wiring:** composite FKs `(closure_circuit_id, phase_id)` and `(result_package_id, phase_id)` are now in migration 0027. Their referenced unique indexes were ordered before the FKs by hand.
- **Reception access:** an FB-24 circuit no longer widens Reception/Assistant DG access to generic `phase_closure_document` files.
- **Inbox:** FB-24 inbox tasks are visible but inactive, with no action, until F2 routes them. The generic actions would always return 409.
- **Queue performance:** the queue validates only the active attempt's PDF, not the cancelled history.
- **Admin:** the file input is reset, so the same file can be retried after a failed deposit.

Left as is (cosmetic): an exact deposit replay answers 201, and the defensive `INSPECTION_M6_CLOSURE_DOCUMENT_CONFLICT` path is unreachable, because `claimUploadAsset` already refuses linked assets with 409.

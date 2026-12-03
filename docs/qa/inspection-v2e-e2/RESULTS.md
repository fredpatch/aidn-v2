# Inspection V2E E2 verification results

Verified on 2026-12-03 against baseline `15493797a72829724324f852bd837eaf5b48392e`.

## Full API baseline comparison

Both suites used a fresh disposable loopback PostgreSQL database, the same local environment settings, UTC PostgreSQL time, serial execution, and the same Node test reporter configuration.

| Tree | Tests | Passed | Failed | Cancelled | Skipped | Todo |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline | 1276 | 1195 | 81 | 0 | 0 | 0 |
| E2 final | 1286 | 1205 | 81 | 0 | 0 | 0 |

The 81 normalized failing test identities are identical in both trees (`newFailures: 0`, `baselineOnlyFailures: 0`). Their sorted-set SHA-256 is `c70d4e05a716b87b68c2e41c95b6ae9a14dfca577d49aaa2a8f0e661483ef480`. These are pre-existing fixture failures, not new E2 failures. Exact identities and totals are retained in `full-api-comparison.json`; the ignored raw JUnit artifacts were `inspection-v2e-e2-api-baseline.xml` and `inspection-v2e-e2-api-post-final.xml`.

## Focused and browser verification

- PAC policy plus disposable PostgreSQL transaction suite: 16/16 passed after the review fixes, including the strengthened review-versus-resubmission race.
- Admin focused review component suite: 14/14 passed.
- Admin full suite: 625/625 passed.
- Portal full suite: 231/231 passed.
- Browser A–E: all passed on a fresh disposable environment. Scenario E used the visible stale Admin modal, observed one review POST returning 409, displayed the conflict, refreshed to the accepted authoritative state without navigation, and recorded one audit row.
- Database migration committed-state check: 27/27 migrations present. Replay/drift check: 27 before and after, with no schema change.

The browser environment reported `CLEANED`: it dropped its database and removed owned uploads, temporary PDFs, private configuration, and local processes. The generated runtime directory was then removed.

## Independent review resolution

One independent read-only review found no production-code defects and three verification gaps. The race test now rejects unrelated resubmission failures, browser scenario E now exercises the actual stale UI/cache path, and the full API comparison now has a reproducible runner, comparator, exact retained results, and documented same-settings procedure.

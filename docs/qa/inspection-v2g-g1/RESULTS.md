# Inspection V2G G1 verification results

Verified on 2026-12-04 on branch `codex/inspection-v2f-f2`, from `cbdefc4` (F2). G1 is API only: Cellule Inspection (`r3_agent`) read-only oversight for FB-25. No migration (28/28, `drizzle-kit generate` reports no schema change).

## Full API comparison

One run on the final code (after the review fixes), on a fresh disposable loopback PostgreSQL database, serial, with per-file process isolation (`docs/qa/inspection-v2e-e3/run-full-api.mjs`). It was compared with the corrected comparator `docs/qa/inspection-v2f-f1/compare-full-api-results.mjs` against the post-F2 artifact `inspection-v2f-f2-api-final.xml`.

| Tree | Tests | Passed | Failed | Failure-set SHA-256 |
| --- | ---: | ---: | ---: | --- |
| F2 final (baseline) | 1342 | 1261 | 81 | `6d3d2f67…57de8d6` |
| G1 final | 1365 | 1284 | 81 | `6d3d2f67…57de8d6` |

`newFailures = 0` and `baselineOnlyFailures = 0`. Details are in `full-api-comparison.json`.

## Targeted checks

- **Oversight pure tests** (`oversight.policy.test.ts`): authority, every stage and its precedence, payment milestone, PAC aggregate, counts and ordering.
- **Oversight PostgreSQL + HTTP suite** (`oversight.db.test.ts`), 10/10:
  - database-backed authority (inactive account, revoked role, other roles);
  - every M6 dossier listed with server stages, and no dossier without M6;
  - whitelist with no ids, codes, Finance or contact data;
  - 13 statements whatever the volume, with no file-system access in list mode;
  - audiences;
  - drill-down bundle;
  - file matrix;
  - grant revocation after the role is removed;
  - `GET /oversight` authorization;
  - 26 mutation attempts refused with no state or audit change;
  - the legacy exception.
- **After the review fixes**: 123/123 across the oversight, file-access, D2 access, applicant-view, F1/F2 closure, inspection queue, legacy held and activity-label suites.
- **Two expectations updated for the approved FB-25 rule**: CI now reads current D2 evidence and the active official FB-24 courrier, from its live database role.
- **Static checks**: workspace typecheck, shared and API builds, ESLint on the changed sources and `git diff --check` are clean.

## Review

One independent read-only review found no blocker or major issue. Fixed:

- **Activity labels**: the M6 activity labels live in an oversight-only map, so dashboard feeds are unchanged.
- **Legacy exception**: it re-reads the role from the database instead of trusting the JWT.
- **Stages**: a completed result with every PAC accepted but blocked from closure is shown as `anomaly`, not `performed`. A validated payment without a live visit is not `awaiting_payment`. No-show and cancelled visits do not count as scheduled.

Known limitations:

- **List and drill-down can disagree**: the list uses database facts only, while the drill-down and file reads re-validate files on disk, so a missing file can show differently in each.
- **Activity actor names**: activity names every actor except Finance on payment events.
- **Download links**: `fileUrl` is the download address and contains the asset number.
- **Route gate**: the `/oversight` route gate also reads the JWT, so a newly granted role needs a new login.
- **Legacy bundle**: the legacy `other` bundle still lists payment file links that the agent can no longer open.

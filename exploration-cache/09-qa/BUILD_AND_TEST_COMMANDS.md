# Build and test commands

## PRELIM-FIX-POST-WORKSHOP (2026-11-13)

Fresh full API1070/1070,221 suites,zero skips on disposable migrated PostgreSQL;
Admin547/547 and Portal203/203 (2workers). All touched workspace typechecks/builds,
targeted TypeScript/TSX ESLint and diff check pass. API DBs removed. First Admin
run exposed old keyboard test expecting opening as agent; fixture now supervisor
and explicit agent negative case added. No migration, new manual/browser acceptance
claim or Formal change. Exact commands and retest map:
`docs/technical/prelim-fix-post-workshop.md`. T028 remains manual.

## FORMAL-V2B2 policy verification (2026-11-11)

Final API1067/1067,221 suites,0 skipped/failed/cancelled, serial Node24 test run
on new migrated disposable loopback PostgreSQL; removed afterward. Admin529/529,
Portal201/201 (both2workers); all three typechecks/builds pass. Targeted API/shared
ESLint and diff checks pass. Migrations0017/18 approved explicitly, fresh replay
only; snapshots validated by generator reporting no schema changes. Detailed
commands, targeted regressions, first-run route-inventory failure and deployment
limits: `docs/technical/formal-v2b2.md` section19. No browser replay claim.

## FORMAL-V2B1 backend safeguards (2026-11-11)

Fresh final serial API suite1029/1029, 218 suites, zero skipped/failed/cancelled;
new migrated loopback disposable PostgreSQL, system parameters/user1 fixture,
database removed. API typecheck/build and targeted ESLint pass, diff check passes.
Focused inventory8/8 and physical DG7/7 include real read-only inspection,
ownership/current-file proof and app/DB clock-skew regression. Exact commands,
initial failures and scope: `docs/technical/formal-v2b1.md` section16.
No Admin/Portal source change or fresh browser/full-frontend verification claim.

## FORMAL-V2A audit verification (2026-11-11)

Focused existing suites only: Admin formal helpers + phase-closure UI38/38;
Portal phase wording + dossier actions33/33; API phase-closure, applicant guards,
courrier tasks, negotiation, signed report, file policy/context114/114, zero skips.
API ran serially on a new migrated loopback PostgreSQL DB with parameters and
fixture system user1, removed after testing. Initial absent-user FK failure was
resolved in the disposable fixture, without source changes. Commands and limits:
`docs/technical/formal-v2a-audit.md` section17. No new full-suite/build/E2E claim.

## PRELIM-V2D runtime delivery (2026-11-11)

Real Chrome/Puppeteer replay and screenshots: `docs/technical/prelim-v2d.md`,
`docs/qa/prelim-v2d/`. Final suites: Admin529/529, Portal201/201, API994/994;
zero skips. Admin/Portal test runs use `--maxWorkers=2 --minWorkers=2`, retaining
assertions/timeouts. API uses `--test-concurrency=1` on a separate disposable DB.
All three typechecks/builds and targeted ESLint pass. Runtime and verification
DBs were removed after evidence capture. No unit suite substitutes for the
runtime results recorded in this delivery.

Verified against package scripts: 2026-11-10. Run from repository root unless
specified. Commands below are a reproducible checklist, not test results.
PRELIM-V2B execution results are recorded in `docs/technical/prelim-v2b.md`.
PRELIM-V2C Portal/API results belong to `docs/technical/prelim-v2c.md`;
verification remains pending until that report records actual output.

Portal commands for PRELIM-V2C:

```powershell
npm run typecheck --workspace=apps/portal
npm test --workspace=apps/portal
npm run build --workspace=apps/portal
```

```powershell
npm run typecheck --workspace=apps/admin
npm run test --workspace=apps/admin
npm run build --workspace=apps/admin
```

Shared packages expose typecheck/build but no test script:

```powershell
npm run typecheck --workspace=packages/shared
npm run build --workspace=packages/shared
```

When the API contract changes, also run:

```powershell
npm run typecheck --workspace=apps/api
npm run test --workspace=apps/api
npm run build --workspace=apps/api
```

For the full serial API verification required by PRELIM-V2C, run from `apps/api`
with a disposable, migrated PostgreSQL database configured for the DB tests:

```powershell
node --import tsx --test --test-concurrency=1 "src/**/*.test.ts"
```

Admin uses Vitest and Testing Library. To run a particular behavior test, pass
its actual path to the workspace test script after `--`. API uses Node's test
runner through `tsx`; PostgreSQL-dependent tests need a disposable migrated
database and may skip without their configured database. A skipped DB test does
not verify backend behavior. Inspect the suite output for exact pass/skip counts.
Use the API test harness described by existing DB tests; do not reset an existing
development or staging database to run integration tests.

Target ESLint to changed source paths from root, for example:

```powershell
npx eslint apps/admin/src/pages/phases/PreliminaryPhasePage.tsx apps/admin/src/pages/phases/preliminary apps/admin/src/lib/api/preliminary-workflow.api.ts apps/admin/src/lib/api/preliminary-workflow.types.ts apps/api/src/modules/preliminary-workflow --ext .ts,.tsx
git -c core.safecrlf=false diff --check --ignore-submodules=all
```

Adjust the path list to files actually delivered. `npm run lint` runs the broader
repository ESLint scope. Neither Admin nor API has a workspace `lint` script.
Admin and Portal builds run `tsc -b && vite build`; API/shared builds use TypeScript.

For PRELIM-V2C, target ESLint to the actual touched Portal and API files. Do not
lint only Admin paths from the example above. Portal also has no workspace lint
script. No test, typecheck, lint or build result is implied by listing a command.

## PRELIM-V2C behavior and security coverage

Observed delivery: Portal 197/197 (21 files), API serial 993/993 (215 suites),
no skips. Portal/API typechecks/builds pass; targeted ESLint has zero warnings
and errors. Full commands, build warning and manual-replay limit are recorded
in `docs/technical/prelim-v2c.md`.

- Distinct orientation/final meeting, prominent current meeting and read-only history.
- Independent confirmation/counter-proposal backend permissions.
- Permitted final orientation CR, explicit signed-return capability and no final
  meeting signed return; on-site signature and closed M3 remain covered.
- Form download and backend-authorized declaration submission, then simple ANAC
  processing with no internal CI/DG/legal/team evidence.
- Closure in progress versus closed; no mutation controls on closed M3.
- Loading/retry, backend refetch after commands and external next-action links.
- Authenticated applicant HTTP projection excludes sensitive internal fields,
  including the formerly returned declaration circuit; ownership remains enforced.

Keep Formal M4 regressions when shared meeting panels change. Assertions should
drive externally supplied capabilities rather than recreate backend progression.

## PRELIM-V2B behavior coverage

- Read-model header, French stage/next-action/owner, loading and error states.
- Distinct orientation and final meeting; prepared/signed/final CR evidence and
  capability-controlled final-report action, including on-site signature.
- Current/invalid proposal document, CI confirmation/freeze, explicit second-DG
  availability, and historical DN recovery only when permitted.
- Legal Decision read-only for DN; distinct proposed/official teams and numbers.
- Backend-authorized final meeting availability and server readiness/blocker;
  absence/cancellation remain distinct from held.
- Closed M3 has no mutation controls; successful commands refetch the workflow.

Tests should drive supplied backend flags and rendered behavior. Do not rebuild
backend progression predicates inside React tests to manufacture expected state.

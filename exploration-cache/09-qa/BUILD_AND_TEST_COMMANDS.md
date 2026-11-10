# Build and test commands

Verified against package scripts: 2026-11-10. Run from repository root unless
specified. Commands below are a reproducible checklist, not test results.
PRELIM-V2B execution results are recorded in `docs/technical/prelim-v2b.md`.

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
git diff --check
```

Adjust the path list to files actually delivered. `npm run lint` runs the broader
repository ESLint scope. Neither Admin nor API has a workspace `lint` script.
Admin build runs `tsc -b && vite build`; API/shared builds use TypeScript.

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

# Inspection V2E E3 verification harness

E3 adds the server-derived aggregate PAC readiness and the managed M6/M7 guards. Readiness means only that the dossier may enter the future FB-24 closure workflow: it never closes M6, never creates a closure circuit and never opens M7.

## Browser acceptance

1. Run `node docs/qa/inspection-v2e-e3/environment.mjs` and wait for `READY`. It reuses the D3 environment with the `e3` variant, which seeds six disposable dossiers (A to F).
2. From the repository root, run `node docs/qa/inspection-v2e-e3/browser-recipe.mjs`.
3. Create `.superpowers/inspection-e3/browser-stop` to stop the services and trigger cleanup.

The environment refuses non-loopback PostgreSQL and drops its own database. It also deletes the upload files it owns and removes its private configuration. Scenarios E and F seed their anomalies (a closed managed M6, a historical accepted v1, a deleted PAC file) in that disposable database only.

## Full API baseline comparison

`run-full-api.mjs` runs `apps/api` tests serially against a fresh disposable database. Each test file gets its own process (`--test-isolation=process`), and the run writes two reports: JUnit for the comparator and a live `spec` progress log.

Under E2's single-process mode (`--test-isolation=none`), the suite hung twice with no CPU use and no database activity. Several test files end the shared application pool in their teardown, and later files waited on it. Per-file processes remove that hang. The comparison used the same isolation mode for both trees.

```powershell
git worktree add --detach ..\aidn-v2.worktrees\e3-baseline baa48c69568893f55a6c4c4d8f3be86a04883ccf
Copy-Item apps\api\.env ..\aidn-v2.worktrees\e3-baseline\apps\api\.env
npm ci --prefix ..\aidn-v2.worktrees\e3-baseline
node docs/qa/inspection-v2e-e3/run-full-api.mjs --source ..\aidn-v2.worktrees\e3-baseline --output .superpowers/sdd/inspection-v2e-e3-api-baseline.xml
node docs/qa/inspection-v2e-e3/run-full-api.mjs --source . --output .superpowers/sdd/inspection-v2e-e3-api-post-final.xml
node docs/qa/inspection-v2e-e3/compare-full-api-results.mjs .superpowers/sdd/inspection-v2e-e3-api-baseline.xml .superpowers/sdd/inspection-v2e-e3-api-post-final.xml docs/qa/inspection-v2e-e3/full-api-comparison.json
```

`run-db-tests.mjs` runs selected API test files against one disposable database, again with per-file processes. With no arguments it runs the two E3 suites.

# Inspection V2E E2 browser acceptance

This disposable harness validates final-team PAC review with real PostgreSQL, API, Admin, Portal, sessions, and PDF files.

1. Start `node docs/qa/inspection-v2e-e2/environment.mjs` and wait for `READY`.
2. Run `node docs/qa/inspection-v2e-e2/browser-recipe.mjs` from the repository root.
3. Create `.superpowers/inspection-e2/browser-stop` to stop services and trigger cleanup.

The private database URL and credentials live only under ignored `.superpowers/inspection-e2` runtime state. The environment refuses non-loopback PostgreSQL, uses fixed QA ports, deletes owned upload files, drops the disposable database, and removes its private configuration.

Scenarios A–E cover acceptance, revision/resubmission, independent multi-FNC states, authorization, and first-writer-wins stale concurrency. E2 deliberately leaves M6 open, M7 absent, result packages frozen, and aggregate E3 readiness unimplemented.

## Full API baseline comparison

Use the same Node version, dependency lockfile, loopback PostgreSQL server, `apps/api/.env` values, serial concurrency, UTC timezone, and disposable-database runner for both trees. The runner refuses non-loopback PostgreSQL and always drops the database it creates.

```powershell
git worktree add ..\aidn-v2-e2-baseline 15493797a72829724324f852bd837eaf5b48392e
Copy-Item apps\api\.env ..\aidn-v2-e2-baseline\apps\api\.env
npm ci --prefix ..\aidn-v2-e2-baseline
node docs/qa/inspection-v2e-e2/run-full-api.mjs --source ..\aidn-v2-e2-baseline --output .superpowers/sdd/inspection-v2e-e2-api-baseline.xml
node docs/qa/inspection-v2e-e2/run-full-api.mjs --source . --output .superpowers/sdd/inspection-v2e-e2-api-post-final.xml
node docs/qa/inspection-v2e-e2/compare-full-api-results.mjs .superpowers/sdd/inspection-v2e-e2-api-baseline.xml .superpowers/sdd/inspection-v2e-e2-api-post-final.xml docs/qa/inspection-v2e-e2/full-api-comparison.json
```

Both full-suite commands are expected to exit nonzero while the repository's known fixture failures remain; the comparison command is the regression gate. The retained comparison records exact totals, the normalized failure identities and their SHA-256, and fails if either tree has a failure the other does not.

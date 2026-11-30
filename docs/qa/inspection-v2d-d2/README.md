# INSPECTION-V2D-D2 browser acceptance

Run on 30 November 2026 with real authenticated Admin and Portal sessions, headless Chrome, real HTTP upload/business/file-grant routes, and a PostgreSQL database named `inspection_d2_browser_<timestamp>` created solely for this acceptance.

## Results

All five checks passed:

1. A valid supervision report with zero FNC derives `result_evidence_ready_for_closure_cr`; no dummy FNC exists.
2. FNC A and FNC B have distinct identities, owner contexts, document versions, assets, storage keys and PDFs.
3. FNC C initially shows the exact `PDF individuel manquant` blocker; attaching its own PDF removes it.
4. Final-team membership alone grants mutation. Nonmember DN and SU retain their established internal read audience but cannot mutate; CI, Finance and applicant receive no D2 result projection or file grant.
5. `completed_at` and `closed_at` remain null, M6 remains open, M7 remains absent, and no legacy `site_inspections` verdict is created.

Screenshots:

- `A-zero-fnc-ready.png`
- `B-two-independent-fncs.png`
- `C-incomplete-fnc-blocker.png`
- `C-complete-after-own-pdf.png`

Machine-readable details are in `browser-results.json`; exact database/process/upload cleanup and the independent absence check are in `cleanup.json`.

## Reproduction

From the repository root:

```powershell
node docs/qa/inspection-v2d-d2/environment.mjs
node docs/qa/inspection-v2d-d2/browser-recipe.mjs
node docs/qa/inspection-v2d-d2/cleanup-recipe.mjs
```

The environment process remains active after printing `READY` until the cleanup recipe writes its exact stop marker. Safety checks require loopback PostgreSQL and the exact disposable database-name pattern. The demonstration database is never migrated or modified.

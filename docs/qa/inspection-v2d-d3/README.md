# INSPECTION-V2D-D3 browser acceptance

This evidence set uses real authenticated Admin and Portal sessions, real PDF uploads, protected file grants, headless Chrome, and a PostgreSQL database named `inspection_d3_browser_<timestamp>` created only for this acceptance.

The five scenarios cover zero-FNC completion, two independent FNCs, an incomplete FNC blocker followed by atomic completion, a stale prepared-CR replacement racing signed finalization, and post-completion freeze/security/M6-M7 invariants.

Machine-readable results are in `browser-results.json`. Screenshots capture the significant Admin and Portal states. `cleanup.json` records exact database, process, port, upload and private-configuration cleanup.

Run from the repository root:

```powershell
node docs/qa/inspection-v2d-d3/environment.mjs
node docs/qa/inspection-v2d-d3/browser-recipe.mjs
node docs/qa/inspection-v2d-d3/cleanup-recipe.mjs
```

The environment waits after printing `READY`; the cleanup recipe supplies its exact stop marker. It rejects non-loopback PostgreSQL and never migrates or modifies the demonstration database.

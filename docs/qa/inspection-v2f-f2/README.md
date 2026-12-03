# Inspection V2F F2 verification harness

F2 completes FB-24 (Model B). Reception, Assistant DG or SU sends a trusted F1 attempt to the DG circuit from the Courriers inbox. The DG signs outside AIDN. A signature-circuit actor then records the signed return, pinned to the exact official courrier version. One transaction rechecks readiness, pins the signed PDF in its own owner, completes the attempt, closes the circuit and closes M6 at the same instant. A managed M7 then opens only by explicit command and only on the trusted closure provenance.

## Browser acceptance

1. Run `node docs/qa/inspection-v2f-f2/environment.mjs` and wait for `READY`. It reuses the D3 environment with the `f2` variant, which adds a Reception user and an Assistant DG user who are not on any final team.
2. From the repository root, run `node docs/qa/inspection-v2f-f2/browser-recipe.mjs`.
3. Create `.superpowers/inspection-f2/browser-stop` to stop the services and trigger cleanup.

Scenario C deletes an accepted PAC file and only touches the disposable uploads. In the Portal, a closed phase is a collapsed "Étapes clôturées" row, so the recipe expands it before reading the signed courrier.

## Full API comparison

Run the full API suite with `docs/qa/inspection-v2e-e3/run-full-api.mjs` (per-file process isolation, serial, disposable database). Compare it against the recorded baseline with the corrected comparator, `docs/qa/inspection-v2f-f1/compare-full-api-results.mjs`.

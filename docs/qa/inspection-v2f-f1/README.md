# Inspection V2F F1 verification harness

F1 adds the trusted foundation of FB-24 (Model B). The final dossier team deposits the official M6 closure courrier. The deposit creates one `inspection_m6_closures` attempt and one DG circuit in state `submitted`. Two other commands exist: a reasoned cancellation of an unsigned attempt, and a narrow audited cancellation of a pre-E3 unsigned generic M6 circuit. F1 never closes M6, never opens M7 and never publishes the unsigned courrier.

## Browser acceptance

1. Run `node docs/qa/inspection-v2f-f1/environment.mjs` and wait for `READY`. It reuses the D3 environment with the `f1` variant.
2. From the repository root, run `node docs/qa/inspection-v2f-f1/browser-recipe.mjs`.
3. Create `.superpowers/inspection-f1/browser-stop` to stop the services and trigger cleanup.

Scenario E seeds a pre-E3 generic circuit in the disposable database only.

## Full API comparison

Run the full API suite with `docs/qa/inspection-v2e-e3/run-full-api.mjs` (per-file process isolation, serial, disposable database, JUnit plus a live progress log). Compare against the recorded E3 final run of baseline `9c36128` using `compare-full-api-results.mjs` in this folder.

This comparator fixes a parsing defect in the E2 and E3 copies. JUnit attribute values may contain `>`, and a self-closing `<testcase/>` is a passing test. The old pattern let such a tag absorb the next test's `<failure>`, so a failure could be attributed to the wrong test. Failure counts were unaffected; only the failure identities were. Use this copy from now on.

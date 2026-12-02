# INSPECTION-V2A — audit only

25 November 2026. Baseline `4926104144c5050402784e2c811afc4019e33586`.
Authoritative report: `docs/technical/inspection-v2a-audit.md`.
Replayed PostgreSQL catalog: `docs/qa/inspection-v2a/postgres-schema.json`.

Current M6: open after M5 closed → invoice/proof/Finance validation and DN visit
planning independently → assigned R3/CI held → scalar opinion → automatic M6
close, including adverse opinion → status-only M7 availability.

FB-15 MISMATCH; FB-16 PARTIAL; FB-17 NOT IMPLEMENTED; FB-18 MISMATCH;
FB-19 GREEN mechanics; FB-20 PARTIAL; FB-21/22/23 NOT IMPLEMENTED;
FB-24/25 MISMATCH. M6-specific transversal FB-11: MISMATCH.

No audit-plan confirmation, validated result package, individual FNC/PAC,
closure-meeting CR, signed M6 closure or distinct read-only CI role. Technical
r3_agent is intentionally labelled Agent CI and currently operates held/verdict.
Generic payment/storage/meetings/closure primitives are reusable with the
extensions detailed in the report. Old flow is not target authority.

Fresh baseline: API1131/1131 (226 suites, no skips), Admin579/579,
Portal214/214 =1924. Workspace typecheck passed. Build/browser replay not run.
All migrations replayed only on a disposable PostgreSQL DB, catalog inspected,
DB removed. No app/schema/migration/test fixes or user DB writes. Existing demo
dossier/assets and dirty reference submodule preserved. No implementation begun.

Next: review audit and resolve R3/CI allocation, PAC/FNC decisions, result owners,
plan revision semantics and historical policy before separate implementation.

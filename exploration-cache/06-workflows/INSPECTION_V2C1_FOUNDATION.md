# INSPECTION-V2C1 — backend foundation

25 November 2026. Baseline4926104144c5050402784e2c811afc4019e33586.
Report: docs/technical/inspection-v2c1.md.
Branch codex/inspection-v2c1; dedicated local commit only, no push/merge.

One inspection_audit_plans row per transmitted externally validated PDF;
0022 adds that table/constraints and document_owner_type inspection_audit_plan.
No header/draft/publication/CI validation. New uploads are pending_response;
historical applicant response fields survive superseded_at changes.

POST /api/site-inspection/phases/:phaseId/audit-plans: DN/SU only, payment-root
transaction, exact expectedCurrentPlanId, real pinned PDF evidence, atomic
version/supersession/audits. Frozen after financial progression; closed M6,
M7-open or conflicting existing visit refused without alteration/recovery.

DN current+history; owner applicant current-only whitelist. Native plan grants
recheck signed subject/current audience so old applicant links fail after V2.
New owner protected from generic trash/relink including stale SU preflight.
Existing M6 schedule/reschedule paths refuse independent managed-plan edits.

C1 ONLY: no applicant response action, Finance gate/queue change, created visit,
Admin/Portal final UI, FB20–25 rework or user database migration. Existing demo
seeder/artifacts and dirty reference submodule preserved/excluded.

Fresh final API1159/1159 (232 suites, zero skips), Admin579/579, Portal214/214:
1952 tests. Workspace typecheck/build, scoped ESLint, diff checks, fresh
disposable PostgreSQL replay and Drizzle no-drift all pass. Independent review
found no material issue. First full run only needed guarded-route inventory
update, proven by closed-dossier HTTP matrix; final full rerun green.

Next: C2 only when requested, then C3 UI/acceptance. 0022 must be applied to
intended environment before M6 plan retest; no automatic demo migration.

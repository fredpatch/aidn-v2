# INSPECTION-V2D-D1 — Execution and final-team authority

26 November 2026. Baseline49c1422622e27b4a93b2e002f6b09f283edc3ac1 (C3).
Branch codex/inspection-v2d-d1. Report docs/technical/inspection-v2d-d1.md;
real Chrome evidence docs/qa/inspection-v2d-d1/README.md.

Final persisted dossier_teams/dossier_team_members + active account determine
managed execution authorization. Roles DN/R3/CI/SU and primary calendar reference
do not grant that right alone. Any active final member, including non-primary,
can execute when the exact confirmed current PDF/owner/visit/payment and open
M6/dossier/no-M7 predicates permit it. New-plan reference selection now uses
active final members; historical confirmed/invoiced references are unchanged.

Migration0023 adds only inspection_result_packages and composite context keys.
No FNC table or document owners. performed_at = occurrence (optional client ISO,
default server time); created_at = server recording. scheduled→held, package and
SITE_VISIT_HELD commit atomically. Exact replay preserves dates/actor/evidence;
different actor/time conflicts. Any plan history/package blocks legacy verdict.
M6 stays open, closed_at NULL, no M7; direct M7 attempt refuses M6_NOT_CLOSED.

Internal capability/read model and team queues consume the shared execution
decision. Minimal Admin modal pins IDs and optional date; authenticated inspection
routes defer real membership/read scope to server. No managed opinion action or
automatic closure. Applicant view does not expose internal actor/package IDs.

Final full-suite/tooling counts and review decisions live in the report. Actual
Chrome acceptance uses disposable fixtures, never demo dossier28. Schema replay
and test databases are disposable; no demo migration, backfill or recovery.

FB16–19 retained. FB20 execution is the D1 boundary; FB21 foundation only. No
supervision/FNC/CR commands, completeness, publication/freeze, PAC/FNC decisions,
M6 signed closure or FB25 pilotage. completed_at remains reserved NULL.
Future invariant now confirmed: one FNC = one identity = one separate PDF.
No push/merge/amend; one dedicated local commit. Stop after D1.

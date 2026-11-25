# INSPECTION-V2C3 — UI and browser acceptance

25 November 2026. Baseline `91c30af754756ca77d63c551d4ed8d2f86e06ea3` (C2),
foundation C1 `60a17a088c522d4cd1911e868bf3660473d58415`.
Branch `codex/inspection-v2c3`. Report: `docs/technical/inspection-v2c3.md`.
Browser evidence: `docs/qa/inspection-v2c3/README.md` and `browser-results.json`.

DN uploads an externally validated PDF plus metadata, with immediate applicant
transmission. Current status and exact revision reason/history come from the
server. The applicant reads only the current plan and explicitly confirms or
requests revision with a mandatory reason and exact plan/document IDs. Existing
Finance queue and capabilities govern first invoicing; proof/review remain.
Stale applicant/Finance dialogs fail safely and refetch without silent retry.
Successful applicant response is retained from the authoritative POST projection
when a subsequent refresh fails, until a new current plan identity arrives.

Actual separate-session Chrome scenarios A/B/C cover confirmation/payment,
revision/V2/payment and obsolete Finance/applicant dialogs. Negative file/actor,
closed/M7, slot conflict and historical payment checks use disposable fixtures.
See the report and QA record for final totals and cleanup evidence.

Final API1179/Admin596/Portal227 =2002 passing tests. Workspace typecheck/build,
scoped lint/diff, disposable replay through0022 and no schema drift pass. Actual
Chrome A/B/C/security/slot/historical and final-code confirmation pass.
FB-16 GREEN; FB-17 GREEN; FB-18 GREEN; FB-19 GREEN.
FB-11 M6 remains MISMATCH; FB-20–25 remain pending/mismatch. No legacy automatic
closure correction, execution/FNC/PAC/closure-letter/CI redesign or M7 changes.
No backend/schema change or demonstration DB migration. Demo dossier28/assets,
original running services and unrelated untracked files remain preserved.
One dedicated local commit only; no push/merge/amend. Stop after C3.

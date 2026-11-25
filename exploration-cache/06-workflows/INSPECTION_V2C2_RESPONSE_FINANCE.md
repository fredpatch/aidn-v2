# INSPECTION-V2C2 — response and Finance gate

25 November 2026. Baseline60a17a088c522d4cd1911e868bf3660473d58415 (C1).
Report: docs/technical/inspection-v2c2.md. Branch codex/inspection-v2c2.

Existing schema0022 unchanged. Owner-only confirm/request-revision routes;
current exact physical PDF, immutable normalized response, atomic derived visit.
No DN override or negotiation. V2 retires only prior linked scheduled visit,
retains V1 response and resets current readiness until V2 response.

One first-invoice decision consumed in shared invoice transaction, Financequeue,
M6 read capability and cockpit. New current confirmation needed; Finance age
starts respondedAt. Existing invoice replacement/proof/review stays unchanged,
including planless historical invoice with missing optional upload timestamp.

Current-only Portal projection adds capabilities/own response; server action
respond_inspection_audit_plan pins plan/document IDs. No final UI or browser,
new schema, recovery engine, post-invoice replanning or FB20–25 rework.

Final API1179/1179 (234 suites, no skips), Admin579/579, Portal214/214 =1972.
Workspace typecheck/build, scoped ESLint/diff, fresh disposable replay through0022
and Drizzle no-drift pass. Independent initial/final-delta review clean.

Disposable PostgreSQL only; demo DB/assets and prior untracked documents
preserved. Stop after C2; C3 only on request. No push/merge.

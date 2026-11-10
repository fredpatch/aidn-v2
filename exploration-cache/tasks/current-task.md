# Current task — PRELIM-V2B

Session: 2026-11-10. Scope: Admin M3 workflow integration after TEAM-FOUNDATION-1,
LEGAL-DECISION-1 and PRELIM-V2A. Delivery includes one dedicated local commit,
without push or amend. Final commit SHA and exact verification results belong
to the delivery report, not this planning handoff.

## Current source of truth

- Active app: `apps/admin/src/pages/phases/PreliminaryPhasePage.tsx`, not the
  legacy `pages/dossiers` paths under the reference submodule.
- Primary read model: `GET /api/preliminary-workflow/requests/:requestId`.
- Foundations: `docs/technical/prelim-v2a.md`, `legal-decision-1.md`, and
  `team-foundation-1.md`.
- PRELIM-V2B delivery summary: `docs/technical/prelim-v2b.md`.
- Maps: `../03-frontend/ADMIN_APP_MAP.md`,
  `../06-workflows/PRELIM_V2B_ADMIN_WORKFLOW.md`.
- Verification commands: `../09-qa/BUILD_AND_TEST_COMMANDS.md`.

## Integration boundaries

Consume server stage, next action/owner, readiness and capabilities in seven
French operational sections. Reuse proposal editing, meeting negotiation,
prepared-upload and formal closure components. Keep orientation/final meeting,
prepared/signed/final CR, proposal/official team, and readiness/formal closure
distinct. DN reads legal evidence; Assistante DJ retains her dedicated upload
workspace. Closed M3 is read/download only.

A view-contract extension supplies readiness/blocker, action capabilities,
and evidence display data. No new backend business rules or migrations, Portal
redesign, CI role, certificate reconciliation, or later-phase V2 changes.

## Verification and remaining work

Verified: Admin 529/529 (56 files), API 992/992 (215 suites), no skips;
Admin/API typechecks and builds pass. Targeted ESLint: no errors, one pre-existing
warning. Diff check passes. Read the implementation summary for exact commands,
warnings and remaining limits. The disposable verification DB has been removed.
Role-based browser replay is useful after automated verification, especially
for closed historical dossiers, failed/replanned meetings, and external-file
availability. A Portal PRELIM-V2 slice remains separate work.

## Historical cache

`active-session/current-task.md` preserves previous session entries. Its older
K4/D3c and role-analytics notes are historical, not the current task. The old
`quick-ref.md` and `project/architecture.md` also contain stale implementation
claims; active source and the recent implementation summaries take precedence.
`docs/TASKS.md` remains the master backlog; this file is a session handoff.

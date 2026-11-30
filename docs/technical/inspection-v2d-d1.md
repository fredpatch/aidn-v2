# INSPECTION-V2D-D1 — Execution, final team and legacy verdict boundary

Implementation26 November 2026; final browser verification and delivery30 November 2026. D1 only. No D2/D3 result-document commands, FNC behavior, closure CR, completion/publication/freeze, PAC, M6 closure or CI pilotage.

## 1. Baseline

`49c1422622e27b4a93b2e002f6b09f283edc3ac1` (C3), following C1 `60a17a0` and C2 `91c30af`. Branch `codex/inspection-v2d-d1`. The existing dirty reference submodule, prior untracked planning/audit documents, demo seed and artifacts are excluded from this delivery.

## 2. Sources and files

Authority: D1 user attachment `a0039606-39c1-4e7a-a21b-f72a3d6dcf86/Pasted text.txt`, approved R1 design `docs/superpowers/plans/2026-11-26-inspection-v2d-r1-planning.md`, C1/C2/C3 reports and current workflow/task cache. Inspected dossier team/schema/finalization, M6 execution/route/read model, audit-plan/financial/physical-evidence policy, generic meetings status guard, request cockpit/discovery, Admin M6/inspection workspace and M7 opening.

Changed API areas: schema/migration0023; new final-team membership helper; execution policy/service/unit and DB/HTTP tests; primary-reference candidates and upload eligibility; M6 service/controller/route/types and applicant whitelist; shared errors; request cockpit batching/discovery and tests; bounded queue regressions. Shared operational contracts add an informational dossier-team owner and result_incomplete bucket. Admin changes cover the plan selector, execution card/dialog, M6 and queue integration, authenticated inspection routes, optional server-capability cockpit callout and tests. Portal application source is unchanged. Exact file inventory is in the dedicated commit.

## 3. Schema and migration

`0023_inspection_v2d_d1_execution.sql` creates **only inspection_result_packages**: id, phase_id, audit_plan_id, site_visit_id, performed_at, revision(default0), created_by_user_id, created_at and nullable completed_at. One package per phase/plan/visit; creator FK; nonnegative revision. Composite FK(plan,phase,visit) and FK(visit,phase) prevent crossed contexts, backed by two unique parent keys.

No FNC table, new document owners, validation fields, status enum, backfill or historical package creation. completed_at is reserved nullable schema only: D1 never writes it or implements a completeness/freeze predicate. Future invariant confirmed by this task: one FNC identity = one separate PDF; two FNCs require two independent records/PDFs. No FNC production rows or commands exist in D1.

The generated SQL originally placed composite FKs before their parent unique constraints. A failed disposable replay exposed that order; the migration now creates the unique keys first and replays successfully. No other meeting/CR constraint changed.

## 4. Final-team helper

`dossier-teams/dossier-team-membership.ts` reads final dossier_teams + dossier_team_members + users.active, independent of M3 status, proposal, CI/legal actor and role names. Exports single membership, batched request IDs and transaction-aware share locking. No read-side writes or M6-specific team table.

## 5. Operational authorization

For managed inspections, any active final-team member can record realization, including a non-primary member or a member whose role is reception. DN/R3/CI/SU roles and primary calendar assignment alone grant no execution authority. Staff authentication is followed by service-level membership and readiness checks; client roles are not the business predicate.

The old held contract remains for genuinely unmanaged dossiers, retaining R3/SU and exact assignment at the HTTP/service boundary. It cannot become a managed fallback. First-plan upload refuses an unlinked existing legacy visit, preventing a concurrent initial plan from silently adopting that visit. Existing verdict transactions also check managed evidence under the phase lock.

## 6. Primary-reference correction

`GET /api/site-inspection/requests/:requestId/primary-reference-candidates` returns active final-team members to the existing DN/SU plan-transmission audience. New upload rechecks that membership under locks. Admin label is **Référent du créneau**. Proposal-only/inactive/R3-only nonmembers are excluded; a selected reference receives no extra operational rights.

Existing confirmed/invoiced plans and old R3 reference IDs are not rewritten. The single site_visit calendar user, date and location must still match the exact plan. The real acting member need not equal that user. No team-wide slot reservation or post-invoice replanning.

## 7. Execution readiness

One batched `loadInspectionExecutionDecisions` and single-phase wrapper feed mutation, bundle, queue and cockpit. Guards: open dossier, open M6, no M7, validated M6 payment, one nonsuperseded plan confirmed by the actual owner, valid pinned physical PDF, exact site_visit in the same phase with matching primary/date/location, scheduled status, active final-team membership and no conflicting package. It never calls the awaiting_invoice-only first-invoice guard after payment.

## 8. Held contract

Existing `PATCH /api/site-inspection/site-visits/:meetingId/held` takes `{expectedPlanId, expectedDocumentVersionId, performedAt?}` for managed execution. IDs are positive integers, time is an explicit-offset ISO datetime, and unknown fields are refused. No actor/team/member/recordedAt/status/financial state from the client. No unpinned managed fallback.

## 9. Optional occurrence date

Supplied performedAt is normalized and persisted as the business occurrence time. Omitted performedAt resolves to server current time. Invalid/offsetless/future values are rejected; there is no invented attendance/date-window policy or earlier-date restriction. No future tolerance is used without a documented requirement.

## 10. Business and server dates

Package performed_at holds occurrence time; created_at is immutable server recording time. created_by_user_id is the real member. SITE_VISIT_HELD contains plan/version/package/phase IDs and performedAt/recordedAt in its details, with the authenticated staff actor. Admin shows **Inspection réalisée le …** and **Enregistrée dans AIDN le …** distinctly. No client-controlled audit date.

## 11. Atomic package foundation

Payment update lock → request share lock → M6 update lock → final team/member/active-user share locks → plan and exact meeting locks → package/evidence locks. All readiness is rechecked in the transaction. scheduled→held, the one package and SITE_VISIT_HELD audit commit together. Package insert or audit failure rolls back the visit and all evidence. GET, phase opening, confirmation and payment validation never create packages.

## 12. Replay and concurrency

Exact successful replay requires the same target plan/document/visit/package, original actor and authoritative event. Omitted occurrence time on retry returns the original time; an explicitly different time conflicts. No second package, audit, occurrence rewrite or recording rewrite. A second distinct team member racing the same execution gets a conflict after the first member wins; it cannot impersonate the winner as a replay.

DB tests use explicit payment-row barriers to prove identical concurrent retries and two distinct members. No sleep is used as the concurrency proof.

## 13. Managed legacy verdict prohibited

Managed = **any audit-plan history OR a result package**, not only a valid current PDF. `submitInspectionVerdict` raises409 INSPECTION_LEGACY_VERDICT_NOT_ALLOWED before any opinion/closure mutation. Broken/superseded evidence cannot trigger fallback. Managed page/queue/cockpit suppress legacy opinion actions and automatic-close wording. Historical opinion rows remain readable; truly legacy-only behavior remains separate and covered by existing tests.

## 14. Read model, discovery and UI

Managed internal projections expose executionStage (awaiting_execution_prerequisites/audit_ready/result_incomplete), occurrence/recording dates, performedBy, package ID, pinned execution plan/document IDs, blocker and canMarkInspectionPerformed. No false result_complete, validation state or result-document action.

Team discovery includes non-primary members; no managed verdict_due action. The informational owner **Équipe dossier** has no role-derived authority. Fixed batching replaces the obsolete one-query legacy expectation; tests assert bounded query counts independent of mission count and per-table budgets. The request cockpit also uses the shared execution decision.

Minimal execution dialog captures pinned IDs and optional date, disables pending actions, handles server conflicts without automatic retargeting and caches the successful authoritative response before refetch. Queue cache also clears its pending action/bucket/counts on success if refetch fails. Historical held without package displays historical status without invented dates.

Inspection routes are reachable by authenticated staff; the server controls actual read scope/membership. Other workflow routes retain their role guards. WorkflowCockpit’s optional capability override defaults to its existing behavior and preserves closed-dossier read-only restrictions. Applicant projection remains explicitly whitelisted and does not leak execution actor/package/internal IDs.

## 15. Historical preservation and phase invariant

Old references, payment histories, held visits, scalar opinions, closed M6 and existing M7 are preserved. Managed missing-final-team is blocked, never inferred from a proposal/role/reference. Already-held visits without a package are not silently adopted; recovery is separate.

After successful D1: **M6 status=open, closed_at=NULL, M7 count=0**. Direct delivery opening is tested and refuses M6_NOT_CLOSED. No automatic closure, package completion/publication, result files or FB22–25 behavior.

## 16. Tests added and review

Execution policy covers independent blockers, strict input/time and default dates. Real PostgreSQL/HTTP covers final membership/foreign/inactive/proposal-role boundaries, non-primary/reception member, exact current evidence, closed/M7, replay/different occurrence, audit/package rollback, relational cross-dossier refusal, two kinds of deterministic concurrent execution, direct managed verdict refusal, private applicant projection and legacy compatibility. Selector tests preserve C1/C2 financial/response replay using genuine final-team fixtures. Schema and cockpit regressions cover FK shape and suppression of the old opinion.

Admin tests cover capability-only dialog, exact pinned command, two dates, safe success/refetch failure, inactive queue task/count removal, historical held rendering, route reachability and unchanged financial/planning next actions. Independent whole-change review found an important route gate and two smaller cache/concurrency coverage issues; all were corrected and scoped rereview reports no remaining finding.

## 17. Actual browser acceptance

Evidence: [QA report and screenshots](../qa/inspection-v2d-d1/README.md). **10/10 PASS**, real Chrome151, 1440×1000, separate sessions and disposable PostgreSQL/services. Nine business checks ran26 November2026; the final reception-member route check and cleanup were verified30 November2026. Non-primary B executed with exact IDs and an actual occurrence date distinct from server recording; DN/R3(CI)/SU nonmembers were denied, and managed verdict/M7 direct calls refused. The final fixture uses real authenticated invoice/proof/Finance-validation HTTP commands. Prior incoherent payment-fixture screenshots were replaced; no demonstration dossier was used. Same final database, seven exact assets, private configuration and owned ports were verified cleaned.

## 18. Full verification

| Verification | Final result |
|---|---|
| Full API, replayed disposable PostgreSQL through0023 | **1215/1215**, 237 suites, no failed/cancelled/skipped/todo |
| Full Admin, after final review fixes | **611/611**, 63 files |
| Full Portal | **227/227**, 23 files |
| Total | **2053 passing tests** |

Full API log `.superpowers/inspection-d1/full-14592.log` (296.54s), Portal `portal-full.log`. Admin final output was captured by exec session53319, exit0, 72.04s; no filesystem test log was written for that run. Do not mistake the earlier607/609 Admin runs for the final611 result.

Initial full API run had1212/1214 passing: only stale discovery contracts failed (missing new queue bucket and old cockpit query budget). The policies and existing M3/M4/Finance/verdict suites otherwise passed; the two test contracts were updated to the batched D1 model, and an additional two-member concurrency test was added for the final successful run. The disposable databases were removed by the runner.

## 19. Tooling and migration verification

Workspace typecheck/build, affected-source ESLint (zero errors/warnings), whitespace, Drizzle no-drift and disposable replay through0023 **pass**. Admin was rebuilt after the last route/cache corrections. Logs: `.superpowers/inspection-d1/{typecheck-final,build,admin-build-final,lint-final,drift}.log`. Vite retains its non-failing large-chunk advisory; test runs retain existing React Router future-flag notices. The broader Admin-only lint invocation also reported two pre-existing warnings outside changed files, in AccountRequestsPage and useUsersCockpit. Sandbox spawn EPERM was handled by approved local Node/Vite/test execution; it did not require changing application behavior. No demonstration DB migration.

## 20. Limits and next boundary

FB-20 is **GREEN within the D1 execution boundary**, with FB-16–19 regressions retained. FB-21 is **foundation only**: no supervision API, FNC commands, closure CR, complete predicate, completion freeze/publication, applicant result page, PAC/individual decision lifecycle, signed M6 closure or CI pilotage. FB-11 M6 remains MISMATCH globally and FB-22–25 remain pending/outside this delivery. completed_at remains unused NULL. FNC identity/PDF rule is documented for later D2, not fabricated as current functionality.

Read-only CI redesign, formal historical recovery, team reassignment and correction of a recorded occurrence are separate work. Actual occurrence date is an operator statement, not independently verified attendance or a signature. Existing physical-evidence checks cannot prevent out-of-band filesystem removal.

## 21. Local commit

One dedicated local commit on codex/inspection-v2d-d1, exact SHA returned in the delivery message (`git log -1 --oneline` identifies this report’s commit). No push, merge or amend. The demonstration database/dossier28, original services and unrelated dirty/untracked/reference content remain preserved. Stop after D1.

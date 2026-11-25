# INSPECTION-V2C3 — Admin/Portal UI and browser acceptance

25 November 2026. Scope: the third approved inspection slice only, FB-16–19.

## 1. Baseline

Baseline `91c30af754756ca77d63c551d4ed8d2f86e06ea3`, branch `codex/inspection-v2c3`.

## 2. Foundation used

C1: `60a17a088c522d4cd1911e868bf3660473d58415`; C2: the baseline above. Their authoritative response, document, visit and first-invoice policies remain unchanged. No backend redesign or migration is introduced.

## 3. Files changed

- Admin M6 API/types, phase page, helpers and payment actions; new `AuditPlanCard` and plan UI tests.
- Admin `PaymentCard`, Finance queue page and regression tests; shared `CockpitUploadModal` label association.
- Portal requests API/types and M6 section; new `InspectionAuditPlanCard` and tests.
- This report, `docs/qa/inspection-v2c3/`, and exploration-cache task/workflow records.

The dedicated commit contains the exact file list. Unrelated demo seed/artifacts, earlier untracked audit/planning documents and the dirty reference submodule are excluded.

## 4. Admin audit-plan UI

A compact Plan d’audit card precedes payment/execution on the DN view. The upload form accepts a PDF, start/end (optional end), location, scope and inspector. It explicitly says the plan was validated outside AIDN and submission immediately makes it available to the applicant. There is no draft, publishing or CI approval workflow. Pending, confirmed, revision-requested and historical payment states use server data. DN sees the exact reason and compact previous-version history; the issued invoice freezes uploads according to the server capability.

## 5. Portal audit-plan UI

The applicant sees only the current version, metadata and protected Consulter/Télécharger links at `#plan-audit`. Internal history and actor identifiers are absent. Existing payment and visit UI remain in place.

## 6. Confirmation UX

Confirmer le plan opens an explicit labelled confirmation dialog. The command sends the exact displayed plan ID and pinned document-version ID. Reading or downloading does not record acceptance. The confirmed state uses the server response timestamp; it does not invent a local acceptance date.

## 7. Revision UX

Demander une révision opens a labelled textarea. Empty/whitespace reasons cannot submit; the reason is trimmed and limited to 2000 characters. The exact accepted reason remains visible and response controls disappear. A genuinely new version restores the two actions through server capabilities.

## 8. Finance UI and discovery

The existing server action queue determines discovery and counts; no client-side plan eligibility algorithm is added. M6 initial invoice controls require `canSendInvoice === true`, including a safe false default when capability is absent. Proof/review permissions remain independent. DN has no Finance mutation action. Finance and inspector retain their existing dedicated M6 views; neither receives plan-edit rights.

## 9. Stale and slot conflicts

An obsolete applicant command keeps its original IDs, displays the server conflict, closes the dialog and refetches. It never silently resubmits against V2. Slot conflict displays an actionable DN-update message without claiming acceptance. A stale Finance invoice conflict closes the obsolete modal and refreshes the queue/M6/request queries; the server remains the mutation authority. After a successful applicant POST, its authoritative safe projection is retained for that exact plan/document identity even if the subsequent GET fails. A later V1 response cannot replace an already displayed V2.

## 10. Authorization and accessibility

Upload and response actions require both the appropriate actor view and server capability, with dossier read-only restrictions. Existing labelled modal/focus handling is reused. New fields have associated labels and busy/disabled states. The shared invoice upload label is now programmatically associated with its input.

## 11. Automated regressions

Admin tests cover wording, metadata form, pending/confirmed/revision/history/freeze, role restrictions, server-derived summaries, M6 capability suppression and Finance queue removal/restoration/stale invoice conflict. Portal tests cover current-only projection, exact command IDs, explicit confirmation, reason validation, immutable answered states, V2, stale and slot errors. Independent review also required a regression for successful response followed by failed background refresh.

## 12. Full test totals

| Suite | Final result |
|---|---|
| API, fresh disposable PostgreSQL | **1179/1179**, 234 suites, no failed/cancelled/skipped/todo |
| Admin | **596/596**, 61 files |
| Portal, after final review correction | **227/227**, 23 files |
| Total | **2002 passing tests** |

Compared with C2, Admin adds17 and Portal adds13 tests. Logs: `.superpowers/inspection-c3-full-25676.log`, `inspection-c3-admin-full.log`, `inspection-c3-portal-final.log`. Both response-refresh cases were observed failing before the correction and passing afterwards. Finance capability/stale-modal regressions likewise followed RED→GREEN. Independent final review finds no remaining material issue.

## 13. Build, typecheck, lint, diff, replay and drift

Fresh disposable PostgreSQL replay through migration0022 and the full API suite pass; its database is dropped by the runner. No migration is applied to the demonstration database. Drizzle reports no schema changes. Workspace typecheck/build, targeted ESLint and whitespace checks pass. The first local build attempt hit sandbox `spawn EPERM` launching esbuild; the permitted local build rerun passes. Final workspace typecheck and affected Portal build were repeated after the review correction. Existing Vite chunk-size and React Router future-flag advisories are retained.

Commands: serial API `node --import tsx --test --test-concurrency=1 "src/**/*.test.ts"` in `apps/api` against a disposable database; full Admin/Portal Vitest suites with at most two workers; root `npm run typecheck` and `npm run build`; affected-source `npx eslint`; `git diff --check`; `npm run db:generate --workspace=apps/api`. Logs use `.superpowers/inspection-c3-` with `migrate-25676`, `typecheck-final`, `build-final`, `portal-build-final`, `lint` and `drift` suffixes.

## 14. Browser environment

Actual Chrome151, 1440×1000, separate authenticated contexts for DN, owning/foreign applicants, Finance and unauthorized internal actor. Isolated API4153, Admin5183, Portal5184 and a fresh disposable PostgreSQL database. Real watermarked test PDFs were used. Only prerequisite M5 fixture state is seeded; M6 plan/response/invoice/proof operations run through real UI/API commands. SMTP points to a local closed port. Detailed IDs, server timestamps, HTTP outcomes and cleanup evidence are in [the QA evidence](../qa/inspection-v2c3/README.md).

## 15. Scenario A

Actual browser: fresh DN state, V1 PDF upload, protected read/download without acceptance, explicit confirmation, exactly one linked visit, Finance task, invoice, applicant proof and Finance validation. The plan becomes frozen after invoicing.

## 16. Scenario B

Actual browser: blank reason refused; exact trimmed multiline reason visible to applicant/DN with no visit and no Finance task; DN V2 retains V1 history; Portal shows only V2; old file/native grant denied; V2 confirmation creates its visit, then invoice/proof/validation succeeds.

## 17. Scenario C

Actual browser retains Finance invoice modal and an applicant V1 confirmation dialog across DN V2 upload. V1 response remains historical and its exact scheduled visit is retired. Stale invoice is refused with no invoice created; stale applicant response is refused and refreshes to V2 after one command. V2 confirmation restores the Finance task.

## 18. Negative/security checks

Final direct HTTP and browser results are linked in the QA evidence: foreign applicant read/respond, unauthorized internal upload, Finance modification, DN applicant impersonation, superseded evidence, closed M6 and M7 progression. These checks use dedicated disposable fixtures.

## 19. Historical compatibility

The dedicated historical fixture has an existing invoice/payment and no audit plan. Its payment progression is checked without fabricating a plan, confirmation or re-planning evidence. The exact final result is recorded in the QA evidence.

## 20. FB-16–19 decision

**FB-16 GREEN, FB-17 GREEN, FB-18 GREEN, FB-19 GREEN.** Real browser A/B/C, negative/security, slot-conflict and historical payment checks pass, together with the full automated suites. See the QA record for individual outcomes and final-code browser confirmation.

## 21. Remaining workshop scope

FB-11 M6 remains **MISMATCH**. FB-20–25 remain pending/mismatch: audit execution, supervision/FNC/closure-meeting CR, PAC, individual FNC lifecycle, signed closure letter and CI read-only pilotage are not implemented here. This does not claim M6 workshop completion.

## 22. Limitations and preservation

No post-invoice re-planning, legacy opinion/automatic closure correction, M7 redesign, recovery engine or synthetic historical evidence. Finance protected plan-document reading remains outside its existing backend rights. Demonstration dossier28, its assets/database and original servers4000/5173/5174 are preserved. Browser acceptance uses disposable fixtures rather than updating that demonstration dossier.

## 23. Local delivery

One dedicated local commit on `codex/inspection-v2c3`, with its exact SHA in the delivery message (`git log -1 --oneline` identifies the report’s commit). No push, merge or amend. Stop after C3.

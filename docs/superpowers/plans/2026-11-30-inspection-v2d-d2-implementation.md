# INSPECTION-V2D-D2 Result Evidence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add secure internal supervision and individual-FNC evidence to the D1 result package without completing, publishing, or closing M6.

**Architecture:** A new `result-evidence` module owns one shared facts loader, policy, command transactions, and response mapping. Two protected document owners use existing upload/version/storage primitives, while the package revision serializes every component mutation and explicit applicant projection prevents partial-result publication.

**Tech Stack:** TypeScript, Node.js/Express, Drizzle ORM/PostgreSQL, Zod, React 18, TanStack Query, Vitest/Testing Library, Node test runner, Puppeteer.

**Spec:** `docs/superpowers/specs/2026-11-30-inspection-v2d-d2-design.md`

## Global Constraints

- Baseline is `5a4dbbe285e2a7cff609639d50d1e64fe958b725`; create one dedicated local D2 commit, with no push, merge, or amend.
- Add no behavior from D3 or later: no closure CR, `completed_at` transition, freeze, publication, result validation, PAC, FNC decisions, M6 closure, M7 change, or CI redesign.
- Every D2 mutation requires active final-team membership and a coherent held managed inspection; roles alone never authorize it.
- One successful business mutation increments package revision exactly once; GET, failure, and exact replay increment zero times.
- Zero FNC is valid; every existing FNC is one stable record with at most one current independent PDF.
- Applicants, Finance, CI, and foreign actors receive no D2 file/read access; generic mutations reject both new owners even for SU.
- Use a disposable PostgreSQL database for migration replay and browser acceptance; never migrate or alter the demo database.
- Preserve all unrelated dirty and untracked files.

## Review Focus

- An exact replay after another command advanced the package revision must return the original authoritative result without mutation.
- A valid asset already claimed by another result component must be rejected, including cross-FNC reuse.
- A current document row whose asset is missing, orphaned, non-PDF, mismatched, or physically absent must count as incomplete and be unreadable.
- A team membership becoming inactive between read and write must remove capabilities and fail under the transaction lock.
- A native file grant created earlier must not bypass current D2 audience or superseded-version checks.

---

### Task 1: Migration and schema contracts

**Files:**
- Create: `apps/api/drizzle/0024_inspection_v2d_d2_result_evidence.sql`
- Create: `apps/api/drizzle/meta/0024_snapshot.json`
- Modify: `apps/api/drizzle/meta/_journal.json`
- Modify: `apps/api/src/shared/db/schema.ts`
- Modify: `apps/api/src/shared/db/inspection-results.schema.test.ts`

**Interfaces:**
- Produces: `inspectionFncs`, owner enum values `inspection_supervision_report | inspection_fnc`, and the SQL constraints consumed by all later tasks.

- [ ] **Step 1: Write failing schema tests** asserting both enum values, table columns, restricted package FK, unique `(resultPackageId, clientCreationId)`, unique nullable `documentVersionId`, UUID creation key, creator FK, timestamp, and trim/length checks for reference and description.
- [ ] **Step 2: Run `npm test --workspace=apps/api -- src/shared/db/inspection-results.schema.test.ts`** and confirm failure because `inspectionFncs` and both owner values are absent.
- [ ] **Step 3: Add the Drizzle table and generate migration 0024**, then inspect and adjust generated SQL so enum values precede dependent objects and all parent keys exist before foreign keys. Do not add business backfill or any package-completion column.
- [ ] **Step 4: Run the focused schema test and a fresh disposable replay through 0024**, asserting a clean empty database reaches the new schema and can be dropped afterward.
- [ ] **Step 5: Commit-ready checkpoint** with only migration/schema/test changes and no demo-database write.

### Task 2: Shared result facts, evidence validation, and policy

**Files:**
- Create: `apps/api/src/modules/site-inspection/result-evidence/result-evidence.types.ts`
- Create: `apps/api/src/modules/site-inspection/result-evidence/result-evidence.policy.ts`
- Create: `apps/api/src/modules/site-inspection/result-evidence/result-evidence.policy.test.ts`
- Create: `apps/api/src/modules/site-inspection/result-evidence/result-evidence.facts.ts`
- Create: `apps/api/src/modules/site-inspection/result-evidence/result-evidence.facts.db.test.ts`

**Interfaces:**
- Produces: `loadInspectionResultFacts(executor, phaseId, actor)`, `decideResultEvidenceMutation(facts)`, `toInspectionResultEvidenceView(facts)`, strict command parsers, `InspectionResultEvidenceView`, and capability fields named exactly as the D2 specification.
- Consumes: `inspectionResultPackages`, `inspectionFncs`, `isAssignedDossierTeamMember`, D1 plan/visit context, document versions/assets, and physical-file validation conventions.

- [ ] **Step 1: Write pure failing policy/parser tests** for open/closed dossier, M6/no-M7, held exact package, membership, inactive actor, completed package, strict unknown-key rejection, UUID, normalized optional reference, description limits, revision, and document-version pinning.
- [ ] **Step 2: Run the policy test** and confirm the missing module/API is the failure.
- [ ] **Step 3: Implement minimal types, Zod parsers, state calculation, blockers, and server-derived capabilities.** Use stages `awaiting_result_evidence`, `result_evidence_in_progress`, and `result_evidence_ready_for_closure_cr`; expose exact incomplete FNC IDs and never a completion/publication flag.
- [ ] **Step 4: Write failing DB facts tests** for zero FNC, incomplete FNC, two independent documented FNCs, missing/orphaned/non-PDF/foreign evidence, inactive membership, completed package, and fixed query count as FNC volume grows.
- [ ] **Step 5: Implement one batched facts loader** that proves current document/version/asset/owner/MIME/stable address/physical presence, derives counts and capabilities from the same facts, and never writes during reads.
- [ ] **Step 6: Run focused facts/policy tests** and assert zero FNC plus valid supervision is ready for closure CR while `completed_at` remains null.

### Task 3: Protected upload owners and file audience

**Files:**
- Modify: `apps/api/src/modules/uploads/uploads.types.ts`
- Modify: `apps/api/src/modules/uploads/storage-context.ts`
- Modify: `apps/api/src/modules/uploads/storage-context.test.ts`
- Modify: `apps/api/src/modules/uploads/uploads.service.ts`
- Modify: `apps/api/src/modules/uploads/upload-attachment.ts`
- Modify: `apps/api/src/modules/uploads/upload-attachment.test.ts`
- Modify: `apps/api/src/modules/files/file-context.ts`
- Modify: `apps/api/src/modules/files/file-context.test.ts`
- Modify: `apps/api/src/modules/files/file-access.policy.ts`
- Modify: `apps/api/src/modules/files/file-access.policy.test.ts`
- Modify: `apps/api/src/modules/files/files.service.ts`
- Create: `apps/api/src/modules/files/inspection-result-access.db.test.ts`

**Interfaces:**
- Produces: canonical M6 storage contexts for both owners; result-evidence file contexts containing request and current-evidence facts; generic-mutation rejection shared by link/relink/trash/restore; live access revalidation for direct access and grants.
- Consumes: `loadInspectionResultFacts` or a focused evidence lookup that uses the same predicates.

- [ ] **Step 1: Write failing owner/storage tests** proving supervision resolves through package to `M6-demonstration-inspection/supervision-reports` and each FNC to its own `fncs/<fncId>` context.
- [ ] **Step 2: Write failing generic-mutation tests** proving source or target owners cannot be linked, relinked, trashed, restored, or version-replaced through generic routes, including SU.
- [ ] **Step 3: Write failing access/grant DB tests** for active team-member read, existing DN supervisory read, applicant/foreign applicant/Finance/CI denial, superseded-version denial, and live grant denial after evidence changes.
- [ ] **Step 4: Implement owner lists, canonical context resolution, immutable-owner guard, and D2 file context.** Do not grant applicants through the generic M6 fallback and do not broaden SU mutation rights.
- [ ] **Step 5: Run the upload/file/grant suites** and verify the old owners retain their prior access behavior.

### Task 4: Atomic supervision and FNC commands

**Files:**
- Create: `apps/api/src/modules/site-inspection/result-evidence/result-evidence.service.ts`
- Create: `apps/api/src/modules/site-inspection/result-evidence/result-evidence.db.test.ts`
- Modify: `apps/api/src/modules/site-inspection/site-inspection.controller.ts`
- Modify: `apps/api/src/modules/site-inspection/site-inspection.route.ts`
- Modify: `apps/api/src/modules/site-inspection/site-inspection.errors.ts`
- Create: `apps/api/src/modules/site-inspection/result-evidence/result-evidence.http.test.ts`

**Interfaces:**
- Produces: `recordSupervisionReport`, `createInspectionFnc`, `updateInspectionFnc`, `recordInspectionFncDocument`, and GET/read-model controller integration.
- Consumes: strict parsers, `loadInspectionResultFacts`, upload attachment primitives, membership lock, `logAudit`, and package revision.

- [ ] **Step 1: Write failing supervision DB tests** for pre-held rejection, team/non-primary success, every nonmember class, first upload, replacement, stale revision/version, exact replay, wrong asset/owner, completed package, and atomic audit/revision behavior.
- [ ] **Step 2: Implement the supervision transaction** with stable lock order, exact-replay recognition before stale conflict where safe, PDF claim/versioning, exactly one revision increment, and recorded/replaced audit details without sensitive content.
- [ ] **Step 3: Write failing FNC DB tests** for optional-document creation, create-with-PDF, normalized metadata, edit preserving ID, PDF attachment/replacement preserving ID, two FNCs/two owners/two versions, cross-use rejection, no deletion, and `completed_at` null.
- [ ] **Step 4: Implement FNC create/update/document transactions.** Resolve creation replay by package and `clientCreationId` before revision comparison; compare normalized original metadata and original upload asset; reject divergent reuse with 409.
- [ ] **Step 5: Write failing revision/race tests** proving the chosen sequence increments once per successful mutation, exact retries increment zero, stale competing commands conflict, and concurrent creation cannot duplicate a key or asset.
- [ ] **Step 6: Add strict controllers/routes and HTTP tests** for status/code mapping, extra keys, invalid IDs, missing membership, response read model, and no client-controlled package/actor/status/completion fields.
- [ ] **Step 7: Run all result-evidence DB/HTTP tests** and directly query that M6 is open, M7 absent, `completed_at` null, no synthetic zero-FNC row exists, and audit events contain IDs/revision but not descriptions.

### Task 5: Bundle, queue, applicant projection, and legacy invariants

**Files:**
- Modify: `apps/api/src/modules/site-inspection/site-inspection.types.ts`
- Modify: `apps/api/src/modules/site-inspection/site-inspection.service.ts`
- Modify: `apps/api/src/modules/site-inspection/applicant-view.ts`
- Modify: `apps/api/src/modules/site-inspection/applicant-view.test.ts`
- Modify: `apps/api/src/modules/site-inspection/inspection-queue.db.test.ts`
- Modify: `apps/api/src/modules/site-inspection/verdict-atomic.db.test.ts`
- Modify: `apps/api/src/modules/phase-closure/phase-closure.service.test.ts`

**Interfaces:**
- Produces: internal `resultEvidence` on bundle and managed queue items; applicant whitelist excludes it; queue bucket remains `result_incomplete` with evidence-specific next action/capabilities.
- Consumes: batched result facts and existing D1 execution view.

- [ ] **Step 1: Write failing projection tests** by injecting a fully populated `resultEvidence` source and asserting no D2 key, FNC metadata, document address, actor, or package ID survives the applicant JSON.
- [ ] **Step 2: Write failing bundle/queue tests** for zero, incomplete, and ready evidence, final-member discovery, nonmember read boundaries, and constant query count as package/FNC volume grows.
- [ ] **Step 3: Integrate the shared loader into internal read paths** without per-item queries and without changing Portal contracts.
- [ ] **Step 4: Add invariant regressions** proving managed legacy verdict remains `409 INSPECTION_LEGACY_VERDICT_NOT_ALLOWED`, no `site_inspections` row/closure appears, M6 stays open, and direct M7 opening remains `M6_NOT_CLOSED` after full D2 evidence.
- [ ] **Step 5: Run focused bundle/queue/applicant/verdict/phase-closure suites.**

### Task 6: Admin evidence UI and safe caching

**Files:**
- Create: `apps/admin/src/pages/phases/site-inspection/components/InspectionResultEvidenceCard.tsx`
- Create: `apps/admin/src/pages/phases/site-inspection/components/InspectionResultEvidenceCard.test.tsx`
- Modify: `apps/admin/src/lib/api/site-inspection.types.ts`
- Modify: `apps/admin/src/lib/api/site-inspection.api.ts`
- Modify: `apps/admin/src/pages/phases/SiteInspectionPhasePage.tsx`
- Modify: `apps/admin/src/pages/inspections/InspectionPane.tsx`
- Modify: `apps/admin/src/pages/inspections/MyInspectionsPage.test.tsx`

**Interfaces:**
- Produces: reusable result-evidence card for M6 page and inspection queue; API functions pin exact revision/current document; cache updater stores successful authoritative response.
- Consumes: server capabilities and safe file access helpers; never infers mutation rights from roles.

- [ ] **Step 1: Write failing component tests** for absent/present supervision, exact French copy, zero FNC wording, one incomplete FNC, two independent cards/PDFs, and absence of validate/accept/reject/close/PAC controls.
- [ ] **Step 2: Write failing action tests** for supervision upload/replace, create FNC with and without PDF, metadata edit, PDF upload/replace, exact payload IDs/revision/version, and capability-only action visibility.
- [ ] **Step 3: Implement the API types/functions and compact card** using existing upload and file-link primitives, independent FNC forms/cards, accessible labels, and PDF-only client hints backed by server validation.
- [ ] **Step 4: Write failing cache/conflict tests**: successful response retained if refetch fails; 409 displays the server message, refreshes authoritative state, and does not replay with a new revision.
- [ ] **Step 5: Integrate on both M6 and queue surfaces** with identity keys that prevent form/cache leakage when changing dossier or FNC.
- [ ] **Step 6: Run focused Admin tests**, then confirm no forbidden action wording appears in rendered managed-inspection UI.

### Task 7: Full automated regression, replay, and drift

**Files:**
- Modify only files required by failures proven to be D2 regressions.

**Interfaces:**
- Validates all earlier deliverables together.

- [ ] **Step 1: Run targeted API suites** for membership, D1 execution, audit plan, payment, site inspection, legacy verdict, result evidence, uploads/files/grants, phase closure, and applicant projection; record exact totals and failures.
- [ ] **Step 2: Run full API, Admin, and Portal suites** with zero failures; report any pre-existing failure by exact test name before changing unrelated code.
- [ ] **Step 3: Run a new disposable PostgreSQL replay through 0024 and Drizzle generation/drift check**, proving no uncommitted migration output and removing only the exact disposable database.
- [ ] **Step 4: Run `npm run typecheck`, `npm run build`, affected-source ESLint, and `git diff --check`**, recording exact exit codes and separating pre-existing warnings.
- [ ] **Step 5: Re-read every D2 acceptance criterion** and map it to an automated test or explicit inspected invariant; add a missing test before proceeding.

### Task 8: Real-browser acceptance, evidence, report, and local commit

**Files:**
- Create: `docs/qa/inspection-v2d-d2/README.md`
- Create: `docs/qa/inspection-v2d-d2/browser-results.json`
- Create: `docs/qa/inspection-v2d-d2/cleanup.json`
- Create: `docs/qa/inspection-v2d-d2/*.png`
- Create: `docs/qa/inspection-v2d-d2/*-recipe.mjs`
- Create: `docs/technical/inspection-v2d-d2.md`
- Create: `exploration-cache/06-workflows/INSPECTION_V2D_D2_RESULT_EVIDENCE.md`
- Modify: `exploration-cache/tasks/current-task.md`
- Modify: `exploration-cache/active-session/current-task.md`
- Modify: relevant exploration-cache manifest/index files already used by D1.

**Interfaces:**
- Produces: reproducible acceptance evidence, cleanup proof, 25-point final report, and one local D2 commit.

- [ ] **Step 1: Create an isolated browser fixture on a disposable database and ports**, using real authenticated final-team member/nonmember/applicant accounts and real upload/business endpoints; never reuse the demo DB or shared upload keys.
- [ ] **Step 2: Run Scenario A**: execute inspection, upload supervision, show `0 FNC`, ready-for-closure-CR evidence, null `completed_at`, open M6/no M7, and no applicant visibility.
- [ ] **Step 3: Run Scenario B**: create FNC A/PDF A and FNC B/PDF B, capture two independent cards, and verify distinct FNC IDs, owner IDs, document versions, assets, and physical PDFs.
- [ ] **Step 4: Run Scenario C**: create an FNC without PDF, show its exact internal blocker, attach its PDF, and show the blocker disappears without completion.
- [ ] **Step 5: Run Scenario D**: prove nonteam DN, R3/CI, SU, Finance, and foreign applicant cannot mutate/read beyond their D2 audience, including direct file and grant attempts.
- [ ] **Step 6: Clean up exact test processes, database, configuration, assets, and temporary files**, then write machine-readable absence/listener checks without recursive shared-directory deletion.
- [ ] **Step 7: Write the technical report and cache update** covering all 25 requested headings, explicit D3 exclusions, exact test totals, browser checks, migration/drift evidence, limitations, and preserved unrelated state.
- [ ] **Step 8: Run final fresh verification**: full API/Admin/Portal suites, typecheck, build, affected lint, replay/drift, `git diff --check`, secret scan of evidence, and `git status --short`.
- [ ] **Step 9: Stage only D2-owned files and inspect `git diff --cached --check` plus the cached file list**, excluding all pre-existing dirty/untracked paths.
- [ ] **Step 10: Create one local commit** named `feat(inspection): add result evidence and individual fncs`, then report baseline, branch, final SHA, verification totals, browser result, limitations, and no push/merge/amend.

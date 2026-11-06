# LEGAL-DECISION-1 Implementation Plan

**Goal:** Upload a proposal-linked legal Decision and authorize explicit final
team selection only when that evidence exists.
**Architecture:** One legal task per dossier, composite proposal/request FK,
staff-only versioned Decision owner, and atomic finalization into the existing
team tables. Opening is internal only; no CI/DG orchestration is introduced.
**Spec:** User-supplied LEGAL-DECISION-1 (Parts A-S).
**Tech stack:** PostgreSQL/Drizzle, Express, React Query, React, node:test/Vitest.

## Constraints and review focus

- Start from cb9c26c; one focused commit; no amend, no push, no Portal edits.
- Add only assistant_dj; preserve existing home precedence and permission gates.
- Task opening checks request/open M3/proposal ownership/no team/no task; future
  caller is responsible for CI and second DG return prerequisites.
- Freeze proposal editing once its legal task opens so the Decision cannot be
  used with a changed proposal. No legal source document is fabricated.
- Upload once, using existing attachment claims, versions and file grants.
- Finalization locks request, M3, proposal, task; verifies linked current file
  and legal evidence; validates active DN members; writes team/members/two audits.
- No change to M3 readiness, cockpit routing, meetings, CI/DG, Finance or Delivery.
- Review concurrency against proposal edits, task opening, upload and duplicate
  finalization; failure rollback; applicant file denial; cleanup/reset behavior.

## Task 1: Legal domain and API

- [x] Write DB tests for opening rules, once-only upload, finalization/evidence,
  eligibility, atomic audit rollback, concurrency, proposal preservation/freeze,
  final/proposed divergence, cleanup and file access; run missing-module tests.
- [x] Add assistant_dj and labels in shared/schema. Add task table with statuses,
  unique request, matching proposal FK, actor/timestamps and upload consistency.
- [x] Extract shared locked M3/member validation from dossier-teams and use it
  for finalization. Add legal service, staff queue/read/upload routes and team
  finalization route; keep task opening inaccessible over HTTP.
- [x] Add legal owner to attachment/file context, access policy, relocation,
  address references and reset/demo cleanup; add four French activity labels.
- [x] Generate/inspect migration and metadata; run API/role/file regression tests.

## Task 2: Admin integration

- [x] Add tests for home/nav least privilege, user role selection, legal queue
  empty/awaiting/upload/error/uploaded/closed states, and Preliminary evidence
  and explicit finalization with different values.
- [x] Add dedicated Direction Juridique page, typed API/cache keys, route/nav and
  home routing. Reuse upload modal and authorized document viewer.
- [x] Extend Preliminary card with separate legal and final sections and
  explicit finalization editor; keep proposal history visible read-only once sent.
- [x] Run targeted tests, then full admin suite.

## Task 3: Verification and delivery

- [x] Full API serially on a fresh disposable PostgreSQL DB (actor ID 1 seeded).
- [x] Shared/API/admin typecheck, complete build, targeted ESLint and migrations.
- [x] Independent review; fix findings and rerun affected verification.
- [x] Technical report with test results/exclusions; clean disposable data;
  stage only task files and create one commit; no push.

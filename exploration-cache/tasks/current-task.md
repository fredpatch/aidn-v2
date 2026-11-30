# Current task — INSPECTION-V2D-D3 closure publication

30 November 2026. Baseline `76b9f91f5ca92bafb63068a8a88683618227b291`.
Branch `codex/inspection-v2d-d3`. Prepared/transmitted closure CR, signed return
as final CR, authoritative cross-D2/D3 completeness, one-time `completed_at`,
automatic freeze and integrity-gated applicant publication. Only active final
dossier-team membership grants mutation. M6 remains open, `closed_at` remains
null, M7 remains absent and the legacy verdict remains forbidden.

Report `docs/technical/inspection-v2d-d3.md`; browser evidence and cleanup
`docs/qa/inspection-v2d-d3/`; mapping
`exploration-cache/06-workflows/INSPECTION_V2D_D3_CLOSURE_PUBLICATION.md`.
No demonstration DB write, push, merge or amend. Stop after D3.

## Previous task notes (historical)

# Current task — INSPECTION-V2D-D2 result evidence

30 November 2026. Baseline `5a4dbbe285e2a7cff609639d50d1e64fe958b725`.
Branch `codex/inspection-v2d-d2`. Protected supervision and individual FNC
evidence, package revision/replay, internal read model and Admin evidence UI.
Only active final-team membership grants mutation. Zero FNC is valid; every
existing FNC requires its own identity and PDF. M6 remains open, `completed_at`
remains null and M7 remains absent. No D3 behavior.

Report `docs/technical/inspection-v2d-d2.md`; browser evidence and cleanup
`docs/qa/inspection-v2d-d2/`; mapping
`exploration-cache/06-workflows/INSPECTION_V2D_D2_RESULT_EVIDENCE.md`.
No demonstration DB write, push, merge or amend. Stop after D2.

## Previous task notes (historical)

# Current task — INSPECTION-V2D-D1 execution and final-team authority

26 November 2026. Baseline49c1422622e27b4a93b2e002f6b09f283edc3ac1 (C3).
Branch codex/inspection-v2d-d1. Report docs/technical/inspection-v2d-d1.md;
QA docs/qa/inspection-v2d-d1/. Active final-team member, not R3/CI/SU/primary
role, records exact confirmed-plan/paid inspection. Optional performedAt versus
immutable server createdAt. Atomic held+package+audit and exact replay. Managed
legacy verdict prohibited; M6 open, M7 unavailable. New references use final team.

Migration0023 creates package foundation only, composite context FKs. No FNC
commands/documents, CR lifecycle, completion/publication/freeze or later FB22–25.
completed_at remains NULL; future one-FNC/one-PDF identity invariant confirmed.
Full verification and real isolated Chrome results/cleanup are in the report.
No demo DB migration/backfill, dossier28 mutation, push/merge/amend. Preserve
prior untracked plans/audit/seed/artifacts and reference submodule. Stop after D1.
Mapping: exploration-cache/06-workflows/INSPECTION_V2D_D1_EXECUTION.md.

## Previous task notes (historical)

# INSPECTION-V2C3 UI and browser acceptance

25 November 2026. Baseline91c30af754756ca77d63c551d4ed8d2f86e06ea3 (C2),
C1 60a17a088c522d4cd1911e868bf3660473d58415. Branch codex/inspection-v2c3.
Report docs/technical/inspection-v2c3.md; real Chrome evidence under
docs/qa/inspection-v2c3/. DN validated-plan upload/history; owner current-only
confirm/revision; exact IDs and safe stale dialogs; server Finance capabilities.
Successful responses survive failed refresh through their safe server projection.

Final API1179/Admin596/Portal227 =2002 passing tests. Typecheck/build/lint/diff,
fresh disposable replay through0022 and no schema drift. Independent review
correction verified RED→GREEN. Actual browser A/B/C, security, slot and historical
payment checks pass. FB16–19 GREEN; FB11 M6 MISMATCH; FB20–25 pending/mismatch.
No backend/schema change or demo DB migration. Demo dossier28/assets, original
servers and prior untracked files preserved. Dedicated local commit; no push,
merge or amend. Stop after C3. Mapping:
exploration-cache/06-workflows/INSPECTION_V2C3_UI_ACCEPTANCE.md.

## Previous task notes (historical)

# INSPECTION-V2C2 response and Finance gate

25 November 2026. Baseline60a17a088c522d4cd1911e868bf3660473d58415 (C1).
Branch codex/inspection-v2c2. Report docs/technical/inspection-v2c2.md.
Owner-only immutable confirm/revision reason; exact current PDF; atomic visit;
V2 preserves V1 response and retires only exact linked scheduled visit. Shared
first-M6-invoice decision enforced in transaction, queue/aging/readmodel/cockpit.
Existing invoice replacement/proof/review unchanged, including historical data.

Final API1179/1179, Admin579/579, Portal214/214 =1972. Typecheck/build/lint/diff,
fresh disposable replay through0022 and schema no-drift pass. Independent review
clean. No new migration, user DB writes, C3 UI/browser or FB20–25 changes.
Demo dossier/assets and prior untracked docs preserved. Stop after C2; C3 only
when requested. No push/merge. Mapping:
exploration-cache/06-workflows/INSPECTION_V2C2_RESPONSE_FINANCE.md.

## Previous task notes (historical)

# INSPECTION-V2C1 plan backend foundation

25 November 2026. Baseline4926104144c5050402784e2c811afc4019e33586.
Branch codex/inspection-v2c1. Report docs/technical/inspection-v2c1.md.
One-table transmitted audit-plan foundation, migration0022, neutral inspector,
immutable versions and exact pinned PDF. DN/SU upload/read history; owner
applicant current-only. Native-grant current-policy recheck, generic mutation
protection and managed M6 scheduling boundary. No C2 responses/Finance gate,
created visits, final UI or FB20–25 change.

Final API1159/1159, Admin579/579, Portal214/214 =1952. Typecheck/build/lint/diff,
fresh disposable PostgreSQL replay and schema drift pass. Independent review
clean. Demo dossier/assets and prior untracked audit/planning docs preserved.
No demo/staging migration, push or merge. Stop C1; C2 only when requested.
Mapping: exploration-cache/06-workflows/INSPECTION_V2C1_FOUNDATION.md.

## Previous task notes (historical)

# FORMAL-RECON-4 DG/DN acceptance corrections

23 November 2026. Baselinef7b15fb8f00cebef5cdbb83b20d1084cf2584a07.
Correct Form010 and optional-letter labels/printing from the same DG task.
Actual DG return creates/exposes reused Director DN circuit. Assistante DN/SU
prepares historical missing circuits explicitly, transmits to Director DN and
uploads annotated DN return. Only verified actual completion unlocks new Formal
scheduling; no UI checkbox, fabricated completion or read-time backfill.

Authorized migration0021 adds only dg_circuit_entity_type value
formal_request_dn_annotation. No other structural change or dev/staging DB write.
Existing local demo dossier28, its prior untracked seed/PDF artifacts and dirty
reference submodule remain preserved/excluded from this task commit.

Verification: API1131/1131,Admin579/579,Portal214/214 =1924 passing tests.
Workspace typecheck/build, touched ESLint/diff, fresh disposable migration replay
and schema drift checks pass. Disposable databases dropped. Independent review
findings fixed with real historical-print and deferred-COMMIT cleanup regressions.

Report: docs/technical/formal-recon-4.md (22-point report and browser checklist).
Mapping: exploration-cache/06-workflows/FORMAL_RECON_4_CIRCUIT.md.
Next: review dedicated local commit, migrate test environment0021, then focused
browser acceptance with an Assistante DN/SU step. No push/amend; stop before B3.

## Previous task notes (historical)

# Current task — FORMAL-RECON-3 workshop corrections

23 November 2026. Baseline51587b6978d09522e25644c2511c8320917cb800.
Form010 replaces the official letter as the mandatory Formal gate; the letter
is optional and preserved. Existing sole DG circuit and fixed slots reused.
Formal held → DN prepared CR → applicant signed return → supervisor/SU final.
Core closure readiness includes current physical three-chain report evidence.
Generic signed Phase II closure and M5 opening are preserved.

User explicitly authorized only meetings_final_cr_coherent widening for Formal,
implemented in0020; all other constraints/model unchanged. Disposable DB replay,
no development/staging mutation or backfill. Open historical unproven Form010
requires explicit real-file resubmission through existing upload command; prior
letters/versions preserved. Closed historical M4 stays closed/read-only.

Verification: API1119/1119, Admin564/564, Portal213/213;1896 passing tests. Workspace typecheck/build, touched ESLint/diff, fresh migration replay and drift check pass. Disposable DB dropped. Report: docs/technical/formal-recon-3.md (21-point delivery).
Mapping: exploration-cache/06-workflows/FORMAL_RECON_3_WORKSHOP.md.
Next: review the dedicated local commit and run focused manual browser acceptance.
No push/amend; stop before FORMAL-V2B3.

## Previous task notes (historical)

# Current task — PRELIM-FIX-FINAL-ACCEPTANCE implemented

2026-11-16 FINAL ACCEPTANCE UPDATE (supersedes conflicting 13 November notes): direct second-DG inbox action reuses the existing command; preliminary CR now follows DN prepared → owner applicant signed → supervisor/SU final, with current physical evidence required for open-M3 readiness. Portal offers signing until finalization and protected final signed M3 closure download only to the owner. Two existing SQL CHECKs widened by0019; no new model or FORMAL changes. See docs/technical/prelim-final-acceptance.md for implementation and verification.
Full verification and one local dedicated commit recorded in the technical report. No push/amend. Stop before FORMAL-V2B3.

## Historical task notes (superseded)

# Current task — PRELIM-FIX-FINAL-ACCEPTANCE (preflight stop)

2026-11-13, accepted baseline4c7e20f. New user-provided manual acceptance target:
direct second-DG inbox action; final preliminary prepared→applicant signed→DN final
CR lifecycle and readiness; own applicant signed M3 closure document access.
Reported orientation on-site retest now PASS; not personally replayed here.

Explicit schema-stop condition found before coding: meetings_signed_cr_coherent_chk
excludes preliminary signed returns; meetings_final_cr_coherent permits finals
only on orientation. Current fields/version mechanisms are available but SQL
rejects both required writes. See `docs/technical/prelim-final-acceptance.md` for
exact sources and smallest proposal: one migration updating only two CHECKs,
preserving orientation/on-site semantics; no new column/table/status/backfill.

Await explicit authorization of that migration before FIX-A/B/C implementation.
No app/schema/migration/data change or fresh suite claim. Documentation-only
changes remain uncommitted; do not push/amend or resume FORMAL-V2B3.

## Previous task — PRELIM-FIX-POST-WORKSHOP (preserved)

2026-11-13, baseline946703f. Five targeted preliminary acceptance corrections,
not a redesign: supervisor/SU opening affordance; second-DG-ready task in the
normal Assistante DN queue; published form lifecycle; final preliminary DN CR
upload/consultation without applicant signed return; prepared/signed M3 closure
evidence available to authorized staff after closure.

Report17 items and manual acceptance mapping:
`docs/technical/prelim-fix-post-workshop.md`;
workflow `06-workflows/PRELIM_POST_WORKSHOP_FIXES.md`.

Verified fresh: API1070/1070,221 suites,zero skips; Admin547/547,Portal203/203;
all touched workspace typechecks/builds, targeted ESLint and diff check pass.
API DBs disposable and removed. No migration, file-policy widening, M3 progression
rule or FORMAL-V2 change. Shared closure-card option is M3-only, default false.
One dedicated local commit, no push/amend; preserve reference submodule.

Next: manual retest T008,T059,T029,T078/T082 and especially T028 on-site signature.
Do not claim manual workshop revalidation from automated tests. Stop after this
correction pass; do not resume FORMAL-V2B3 or older push instructions.

## Previous task — FORMAL-V2B2 (accepted, preserved)

2026-11-11. User explicitly authorized the limited cancellation migration after
the preflight stop. B2 implemented against accepted B1 `1e0bf59`: authoritative
formal attempts and explicit recovery, held-only documentary readiness,
nonblocking supporting checklist, safe M5 first submission/evidence verdicts,
closure freeze/cancel/final revalidation. No B3 endpoint/UI or meeting constraint.

Report with23 requested points and historical preflight:
`docs/technical/formal-v2b2.md`; handoff:
`exploration-cache/06-workflows/FORMAL_V2B2_POLICY.md`.

Verified: API1067/1067,221 suites,zero skips; Admin529/529,Portal201/201;
all three typechecks/builds pass, targeted ESLint and diff check pass. Disposable
databases removed. Two approved migrations0017/0018 and matching metadata included,
not applied to any existing development/staging/production database. No schema
drift from generator check. One local commit only, no push/amend. Next separate
recommendation FORMAL-V2B3; stop before implementing it.

## Historical preflight stop — resolved by user approval (preserved)

2026-11-11. Accepted B1 commit `1e0bf59`. Source preflight found the explicit
Task14/migration-policy stop condition: closure has only submitted/in-signature/
signed-returned states, one unique circuit per phase and no cancellation/recovery
representation. Retaining an aborted attempt and creating another requires a
schema extension. No B2 command, migration or data mutation was implemented.

Concrete minimal proposal and exact sources:
`docs/technical/formal-v2b2.md`. Proposed cancelled enum value, partial closure
uniqueness excluding cancelled rows, and adjusted signature coherence check;
existing audit records reason/actor/time, no new table/column required. No formal
meeting uniqueness constraint. Await explicit authorization of this migration
scope before implementing the interacting B2 changes. Do not start B3, push or
amend. Documentation-only changes remain uncommitted while implementation is
stopped; no new test/build success claim.

## Previous task — FORMAL-V2B1 (accepted, preserved)

2026-11-11, accepted audit baseline `b06fddc`. First bounded backend safeguards
only: read-only anomaly inventory, retired status-only DG shortcuts, documentary
returned-letter proof, shared M4 phase guard/lock order, atomic eleven-slot opening,
closed-phase upload/meeting refusal, and removal of unproven numeric legacy fallback.

Report: `docs/technical/formal-v2b1.md`; workflow handoff:
`exploration-cache/06-workflows/FORMAL_V2B1_SAFEGUARDS.md`.
Existing generic closure participates in the M4 lock order; its readiness policy
is unchanged. Same committed supporting/letter replay remains supported.
Proof uses database version order and documentary audit, tolerating app/DB clock
skew. No migration, frontend source, B2/B3 feature, push or amend.

Verified: API1029/1029, 218 suites, zero skips/failures; API typecheck/build,
targeted ESLint and diff check pass. Independent final review found no material
issue. Disposable databases removed. One dedicated local commit, no push/amend.
Remaining next slice: FORMAL-V2B2 authoritative
meetings and interacting closure policy; do not implement it in B1.

## Previous task — FORMAL-V2A (accepted, preserved)

2026-11-11: audit/design only, against baseline `39c2e901`. Complete report:
`docs/technical/formal-v2a-audit.md`; compact source map:
`exploration-cache/06-workflows/FORMAL_V2A_AUDIT.md`.

Selected Option C, bounded backend hardening: reachable status-only DG return,
closed-M4 meeting writes, duplicate active formal meetings and readiness changes
between closure deposit/return need command fixes, not only a new read model.
Reuse generic closure, document versions and negotiation; no M3 rewrite.

Active M4 has eleven fixed slots, not the generic Mongoose OMA-FORMAL model in
the legacy reference. Missing pieces do not block DG or meeting scheduling but
currently block closure; the brief's nonblocking target must deliberately change
that old policy and verify the downstream M5 boundary.

Fresh focused verification: Admin38/38, Portal33/33, API114/114 (zero skips), on
disposable PostgreSQL removed afterward. No production source or migration changes.
No browser E2E or full build claim. One local documentation commit; no push/amend.
Recommended next task is FORMAL-V2B1 evidence/closed-phase safeguards; it has NOT
been implemented or authorized by completion of this audit. Stop at the report.

## Previous task — PRELIM-V2D (preserved)

Validated 2026-11-11 on real Chrome/Puppeteer, API/Admin/Portal and isolated
PostgreSQL. Main 26-step dossier and scenarios A-J pass after focused fixes:
business refusal409 on closed M3 and stable Portal current/historical/closed
phase deep links. No new M3 rule, schema, role or document permission.

Evidence and 21-point report: `docs/technical/prelim-v2d.md` and
`docs/qa/prelim-v2d/runtime-evidence.json`; selected mobile/laptop screenshots
are beside that evidence file. All seven staff role types plus applicant were
authenticated; read rights, forbidden commands and closure were exercised.

Final checks: Admin529/529, Portal201/201, API994/994 (no skips), all three
typechecks/builds pass, targeted ESLint0errors/0warnings and diff check pass.
Runtime/verification DBs and task services are removed/stopped. One dedicated
local correction commit only, without push/amend; preserve reference submodule.
Functional completion is supported for tested M3 scope; physical printing,
human signatures and other browsers remain outside this headless replay.

## Previous task — PRELIM-V2C (preserved)

Session: 2026-11-10. Scope: Portal M3 workflow integration after accepted
PRELIM-V2A and PRELIM-V2B. Delivery requires one dedicated local commit, without
push or amend. Preserve the independently modified reference submodule.

## Current source of truth

- Existing route: `/dossiers/:id`, composed by Portal `DossierPage` / `DossierView`.
- M3 source: `apps/portal/src/pages/requests/components/PreliminaryPhaseSection.tsx`.
- Applicant read: `GET /api/preliminary-evaluation/by-request/:requestId`.
- External actions: `GET /api/applicant/actions`; preserve existing dossier hashes.
- Foundations: `docs/technical/prelim-v2a.md` and `prelim-v2b.md`.
- Plan: `docs/superpowers/plans/2026-11-10-prelim-v2c.md`.
- Delivery report: `docs/technical/prelim-v2c.md`.
- Active maps: `../03-frontend/PORTAL_APP_MAP.md`,
  `../06-workflows/PORTAL_REQUEST_WORKFLOW.md`,
  `../06-workflows/PRELIM_V2C_PORTAL_WORKFLOW.md`.

## Integration boundaries

Five compact applicant cards: orientation, declaration, ANAC processing,
final preliminary meeting and closure. Reuse existing meeting negotiation,
prepared uploads, protected file links and request query invalidation. Distinguish
prepared/signed/final CR, both meetings, current/history, and closure progress
from official closure. No internal Admin read model, circuit, CI/DG/legal/team
evidence, internal next action or readiness blocker in applicant JSON/UI.

The narrow API correction removes the applicant declaration circuit, adds an
explicit declaration capability and compact read-only meeting history. The
staff contract is preserved. The direct declaration GET also checks applicant
ownership and returns 404 for another applicant. Closed M3 is read/download only; Formal M4 and
later-phase behavior remain outside this slice.

## Verification handoff

Verified: Portal 197/197 (21 files), API serial 993/993 (215 suites), no skips.
Portal/API typechecks and builds pass. Targeted ESLint has no errors/warnings;
diff check passes. Authenticated HTTP tests verify serialized whitelist and
ownership. Independent review found no P1/P2 remaining. Disposable DB removed.
Exact commands and limits are in the technical report. Manual browser/mobile
replay remains to be done and is separate from automated verification.

## Previous task — PRELIM-V2B (preserved handoff)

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

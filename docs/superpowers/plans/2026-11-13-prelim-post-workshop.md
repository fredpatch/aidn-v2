# PRELIM-FIX-POST-WORKSHOP implementation plan

Spec: user attachment `2386199f-c266-48a6-abab-ba5481d2a1a0`.
Baseline: `946703f`, accepted PRELIM-V2 and FORMAL-V2B2. This is a targeted
correction pass; FORMAL-V2, M3 progression/readiness and orientation rules stay
unchanged. No migration or new inbox. One dedicated local commit, no push/amend.

Short plan was presented before coding. Diagnostic inspection identified existing
report infrastructure and signed-type policy already suitable for preliminary;
the missing pieces are workspace controls/projection and applicant wording.

- [x] FIX01: failing role-render tests, then gate all opening affordances through
  existing owner/capability authority; supervisor/SU only. Keep API403 regression.
- [x] FIX02: failing queue/task tests, then project second-DG-ready proposals into
  existing Assistante DN default queue using existing server availability. Link
  phase/action; disappear after send; no expanded roles or command authority.
- [x] FIX03: failing publication lifecycle tests, then use madeAvailableAt and
  domain capability to hide publish mutation and show published date on refresh.
- [x] FIX04: held final preliminary report upload using existing meeting_report
  command/versioning; domain availability separate from supervisor scheduling.
  Admin DN upload/replace, Portal consult/download only; no signed-return semantics.
  Preserve orientation prepared→signed→final and closed-M3 read-only guarantees.
- [x] FIX05: M3 phase closure prepared/signed links remain conveniently visible
  after closure for authorized staff, with existing file policy and no applicant
  permission increase. Keep shared Formal behavior untouched.
- [x] Targeted tests first, then full API/Admin/Portal suites, all touched typechecks
  and builds, targeted ESLint and diff check. API uses disposable PostgreSQL only.
- [x] Independent review, report17 requested items, cache/acceptance mapping,
  then one local commit. T028 on-site signature stays a manual retest item.

Implementation boundaries for parallel work: final CR API/Portal; Assistante DN
queue API/Admin; remaining Admin controls/evidence. Coordinator owns integration,
disposable verification, report/cache and commit. No production/staging mutation.

# FORMAL-RECON-3 — Workshop corrections

23 November 2026. Scope: mandatory Form010, Formal meeting report lifecycle,
and authoritative Phase II signed closure. No FORMAL-V2B3 implementation.

1. **Baseline.** `51587b6978d09522e25644c2511c8320917cb800`. The existing dirty
   reference submodule is unrelated and excluded from the dedicated commit.

2. **Sources inspected.** Workshop specification and explicit single-constraint
   authorization; current-task/manifest; project architecture/data notes;
   Admin/Portal maps; FORMAL-V2A audit, B1/B2 reports and workflow notes;
   PRELIM final acceptance report. Actual source inspected: schema/migrations,
   formal-request service/types/gate evidence, shared predicates, courrier tasks,
   meeting authority/write/negotiation/report services, generic closure/readiness,
   requests cockpit, applicant actions, file authorization/grants/storage,
   deep-evaluation opening, Admin Formal workspace and Portal Formal section.
   Historical cache names referring to generic requirements/submissions do not
   describe the active PostgreSQL model.

3. **Previous gate.** The active implementation used a single
   `dg_circuit_documents.entity_type = formal_request_letter` circuit. Its
   physically verified returned evidence unlocked scheduling and closure. Eleven
   fixed supporting document slots included `form_dn_air_r2_3_f_e_010`.

4. **Gate correction.** The existing Form010 slot is now mandatory. A valid gate
   requires its current nontrashed version, matching slot URL, protected asset ID,
   correct linked ownership, nonorphan asset and physical file. A letter alone
   never unlocks progression. Form010 without a letter can complete the existing
   DG circuit and unlock scheduling. Other supporting pieces remain nonblocking.

5. **Historical courrier identity.** No active `formalRequestCourrierId` field
   was renamed or deleted. The existing legacy-named circuit remains the sole
   Formal DG circuit. Original Form010 stays slot-owned; the circuit source
   version references that actual asset with exact slot/version/source IDs in
   `FORMAL_GATE_SUBMITTED`. The real signed return remains a distinct
   circuit-owned asset/version with B1 return authenticity. Optional letters
   retain their own real circuit-owned versions and projection, including old
   upload audits that lack `letterVersionId`. No copied or invented evidence.

6. **Requirements/configuration.** There is no active generic
   `DocumentRequirement`, `DocumentSubmission` or `requirementLevel` model to
   migrate. `FORMAL_GATE_SLOT` identifies the existing enum slot; shared letter
   expectation now produces no required applicant action. All eleven fixed slots
   and existing document upload/version conventions remain. No seed backfill.

7. **DG/meeting guards.** Printing/returning the Formal circuit verifies that
   its source is the actual Form010 submission. Scheduling requires the current
   Form010 and authentic returned circuit evidence. Queues suppress letter-only
   actions. Existing roles, circuit statuses and one circuit identity remain.
   The cockpit uses batch evidence reads; it directs unproven historical forms
   to applicant resubmission, rather than advertising blocked DG work.

8. **Formal CR.** Held authoritative Formal meeting → DN prepared upload →
   owning applicant signed return → supervisor/SU final upload. Prepared report
   replacement freezes after signature; finalization requires both current,
   nontrashed, correctly linked physical source documents. Final endpoint:
   `POST /api/meetings/:id/final-report` with `{uploadAssetId}`. Existing
   `meeting_report`, `meeting_report_signed`, `orientation_report_final` owners
   hold three distinct assets/version chains keyed by the actual Formal meeting
   ID. No Formal on-site shortcut. Final audit links to the correct dossier.

9. **Phase II closure.** Generic closure commands remain unchanged. Draft and
   in-circuit states keep M4 open. Only the actual signed return atomically
   records signed closure evidence, closes M4 and writes closure audits. Return
   revalidates current readiness under existing locks. New tests cover missing
   physical upload, draft reuse refusal, replay without duplicate versions/close,
   M5 unavailable before closure and existing M5 opening afterward. The active
   implementation has no separate recevability artifact/command to remodel.

10. **Admin.** Form010 is labelled mandatory, official letter optional. Scheduling
    uses verified gate return rather than letter status or checklist completion.
    Prepared/signed/final report evidence is readable, final is authoritative,
    and the final upload uses the backend capability and supervisor authority.
    Closure uses existing server readiness. Historical resubmission directs the
    task to the applicant. Existing negotiation/outcome behavior is retained.

11. **Portal.** Form010 mandatory/letter optional wording; supporting count is
    informational. The owning applicant uploads signed Formal CR through the
    existing signed-report route. Final evidence is readable/downloadable with
    no signature action. Closed/frozen phases hide mutation controls, including
    stale capabilities. A historical submitted Form010 without provenance gets
    an explicit real-file resubmission control through the existing document
    endpoint; the previous version remains preserved.

12. **Authorization.** Applicant evidence remains owner-scoped; foreign applicant
    returns404. Prepared DN authority remains unchanged; finalization is
    supervisor/SU. Reception/assistant DG receive a narrow file/grant permission
    for exactly the audited current Form010 slot asset, enabling printing.
    Ordinary M4 supporting assets remain denied to those roles. Closed M4
    commands and projections remain immutable/read-only. No new role/category.

13. **Schema impact.** User explicitly authorized widening only
    `meetings_final_cr_coherent`: Formal must be held with prepared and signed
    references before final fields may be populated. Orientation and preliminary
    conditions are logically unchanged; signed-report CHECK is untouched.

14. **Migration.** `0020_formal_report_signed_return.sql`, journal and snapshot.
    Invariant test proves the snapshot differs only in that CHECK and metadata
    identity, and rejects data/table/column/enum changes. Full migration replay
    uses newly created loopback disposable PostgreSQL databases, then drops them.
    Drizzle generation reports no schema drift. Development/staging untouched.

15. **Historical compatibility.** Closed M4 stays closed/read-only, and existing
    M5 availability is not retroactively re-gated. Open dossiers require real
    current Form010. A real new upload restarts the same circuit and preserves
    legacy letter evidence. An already-submitted historical Form010 without
    provenance exposes `gateNeedsResubmission`; only an explicit new real upload
    can repair that state. Valid submission provenance survives its signed
    return, so a valid completed gate cannot be replaced through this exception.
    Nothing is adopted/backfilled automatically at read time. This compatibility
    behavior was documented in the conversation before implementation.

16. **Regression coverage.** Gate matrix (neither/letter-only/form-only/both),
    real source ownership/provenance/file tampering, legacy letter and existing
    Form010 resubmission, narrow DG file/grant access, full Formal CR lifecycle,
    foreign applicant, missing prepared/signed/final evidence, replay/concurrency,
    authoritative meeting/closed guards, M4 closure/M5 transition, schema scope,
    applicant action wording, Admin/Portal workflow, orientation/preliminary.

17. **Complete totals.** See the final verification record below. Shared has no
    standalone test script: its changed predicates are exercised by the API
    shared-contract tests; shared also participates in typecheck/build.

18. **Static/build checks.** Workspace typecheck/build, changed/new TypeScript
    ESLint and Git diff checks are recorded below. Existing Vite bundle-size
    warnings are nonblocking. No browser acceptance is inferred from unit tests.

19. **Limits.** Existing unproven/ambiguous historical evidence is not repaired
    silently. Meeting authority recovery and unsigned closure cancellation retain
    their existing explicit mechanisms. No generic workflow engine, additional
    DG decision, dashboard, notification, recevability or M5 redesign.

20. **Manual browser retest.** On a test environment after normal migration:
    (a) missing010 with/without letter cannot progress;
    (b) Form010 alone can be printed/read by Reception/assistant DG, returned and
    scheduled; other M4 files remain denied to them;
    (c) optional letter is preserved before/after Form010;
    (d) held Formal meeting prepared → owner signed → supervisor final, including
    refresh, download, foreign-owner denial and replacement freeze;
    (e) closure draft/circuit do not close M4, signed return closes once and M5
    becomes available;
    (f) historical real010 resubmission and old letter remain readable;
    (g) closed M4, orientation and preliminary remain unchanged. Not replayed in
    a browser during this implementation.

21. **Delivery.** One dedicated local commit; SHA supplied in the final response.
    No push or amend. Stop after FORMAL-RECON-3, before FORMAL-V2B3.

## Final verification record

- API: **1119/1119**,226 suites,0failed/0skipped/0cancelled. Full serial run
  with `node --import tsx --test --test-concurrency=1 "src/**/*.test.ts"`, from
  `apps/api`, against a task-owned fresh migrated disposable PostgreSQL database.
  All migrations including0020 replayed; system test configuration seeded only
  in that disposable database; database dropped afterward.
- Admin: **564/564**,57 files, full Vitest run with two workers.
- Portal: **213/213**,22 files, full Vitest run with two workers.
- Total: **1896 passing tests**. Shared-contract tests run within API; shared
  package has no separate test script.
- `npm run typecheck`: all four workspaces pass.
- `npm run build`: shared/API/Admin/Portal pass. Existing Vite large-chunk
  warnings remain; no build errors.
- Targeted ESLint: all changed/new application and shared TypeScript/TSX pass.
- `git -c core.safecrlf=false diff --check --ignore-submodules=all`: passes.
- `npx drizzle-kit generate --config drizzle.config.ts`: no schema changes,
  nothing to migrate. Migration invariant test proves only the authorized CHECK
  differs in0020 snapshot.
- Cockpit query count:37 without viewer/38 with viewer, constant for one and
  four seeded dossiers; no per-dossier evidence query. Courier source proofs
  likewise use batch reads.
- Independent review: historical letter preservation, explicit real Form010
  resubmission, narrow DG source authorization and repair-task ownership all
  verified. Final review found no remaining actionable issue.
- Earlier integration failures were traced to outdated physical/gate fixtures,
  route inventories, a reader/transaction type mismatch, and the new final
  audit missing its dossier link; fixes have focused regression coverage and
  the final complete green runs above. Manual browser retest remains separate.

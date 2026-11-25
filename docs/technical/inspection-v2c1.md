# INSPECTION-V2C1 — Plan backend foundation

25 November 2026. This implements C1 only: transmission/read/version/security foundation. Applicant responses and Finance gating remain for C2; no final Admin/Portal UI or later inspection workflow is implemented.

## 1. Baseline and working scope

Baseline SHA: `4926104144c5050402784e2c811afc4019e33586`.
Dedicated local branch: `codex/inspection-v2c1`; no merge or push.

Authority: user C1 attachment `96f419b8-8ece-408b-9047-2470d1593bb7`, superseding the older two-table/draft interpretation. DN transmits a PDF already prepared/validated outside AIDN. Upload is transmission, with no internal authoring/CI approval/publication step.

Existing demonstration seeder, artifacts and dirty reference submodule are preserved and excluded from the C1 commit. Prior uncommitted V2A audit/catalog and V2B planning documents remain untouched/excluded; their rules are restated here so the implementation report is self-contained.

## 2. Files/cache inspected

Inspected the revised V2B plan and V2A audit; active site-inspection route/controller/service/types/projection; schema and Drizzle migration journal/snapshot; upload attachment/intake/content validation, maintenance and storage context; file context/policy/grants/content delivery; generic meeting scheduling/rescheduling/locking; dossier-open guards/route inventory; generic payment attachment/decision/queue semantics. Cache context consulted: tasks/current-task, active-session/current-task and manifest; historical/reference source is not current authority.

Implementation lives in `apps/api/src/modules/site-inspection/audit-plan/` (types, service, guard, controller and HTTP/DB tests), with focused extensions in the existing files above. Schema constraints also have `shared/db/inspection-audit-plans.schema.test.ts`; file security has `modules/files/inspection-audit-plan-access*.test.ts`.

## 3. Migration created

`apps/api/drizzle/0022_inspection_v2c1_audit_plans.sql`, its 0022 snapshot and journal entry.

Only one new table and one append to existing document_owner_type (`inspection_audit_plan`); existing tables/constraints/status enums are not changed. The enum is not used by a subsequent SQL data expression within this migration, so it replays safely in the existing per-migration transaction runner.

No backfill, synthetic plan/response, production/development/demo migration or reopening. Fresh PostgreSQL replay is performed only on disposable local databases, removed afterward. Apply 0022 to the intended environment before using new M6 plan reads/uploads there.

## 4. Exact table and constraints

`inspection_audit_plans`: id, phase_id, version_number, document_version_id, planned_start_at, planned_end_at, location, scope, assigned_inspector_id, uploaded_by, uploaded_at, applicant_status, applicant_comment, responded_by_applicant_id, responded_at, superseded_at, site_visit_id.

- Six foreign keys: phases, document_versions, assigned inspector/users, uploader/users, response actor/**applicants**, site visit/meetings.
- Unique `(phase_id,version_number)` and unique phase WHERE superseded_at IS NULL.
- Unique document binding and unique nonnull site_visit binding.
- Positive ordinal, optional end strictly later than start, nonwhitespace location/scope bounded to 500/4000 characters.
- Three status values: pending_response, confirmed, revision_requested; coherent response branches.
- Pending has no response/comment/site_visit. Confirmed requires applicant/time/site_visit and no comment. Revision requires applicant/time/nonblank reason ≤2000 characters and no site_visit.

superseded_at is independent of applicant_status: old response kind/reason/time remain unchanged. C1 commands write pending_response only; schema readiness for future responses is not a C2 endpoint.

## 5. Document owner integration

Owner `inspection_audit_plan`, ownerId = the transmitted plan row ID. Reuses upload_assets, exact document_versions binding/current uniqueness, existing PDF intake, protected file delivery and canonical M6 `audit-plans` storage category. No parallel file subsystem.

Pinned document/asset verification checks owner/type/id, current/untrashed document, matching stable address, exact linked asset, nonorphaned state and PDF MIME. Upload additionally validates actual file existence, size and content with the existing intake primitive before commit. It does not inspect semantic PDF text or certify external signatures.

Generic trashCurrentVersions rejects this owner; generic SU link/relink refuses it as source or target. Source protection also appears in the SQL UPDATE predicate so a stale maintenance preflight cannot overwrite a concurrent plan attachment. Inventory found no runtime generic restore/hard-delete API to extend. Unrelated owners retain their existing behavior.

## 6. Upload endpoint/service

`POST /api/site-inspection/phases/:phaseId/audit-plans`, DN agent/supervisor/SU only.

```json
{
  "uploadAssetId": 123,
  "expectedCurrentPlanId": null,
  "plannedStartAt": "2030-01-15T08:00:00Z",
  "plannedEndAt": "2030-01-15T16:00:00Z",
  "location": "Hangar Libreville",
  "scope": "Inspection de maintenance",
  "assignedInspectorId": 42
}
```

Use actual IDs, an uploaded real PDF and the exact current plan ID when replacing a version. End may be null. Successful response is 201 with planId/versionNumber/documentVersionId/documentAddress and the DN view. No second publication command exists.

The service parses IDs, explicit-offset dates and bounded text, rechecks actual active DN/SU uploader, and validates active selected inspector against the current operational role. New DB/API naming is neutral assignedInspectorId; no new r3/CI field or approval role is introduced. Upload attachment ownership remains the existing server-side rule.

## 7. Versioning, concurrency and rollback

Payment FOR UPDATE is the existing serialization root, followed by dossier openness, phase lock, plan rows and asset lock. Reserve a plan serial ID to insert its polymorphic document owner and nonnull pinned document in one transaction. Supersede the old row before inserting the new active row to satisfy partial uniqueness; commit version/link/audits together.

Ordinal allocation uses historical version numbers only for numbering. Stale expectedCurrentPlanId returns 409 AUDIT_PLAN_STALE. Concurrent requests with the same expectation produce one coherent new current row and a stale conflict; no duplicate V2. Exact same current asset/metadata retry returns the committed row without a new version/audit.

Only superseded_at changes on the old plan; old document, metadata, response actor/kind/comment/time and siteVisitId are retained. Audit-failure regression proves supersession, new document, new plan and asset link all roll back together.

## 8. Freeze behavior

After existing invoice URL/time, proof/validation/rejection evidence or advanced payment state, new plan upload returns explicit frozen 409. This conservative boundary prevents retrospective planning; it does not alter existing invoice/proof/payment evidence or their commands.

Closed M6/dossier or already-existing M7 also refuses upload. C1 does not add a first-invoice eligibility gate: invoices can still follow the legacy entry until C2. A standalone C1 rollout is not the completed FB-16–19 business workflow.

## 9. Current selection and integrity

`loadCurrentAuditPlan` selects `phase_id AND superseded_at IS NULL`. No MAX(id), latest-file or historical-confirmed fallback. Multiple active rows or history with no active row fails explicitly; the database index protects ordinary active uniqueness.

Missing/broken current physical evidence yields no documentAddress and an integrity blocker; it does not select an older file. New transmission of genuine evidence is possible while otherwise eligible. No read-side insertion, recovery or hidden backfill.

## 10. File access

DN agent/supervisor/SU can open current and retained historical plans. Owning applicant can open only the verified current plan. Foreign applicant is denied; known superseded asset IDs do not help. Finance/R3/assistants/Reception receive no new plan-file rights in C1.

Context resolution follows pinned plan/document/asset→phase→request; it is not the generic broad M6 staff policy. Broken plan evidence fails closed even for SU instead of using its old unresolvable-file fallback.

## 11. Native grant protection

For this owner only, content delivery re-verifies the signed grant subject and live plan audience before streaming. Uses authenticated signed identity rather than ambiguous Admin/Portal cookies; existing grant format/verifier contract and other owners remain unchanged.

An owner-applicant V1 grant issued before V2 fails after supersession. DN/SU historical grants remain authorized via actual active roles. Already-downloaded bytes are not revocable, and no such claim is made.

## 12. Managed scheduling boundary

Shared scheduleMeeting and rescheduleMeeting consult plan existence under the payment-first serialization lock for M6. A phase with a plan refuses independent legacy planning edits through both generic and dedicated paths with AUDIT_PLAN_MANAGED_SCHEDULE.

No site_visit is created by C1. No held/opinion behavior changes. M3/M4 paths retain their existing policies. A preexisting M6 visit conflicts with a new C1 transmission and is explicitly preserved/refused rather than adopted, retired or repaired by a recovery engine.

## 13. Historical compatibility

Open/uninvoiced M6 without a conflicting legacy visit can receive a real new plan. Existing invoice/payment without plan is retained, no backfill; plan upload freezes but existing financial progression remains unchanged. Existing scheduled/held evidence is not converted into a confirmed plan. Closed M6 and M7 progression are not reopened.

Future recovery should start from an actual read-only inventory, not hypothetical synthetic planning. No user historical dossiers were inventoried or modified by this task; test fixtures are disposable.

## 14. Audit events

Only AUDIT_PLAN_UPLOADED and AUDIT_PLAN_SUPERSEDED are added. Actual DN actor, explicit request/phase/plan identity, version number, pinned document, actual asset and previous/replacement plan identities are recorded transactionally; supersession includes timestamp.

The old-plan supersession payload references its old document/asset, not the replacement asset. Core state remains in the plan row. No CONFIRMED or REVISION_REQUESTED event/command exists in C1.

## 15. DN read model

Existing M6 bundle adds currentAuditPlan, auditPlanHistory, planningStage, planningBlocker and capabilities.canUploadPlan for actual DN/SU viewers. Views include requested metadata/uploader/status/comment/response/supersession/visit linkage and protected document reference. History excludes the current row.

Derived stages: plan_required, awaiting_applicant_response, historical_continuation, read_only. No persisted extra phase statuses or C2 invoice/response readiness. Other staff audiences retain the existing bundle without new internal plan fields.

## 16. Applicant projection

Owner receives only currentAuditPlan: planId, versionNumber, documentVersionId/address, dates, location, scope, uploadedAt and applicantStatus. History, superseded IDs, uploader/inspector internal IDs, response actor/comment/internal linkage and filesystem details are excluded by explicit whitelist. Foreign dossier returns 404.

No confirm/revision capabilities or endpoints are exposed. Existing Portal UI is not extended yet; C3 will consume this additive read contract. Existing invoice/proof projection and UI behavior remain unchanged.

## 17. Tests added and test-first evidence

- Schema contract and real PostgreSQL constraints: exact model/actor FK, unique active/version/document/visit bindings, positivity/date/text/status shapes and response retention.
- Real HTTP/DB transmission: role matrix, V1/V2, exact retry, stale/concurrent upload, closed dossier/phase/M7/financial freeze, real invalid/foreign/linked assets, legacy visit preservation, current-only applicant fields and absent C2 routes.
- Transaction rollback: injected audit failure leaves prior current version intact and incoming document/asset unlinked; historical revision reason/actor/time preserved on successful supersession.
- File policy/context/grants/storage and real HTTP/DB access: current/history audiences, corrupt pin fails closed, prior applicant grant revoked by V2, generic trash/source/target relink denial and actual lock-barrier stale-SU race.
- Managed schedule and reschedule rejection through real routes; existing route guard inventory updated only after closed-dossier tests proved protection.

Initial HTTP tests failed 404 on the absent upload command; schema tests failed on absent model/owner; file tests exposed missing audience/race protections before implementation. Later integration fixture fixes respected existing upload error concealment and the actual reschedule payload name.

## 18. Verification results

Fresh final results:

| Check | Result |
|---|---|
| API full, disposable migrated PostgreSQL | **1159/1159**, 232 suites, 0 failed/cancelled/skipped/todo; 155.52 s |
| Admin full | **579/579**, 58 files |
| Portal full | **214/214**, 22 files |
| Total | **1952 passing tests** |
| Workspace typecheck/build | Passed |
| Touched/new API ESLint | Passed |
| Diff whitespace check | Passed |
| Fresh migration replay through0022 | Passed; disposable database removed |
| Drizzle drift | No schema changes, nothing to migrate |

Final logs: `.superpowers/inspection-c1-full-25992.log`, `inspection-c1-admin-full.log`, `inspection-c1-portal-full.log`, `inspection-c1-typecheck-final.log`, `inspection-c1-build.log`, `inspection-c1-eslint-final.log`, `inspection-c1-drift.log`. No secrets printed; disposable database removal confirmed by runner completion.

The first full API run was 1158/1159 with only the new route missing from the closed-dossier inventory; that expected inventory update and its HTTP guard matrix were verified before the final full rerun above. No production behavior was weakened to make the inventory pass.

Commands:

```powershell
# apps/api, DATABASE_URL overridden to a new disposable loopback database:
node --import tsx src/scripts/migrate.ts
node --import tsx src/scripts/seed-system-parameters.ts
node --import tsx --test --test-concurrency=1 "src/**/*.test.ts"
# Disposable user 1 fixture only, for existing suite FK requirements.

npm test --workspace=apps/admin -- --maxWorkers=2 --minWorkers=2
npm test --workspace=apps/portal -- --maxWorkers=2 --minWorkers=2
npm run typecheck
npm run build
# targeted npx eslint over touched/new API source/test files
# apps/api:
npx drizzle-kit generate --config drizzle.config.ts
git diff --check
```

## 19. Review and quality scope

Independent whole-change review found no material issue in schema, upload concurrency/freeze/rollback, current-only file projection/grants, generic mutation protection or managed scheduling. Root integration ran the suites; reviewer did not claim an independent full run. New-owner fixes are scoped rather than a general file/payment refactor.

Build logs retain existing Vite bundle-size advisories and test logs existing React Router future-flag warnings; these are not failing checks. No unrelated issue was repaired.

## 20. Known limits / stop at C1

No applicant confirmation/revision command/reason form, confirmation-derived visit, Finance gate/queue filtering, final Admin/Portal plan UI or FB-20–25 change. Schema response fixtures are not production response functionality. Later legacy opinion/closure mismatches remain.

The migration has not been applied to the demonstration database or staging. No browser E2E replay is claimed; C1 is backend foundation and the existing demo dossier remains untouched. Read/write physical evidence checks cannot prevent out-of-band filesystem deletion after a commit.

## 21. Local commit

One dedicated local commit on codex/inspection-v2c1 contains this C1 report, scoped source/migration/tests and current-task cache handoff. Its exact SHA is returned in the delivery message and can be read with `git log -1 --oneline`; the report cannot embed its own content-addressed commit SHA. No push/merge/amend. Stop after C1.

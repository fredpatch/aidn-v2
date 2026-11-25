# INSPECTION-V2C2 — Applicant response and first-invoice gate

25 November 2026. C2 only: applicant response, confirmation-derived visit, first M6 invoice gate and server work discovery. C3 UI/browser acceptance and FB-20–25 remain deferred.

## 1. Baseline SHA

`60a17a088c522d4cd1911e868bf3660473d58415`, local branch `codex/inspection-v2c2`.

## 2. C1 foundation reused

C1 commit `60a17a0`, [C1 report](inspection-v2c1.md). The existing one-table inspection_audit_plans model and migration0022 are reused unchanged. No new schema, migration, confirmation table or response-history table. Superseded rows retain real response/document evidence.

## 3. Files/cache inspected

Authority: user C2 attachment `5a786489-7e92-46cf-9ac5-bb7f792cdea9`; revised V2B plan and C1 report/cache. Active sources inspected: audit-plan service/controller/types/guard; M6 bundle and applicant projection; meeting insertion/slot/confirmation primitives; shared invoice/proof/decision services and Finance queue; applicant action rows/policy/shared contracts; cockpit facts/next-action; file/grant integrity and schema. Prior audit/planning artifacts, demo seeder/assets and dirty reference submodule remain preserved/excluded.

New modules under `apps/api/src/modules/site-inspection/audit-plan/`: response, facts, evidence, invoice and view, with real HTTP/DB tests. Existing integration files are extended without a generic workflow framework. Cache mapping: `exploration-cache/06-workflows/INSPECTION_V2C2_RESPONSE_FINANCE.md`.

## 4. Applicant response endpoints

```text
POST /api/site-inspection/audit-plans/:planId/confirm
{ "expectedDocumentVersionId": 123 }

POST /api/site-inspection/audit-plans/:planId/request-revision
{ "expectedDocumentVersionId": 123, "applicantComment": "Motif" }
```

Applicant authentication only. Unknown/body-controlled identities, status, schedule or siteVisitId are rejected; plan/request/phase/owner are resolved server-side. Confirmation/revision returns the safe applicant plan projection, not the internal row/history.

## 5. Ownership/security

Resolve plan→phase→request→applicant; check ownership before revealing state, then recheck under request SHARE lock. Foreign and nonexistent plans both return 404. Staff/DN/SU/Finance tokens cannot perform applicant responses. Require open dossier/M6, no M7 progression, exact current nonsuperseded plan/document and valid pinned physical PDF evidence. A stale target gets explicit 409; no redirection to the latest version.

Shared facts select superseded_at IS NULL, never latest confirmed history/file. Shared batched physical evidence validates document owner/current/untrashed status, exact linked nonorphaned asset/address, actual file/type/size using existing intake checks. Missing evidence never erases an earlier response or activates an older plan.

## 6. Response immutability

Pending accepts one actual response. Exact same current confirm returns original respondedAt/visit with no new audit. Exact same normalized revision reason returns the original response; another reason or opposite action returns 409. Superseded/closed targets cannot be newly answered. DN/SU have no reset, convert-to-confirmed or on-behalf route.

## 7. Revision reason

Trimmed, nonblank, max2000 characters; empty/spaces/tabs/newlines and oversize are rejected. Persist revision_requested, actual applicant/time and exact normalized comment, siteVisitId NULL. DN sees that reason. Rework and internal validation remain outside AIDN; only a new transmitted version permits a new response. No negotiation/thread/DN reply or CI approval model.

## 8. Confirmation and site_visit

Payment FOR UPDATE → dossier SHARE → phase UPDATE → plan rows → meeting/evidence locks. Confirmation creates exactly one site_visit through existing transaction-aware insertion/slot primitives, using the plan's phase/start/location/assigned inspector; records confirmed response/siteVisitId and audits in the same transaction. No nested public scheduling transaction or forged staff actor.

Existing site_visit confirmation_status semantics stay not_required through the shared meeting helper and existing SQL constraint. That field is not audit-plan acceptance evidence. Plan row owns business confirmation. Pending response with conflicting nonretired legacy visit fails explicitly rather than adopting/duplicating it.

## 9. Slot conflicts and failures

Existing MEETING_SLOT_CONFLICT is returned if another mission occupies the inspector's exact slot. Transaction rollback leaves pending_response, no respondedAt/siteVisitId, no new visit and no Finance permission. No automatic rescheduling/counterproposal is introduced.

## 10. New version invalidates readiness

Before invoicing, V2 supersedes V1 without overwriting V1 response/comment/actor/time/document/siteVisitId. Only V1's exact linked scheduled visit is retired as rescheduled. Held/terminal/missing incompatible linkage is refused and retained; unlinked legacy visits are not recovered/adopted. V2 starts pending with no visit; its actual confirmation creates a new visit, including unchanged date cases.

First invoice freezes further versions. Upload, response and invoice share the payment serialization root, preventing stale V1 invoicing after V2 commits. Managed direct scheduling/rescheduling guards remain enforced.

## 11. Authoritative Finance policy

`loadInspectionInvoiceDecisions` is the shared server decision for first issuance: dossier/M6 open, no M7, one current plan confirmed by actual dossier owner, valid physical document, awaiting_invoice and no issued financial evidence. Its linked visit is checked as integrity evidence, not a separately maintained business workflow. The same batch decision drives queue, read-model capability and cockpit.

## 12. Lowest shared invoice guard

`attachPaymentInvoice(..., 'M6', ...)` invokes `assertInspectionFirstInvoice` inside its existing payment transaction, after authoritative locks and before incoming file/version/payment mutation. Direct service and HTTP paths therefore both refuse unconfirmed first issuance.

Operation comes from persisted payment state/evidence, never client initial/replacement/legacy flags. Existing issued-payment states with invoice URL retain replacement even when a historical optional invoice-upload timestamp is absent. awaiting_invoice always takes the gate; inconsistent state or retained issued document evidence fails explicitly.

## 13. Finance queue

Unconfirmed M6 awaiting_invoice items are omitted from invoice_to_send and counts. Confirmed current plans appear; V2 transmission removes the task until V2 confirms. No informational bucket added. Existing awaiting_applicant/proof_to_validate/done/inactive and historical invoiced/paid rows remain.

## 14. Finance aging

New-flow M6 first-invoice age/stepSince uses exact current respondedAt. Planning waits do not count against Finance. V2 confirmation restarts eligibility age. M5/M7 aging is unchanged. Tests compare UTC evidence explicitly rather than interpreting timestamp-without-time-zone through a local raw-pg parser.

## 15. Cockpit/actions/read model

Backend next action: no plan→DN; pending valid plan→applicant; revision_requested→DN with exact reason; confirmed and eligible→Finance. No premature Facture à transmettre.

New applicant action `respond_inspection_audit_plan` carries exact planId/documentVersionId for own current pending valid plan; disappears after response/supersession/closure/integrity failure or conflicting progression. No action for a historical response. Shared action key/copy contract is extended minimally; no response buttons/modal/final UI added.

Applicant current-plan projection adds own comment/respondedAt and canConfirmPlan/canRequestRevision. Pending valid/open has true/true; responded/closed/invalid has false/false. No history/uploader/inspector internal IDs. DN sees current reason/status/time but cannot override it. Finance receives an actor-aware canSendInvoice capability without internal plan/history; R3 has no new rights.

## 16. Audit events/binding

AUDIT_PLAN_CONFIRMED and AUDIT_PLAN_REVISION_REQUESTED include request/phase/plan/version/pinned document, actual applicant and respondedAt. Confirm includes siteVisitId; revision includes normalized reason. MEETING_SCHEDULED uses actual applicant actor and source audit_plan_confirmation. All commit with the response; replays add no duplicate audit.

First M6 INVOICE_UPLOADED adds planId/versionNumber/documentVersionId/respondedAt to the existing payload. No new invoice-plan table or synthetic confirmation.

## 17. Historical policy

New-flow open/uninvoiced M6 uses genuine responses/gate. Existing invoice/payment without plan continues original replacement/proof/review/validation/rejection; no plan/response backfill. Closed M6/M7 progression stays preserved. Legacy visits never imply plan acceptance; conflicts fail explicitly without a recovery engine.

## 18. Payment preservation proof

Real HTTP/service tests cover invoice replacement, proof upload/replacement, request_new_proof with mandatory rejection reason, validation and validated/rejected immutability for historical M6 without plan. Proof/review are not re-gated on plan. Optional historical invoice date absence was separately exposed with a failing regression and preserved. Existing M5/M7 and M3/M4 suites remain verification gates.

## 19. Tests added

- Response HTTP/DB: owner/privacy/internal-role denial, stale document/version, closed/M7/broken evidence, normalized immutable reasons, exact replay, matching visit, slot rollback and conflicting legacy visit.
- Version invalidation: exact linked retirement, preserved V1 response, V2 pending/confirm, held linkage refused.
- Finance HTTP/shared-service: no plan/pending/revision/old response/broken file/foreign owner/malformed financial state refused before mutation; valid confirmed invoice/audit and queue aging; historical payment continuation.
- Independent DB payment-lock barriers: duplicate/opposite responses, response versus V2, V2 versus first invoice; coherent winner, no stale invoice/duplicate visit/overwritten reason/deadlock. No timing sleeps used as race evidence.
- Action/cockpit policy and DB: owner refs, state disappearance, exact DN reason, bounded batched query counts rather than N+1. Shared and Portal action contract compatibility.

## 20. Full verification totals

| Verification | Fresh final result |
|---|---|
| API full, migrated disposable PostgreSQL | **1179/1179**, 234 suites, 0 failed/cancelled/skipped/todo; 168.78 s |
| Admin full | **579/579**, 58 files |
| Portal full | **214/214**, 22 files |
| Total | **1972 passing tests** |

Logs: `.superpowers/inspection-c2-full-27848.log`, `inspection-c2-admin-full.log`, `inspection-c2-portal-full.log`. Temporary PostgreSQL removal is confirmed by runner completion. No demonstration/staging database used.

First full API run:1178/1179, sole failure a static meeting-confirmation ownership rule. Production code now calls existing meeting policy helpers rather than bypassing/weakening that rule; final full rerun supersedes the first result.

## 21. Typecheck/build/lint/diff/drift

Workspace typecheck/build, targeted lint and diff whitespace checks pass. Existing Vite bundle-size and React Router future-flag advisories are retained. Fresh disposable migration replay through0022 passes; no new migration or schema diff. Drizzle reports no schema changes.

Logs: `.superpowers/inspection-c2-typecheck-final.log`, `inspection-c2-build-final.log`, `inspection-c2-eslint-final.log`, `inspection-c2-drift.log`.

Commands: serial API `node --import tsx --test --test-concurrency=1 "src/**/*.test.ts"` from apps/api with disposable DATABASE_URL; full Admin/Portal Vitest with two workers; root npm run typecheck/build; targeted npx eslint; git diff --check; apps/api npx drizzle-kit generate --config drizzle.config.ts.

## 22. Review and limitations

Independent whole-change and final-delta review found no material issue. No browser acceptance claimed; C3 owns final Admin/Portal UI and browser replay. Only minimal action copy/contract compatibility is changed in Portal. No FB-20–25, legacy opinion/auto-close, post-invoice replanning or CI role redesign.

No migration0022 or later is applied to the demonstration database. Demo dossier/assets, prior untracked audit/plan docs and dirty reference submodule remain preserved/excluded. Physical evidence checks cannot prevent out-of-band file removal after commit.

## 23. Local commit

One dedicated local commit on codex/inspection-v2c2; no push/merge/amend. Its exact SHA is returned in the delivery message (`git log -1 --oneline` identifies the commit containing this report). Stop after C2.

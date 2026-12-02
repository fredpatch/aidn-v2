# INSPECTION-V2B — Revised Planning FB-16 → FB-19

> **Planning / design only.** This revised report replaces the earlier INSPECTION-V2B design in full. Do not execute its implementation checklists without a separate request. No application source, migration or commit is created by this task.

**Goal:** Transmit an already externally validated audit-plan PDF, record the owning applicant's confirmation or reasoned revision request, gate the first M6 invoice on the current confirmation, and preserve existing payment-proof behavior.

**Architecture:** One `inspection_audit_plans` row per transmitted version. Document content is authoritative; metadata supports display/scheduling. Applicant response is immutable once recorded. A separate supersession timestamp preserves the historical response. Confirmation creates the matching existing site_visit atomically.

**Tech stack:** Existing TypeScript/Express, Drizzle/PostgreSQL, upload_assets/document_versions, protected files/grants, React Admin/Portal, Node DB/HTTP tests and Vitest. No new dependency or generic workflow engine.

**Authority:** Revised user attachment `6461ac23-7171-4879-8e47-ae6f4ca4a138/Pasted text.txt`; workshop FB-16–19; technical baseline [INSPECTION-V2A](../../technical/inspection-v2a-audit.md). The previous two-table, draft/publication, confirm-only and Portal history recommendations are withdrawn.

## 1. Baseline, scope and inspected sources

Baseline SHA: **`4926104144c5050402784e2c811afc4019e33586`**.

The technical baseline remains V2A: M6 currently creates awaiting_invoice at opening, DN schedules independently, and Finance can invoice immediately. Payment attachments/review are reusable. Audit-plan content and applicant response do not exist today.

Business process:

```text
Outside AIDN:
DN prepares plan → Chef Inspecteur validates it

Inside AIDN:
DN uploads/transmits already validated V1
→ owner applicant confirms OR requests revision with mandatory reason
   confirmed → matching visit + Finance eligibility
   revision requested → Finance blocked; DN reworks/revalidates outside AIDN
→ DN uploads/transmits V2 → applicant responds to V2
→ Finance invoice → existing proof/review/replacement/validation
```

This is not in-app authoring or internal approval. No CI validation state/action/table, internal negotiation, draft, separate publication action, applicant counterproposal, DN reply thread or response override is proposed. FB-20–25 remain unchanged/pending; existing legacy opinion-driven closure and current CI/R3 operational rights are not redesigned here. Site-visit linkage is included only to prevent independent planning dates and ensure atomic confirmation.

### Global constraints

- One table for transmitted plan versions; no header or separate response table.
- PDF is authoritative business content. Do not parse/validate its text against tracking metadata.
- `assigned_inspector_id` is the new schema name; no new field named after legacy r3_agent.
- Only owner applicant can respond; DN/SU cannot confirm or rewrite a response for them.
- New current version always requires a new response; old response evidence is never reused.
- Freeze new versions after invoice issuance; no post-invoice replanning/payment-transfer design.
- Preserve M5/M7 payments, M3/M4 negotiations, actual historical evidence and existing payment-proof behavior.
- No fabricated plan/response, automatic reopening, deletion/backfill, new role redesign or generic recovery engine.
- This task writes documentation only and performs no commits.

Sources inspected/reused (repository-relative):

| Area | Existing files / decisive baseline |
|---|---|
| M6 | `apps/api/src/modules/site-inspection/site-inspection.service.ts:64` opening/payment; `:170` payment delegation; `:204` scheduling; route/controller/types and applicant-view.ts |
| Payments | `apps/api/src/modules/payments/payment-documents.ts:25` payment-first lock, `:45` invoice, `:108` proof; payment-decisions.ts; payment-rejection-input.ts; finance-queue.ts/types |
| Meetings | `apps/api/src/modules/meetings/meeting-write.ts:34` lock and `:65` insert/slot constraint; meetings.service.ts schedule/reschedule; meeting-confirmation.ts; existing applicant command/audit patterns |
| Schema | `apps/api/src/shared/db/schema.ts`: phases/payments/meetings, document_versions, upload_assets, users/applicants/audit logs; V2A replayed [catalog](../../qa/inspection-v2a/postgres-schema.json) |
| Files/storage | `apps/api/src/modules/uploads/upload-attachment.ts`, uploads.types.ts, uploads.service.ts:15 SU link/relink, storage-context.ts; `apps/api/src/modules/files/file-context.ts`, file-access.policy.ts, file-grant.ts, files.controller.ts, files.service.ts, stored-file.ts, relocate-asset.ts |
| Discovery/audit | requests/requests.service.ts and cockpit-next-action.ts; applicant-actions module; auth/auth.service.ts:20 supports actual applicantId actor and transaction; auth/audit-request.ts |
| Admin | site-inspection phase page/helpers/rail/components; payments/S5PaymentsPage.tsx and FinancePaymentPane.tsx; site-inspection/payment API types |
| Portal | requests/components/SiteInspectionSection.tsx, shared PaymentBlock, MeetingDetails, FileLink, request API/types and applicant action rendering |

No legacy/reference copy overrides these active sources or the workshop interpretation.

## 2. Simplified domain model

**Recommend one table, one row per actual transmitted PDF version.** Its ID is both planId and version-row identity; `version_number` is sequential within the phase. There is no separate stable header ID or artificial draft version.

Minimum tracking metadata:

- planned_start_at (required) and planned_end_at (optional, strictly later);
- location and scope;
- assigned_inspector_id, referencing users.

These fields support follow-up, display, filtering and site-visit creation. Fees, activities, team detail and other business content stay in the PDF. Do not reproduce the full audit-plan structure or infer an externally validated flag/validator identity. Upload means DN is transmitting the externally validated document; AIDN stores the actual uploader/time, not a fictional Chef Inspecteur approval record.

### Preserve response independently of supersession

The suggested status `superseded` mixes version lifecycle with applicant response. Replacing `confirmed` or `revision_requested` with it would lose the historical response kind unless another field reconstructed it.

Use **three applicant_status values** (`pending_response`, `confirmed`, `revision_requested`) and **one `superseded_at` timestamp**. “Superseded” is a derived version label, not a replacement response. This single extra column is the smallest safe way to satisfy both one-table simplicity and unchanged response evidence. No history is reconstructed solely from audit JSON.

Example: V1 remains `revision_requested`, with its original comment/actor/time, while superseded_at marks it historical after V2 upload. A confirmed V1 similarly retains `confirmed` and its original response/visit.

## 3. Proposed database design and migration boundary

All schema below is a proposal, not a generated migration.

### inspection_audit_plans

| Column | Proposed type / purpose |
|---|---|
| id | serial primary key; identity of this transmitted version |
| phase_id | integer NOT NULL FK phases(id) |
| version_number | integer NOT NULL, positive |
| document_version_id | integer NOT NULL FK document_versions(id), UNIQUE |
| planned_start_at | timestamp NOT NULL, project UTC convention |
| planned_end_at | timestamp nullable |
| location | text NOT NULL, trimmed nonblank |
| scope | text NOT NULL, trimmed nonblank |
| assigned_inspector_id | integer NOT NULL FK users(id) |
| uploaded_by | integer NOT NULL FK users(id) |
| uploaded_at | timestamp NOT NULL; actual successful transmission time |
| applicant_status | text NOT NULL, default pending_response |
| applicant_comment | text nullable; mandatory for revision request |
| responded_by_applicant_id | integer nullable FK applicants(id), not users(id) |
| responded_at | timestamp nullable |
| superseded_at | timestamp nullable; separate lifecycle evidence |
| site_visit_id | integer nullable FK meetings(id), UNIQUE when present |

`site_visit_id` is the second small addition to the suggested fields: it records the actual derived visit, makes confirmation replay exact and prevents retiring an unrelated “latest” visit during revision. It adds no execution/result lifecycle.

Proposed constraints/indexes:

```text
UNIQUE (phase_id, version_number)
UNIQUE (phase_id) WHERE superseded_at IS NULL
UNIQUE (document_version_id)
UNIQUE (site_visit_id) WHERE site_visit_id IS NOT NULL
CHECK version_number > 0
CHECK planned_end_at IS NULL OR planned_end_at > planned_start_at
CHECK location and scope contain non-whitespace text
CHECK applicant_status IN ('pending_response','confirmed','revision_requested')

pending_response:
  applicant_comment, responded_by_applicant_id, responded_at, site_visit_id all NULL
confirmed:
  responded_by_applicant_id, responded_at, site_visit_id all NOT NULL
  applicant_comment NULL (this action has no comment input)
revision_requested:
  responded_by_applicant_id and responded_at NOT NULL
  applicant_comment contains non-whitespace text
  site_visit_id NULL
```

Use explicit SQL CHECK branches for the three coherent row shapes. The nonblank check must reject tabs/newlines as well as spaces, matching server trim validation. A maximum reason length of 2000 characters is proposed, enforced by API and SQL; metadata limits are location 500 and scope 4000. The `(phase_id,version_number)` index supports current/history reads; the partial unique index prevents multiple nonsuperseded versions. No additional speculative indexes.

Add exactly one existing document-owner enum value: **`inspection_audit_plan`**, plus corresponding upload-owner/storage/file-context support. The owner ID is this table's row ID. Keep existing meeting confirmation/CR constraints and payment/phase enums unchanged.

Migration scope is **one new table with its constraints/indexes and one existing owner-enum append**. No header, CI validation, negotiation, FNC/PAC/result/closure tables, payment columns or planning-status phase columns. No data backfill. Choose migration numbers at future implementation HEAD. If enum usage requires a separately committed enum step under the existing runner, split only that bounded change; do not create migration files now.

### Database versus application enforcement

| Database invariant | Application guard under transaction locks |
|---|---|
| Unique version number and at most one nonsuperseded row per phase | Phase is M6/open, dossier open, no invoice freeze |
| FK to document row and assigned user | Document owner/asset matches plan; PDF physically valid; inspector currently has existing operational role |
| Coherent status/reason/response/visit columns | Actual applicant owns request and targets exact active version/document |
| One site_visit link per version | Meeting type/phase/creation source correct; no independent managed scheduling |
| Response remains represented after supersession | Content and response write-once; no overwrite, hard delete or generic file mutation |

Do not add cross-table workflow triggers. Authorizations, closed-phase checks, physical file checks and exact-current tests belong in application commands; FK/check constraints do not prove those facts.

## 4. Upload, transmission and active-version selection

DN chooses a real already validated PDF and tracking metadata, then clicks **“Téléverser le plan d’audit validé”**. One successful domain command stores the version and immediately makes it available to the owner. No separate publish/internal-validation action exists. The generic temporary upload asset is transport staging, not an AIDN business draft.

Under the existing phase's payment serialization lock, allocate `MAX(version_number)+1`. Reserve the plan row's serial ID; claim the incoming upload for owner inspection_audit_plan/reservedID; insert its document_versions row; supersede the previous current row and retire its linked scheduled visit when applicable; insert the complete new plan row with its nonnull document_version_id; link the asset; write audits; commit. Supersede the old row **before** inserting the new active row to satisfy the partial unique index, all within the same transaction. Reserving an ID avoids a circular polymorphic owner/document insertion dependency without nullable committed plans or draft states. Sequence gaps after rollback are harmless and are not plan version numbers.

If any step fails, no new version/transmission/supersession becomes visible. No file URL, MIME, size or actor supplied by the browser is trusted. After commit use existing relocation machinery; relocation failure does not undo the business commit.

New versions are allowed before invoice after any current response, including pending, confirmed or revision_requested. Old PDF, response kind/comment/actor/time remain unchanged. Only superseded_at is added to the previous row. New version starts pending_response with no response/visit. A repeated upload using an asset already linked to the exact current plan and identical metadata returns that existing row without creating a version or audit. This no-op is recognized before rejecting its now-stale expectedCurrentPlanId. If the asset belongs to a superseded/different plan, or metadata differs, reject it rather than reusing/relinking it into another version. Closed/dossier ownership guards still apply to retries.

Active selection:

```text
SELECT phase's row WHERE superseded_at IS NULL
ORDER BY version_number DESC
```

The partial index ensures at most one. Integrity-check it against the highest successfully committed phase version. If malformed data has ambiguity, missing current row or physical file loss, fail closed for new response/invoice; **never fall back to an older confirmed version**. “Latest valid upload” means the latest transactionally accepted transmission, not “whichever earlier PDF still exists on disk”. Querying must not repair/write rows.

Portal transmission/action-feed visibility is the channel covered here. No separate email delivery/receipt subsystem or external messaging is authorized by this plan.

## 5. Document ownership and physical integrity

Reuse prepareUploadAttachment, claim/link/current-document helpers, document_versions, native grants and storage relocation. Owner type = inspection_audit_plan, ownerId = transmitted row ID. Document pointer and metadata are immutable after upload.

Verify actual evidence:

```text
plan.document_version_id = document_versions.id
document owner_type = inspection_audit_plan AND owner_id = plan.id
document current = true, trashed_at NULL
upload asset's file address and linked owner match that same document/plan
asset not orphaned; storage key resolves safely to an actual PDF file
existing intake validates PDF content/type/size; no semantic PDF-text matching
```

Each plan row is its own owner, so V1 and V2 retain their own current document_versions row even when V1 is superseded. Plan supersession never trashes a historical transmitted PDF. No generic replace/trash/restore/relink/hard-delete operation may change an audit-plan document; corrections require a fresh transmitted version.

Existing SU link/relink (`uploads/uploads.service.ts`) reads then updates. Add a bounded guard denying generic target owner inspection_audit_plan and preventing a source plan-owned asset from being relinked **in the UPDATE condition**, not only a stale preflight check. Dedicated attachment still uses business transaction helpers. Test a maintenance request that read an unlinked asset before concurrent plan attachment. Do not broaden unrelated maintenance behavior.

File validation establishes real authorized evidence, not cryptographic external approval or semantic correctness. The user-approved business interpretation supplies external validation; AIDN does not invent an approval certificate.

## 6. Applicant responses and immutability

Exactly two commands, applicant-authenticated only:

```text
POST /api/site-inspection/audit-plans/:planId/confirm
  { expectedDocumentVersionId }

POST /api/site-inspection/audit-plans/:planId/request-revision
  { expectedDocumentVersionId, applicantComment }
```

Resolve ownership plan→phase→request. Identity comes from req.applicant.applicantId. Foreign/nonexistent plan returns 404 before state details. Require open dossier/M6, exact nonsuperseded current plan and pinned valid document. Reject client actor substitution and stale document ID. Internal DN/Finance/SU cannot perform these applicant actions.

| Current response | Confirm | Request revision |
|---|---|---|
| pending_response | Create matching visit and record confirmed response/time atomically | Record revision_requested, trimmed mandatory reason and actual actor/time; no visit created |
| confirmed | Same actor/current plan/document replay returns original time/visit without new audit | 409 response already recorded |
| revision_requested | 409; DN must transmit a new version, not change response | Exact same normalized reason replay returns original response; changed reason is 409, never overwrite |

A superseded plan cannot receive/replay a new current response: return stale-version 409. Closed M6/dossier denies commands without reopening. Concurrency between opposite responses yields one persisted response and one 409. No withdrawal, change of mind, DN acknowledgement/reply, on-behalf confirmation or automatic conversion of revision_requested into confirmed.

DN reads the reason and reworks/revalidates outside AIDN. A new upload is the only application continuation after revision_requested; it requires a genuine new transmitted PDF. Keep the old reason/time/response kind in its row and include the reason in the revision-request audit.

## 7. site_visit boundary and planning authority

The **PDF is the authoritative plan content**. The tracking metadata is the sole application source for its derived schedule. A site_visit is execution infrastructure, not an independently editable second plan.

On first successful confirmation, use the existing meeting insert/slot primitives in the **same transaction** to create a site_visit with plan planned_start_at, location and assigned_inspector_id. Save the actual site_visit_id and response together. The generic meeting's existing confirmation_status stays not_required; it never substitutes for audit-plan response evidence. Map assigned_inspector_id to existing meeting assignment columns only inside the adapter; do not introduce new schema named r3_agent.

Do not call public scheduleMeeting as a nested transaction or forge its staff actor. A small transaction-aware adapter records the actual applicant actor/source for mechanically derived scheduling; the applicant cannot choose another date/site/inspector in the confirmation request.

When V2 upload supersedes a confirmed V1 before invoice, retire V1's **linked scheduled visit** as rescheduled in the same transaction. Retain its V1 link/history. V2 controls planning immediately and has no executable visit until confirmed. V2 confirmation creates a new linked visit, including when metadata happens to be unchanged. Unexpected held/non-scheduled evidence is an integrity/historical conflict, not something this upload overwrites.

Managed M6 generic/dedicated schedule/reschedule routes must refuse independent edits while any plan rows exist, including a current pending/revision_requested plan. Hide those editing controls and enforce the restriction server-side. Existing held/opinion rights and M3/M4 meeting behavior remain unchanged. Views show current transmitted plan metadata and response; they do not present an old retired visit as the current audit plan.

The existing exact-slot constraint may reject confirmation if another mission acquired that slot after transmission. Roll back the whole confirmation, including response/audit/visit: no false confirmed evidence or Finance permission. Show a concise slot-conflict message to applicant and DN; DN transmits a corrected externally validated version. Do not create counterproposal/chat state. End time remains tracking/display metadata; no multi-day resource-booking design is introduced.

## 8. First-invoice gate and payment preservation

One authoritative backend decision **canSendInspectionInvoice** determines **first issuance**, from server-loaded facts:

```ts
// Design pseudocode, not implemented application code.
function canSendInspectionInvoice(facts): Eligibility {
  if (!facts.dossierOpen) return deny('DOSSIER_CLOSED');
  if (!facts.m6Open) return deny('PHASE_NOT_OPEN');
  if (!facts.currentPlan) return deny('AUDIT_PLAN_REQUIRED');
  if (facts.currentPlan.applicantStatus !== 'confirmed')
    return deny('AUDIT_PLAN_CONFIRMATION_REQUIRED');
  if (!facts.verifiedCurrentDocument) return deny('AUDIT_PLAN_EVIDENCE_REQUIRED');
  if (!facts.currentResponseBelongsToDossierOwner) return deny('AUDIT_PLAN_RESPONSE_INVALID');
  if (facts.payment.status !== 'awaiting_invoice' || facts.existingFinancialEvidence)
    return deny('PAYMENT_STATE_CONFLICT');
  return allow();
}
```

`currentPlan` is selected deterministically as in §4; old confirmation never qualifies. Document/actor checks verify actual evidence behind that business predicate. Confirmation creates the visit atomically, so full mirror comparison is **not** a primary Finance business rule. A missing or cross-phase linked visit is an integrity safeguard error, not a second independently maintained readiness workflow. Do not require a particular execution state for an existing invoice correction.

Consume the same decision in the M6 first-invoice command, Finance queue, M6 read model, cockpit next action, Admin capability and tests. Load evidence in batches for lists; recheck it under locks for writes. Frontend capability is informational, never the only guard.

### First issuance versus existing invoice replacement

Only the **M6 first-invoice entry gate** changes. Preserve the generic invoice reupload rules, including existing historical invoices without a recorded plan. Determine initial issuance versus replacement from locked persisted payment state and existing invoice evidence, never a client flag. awaiting_invoice without an issued invoice always takes the new gate. Existing awaiting_proof/pending_validation plus an issued invoice follows existing replacement behavior; validated/rejected remain immutable as today. An inconsistent payment row is an integrity error, not a way to create an unconfirmed first invoice.

Normal plan-based invoicing freezes that plan. Therefore permitted invoice replacement cannot silently shift the invoice onto V2: no V2 can be uploaded after first issuance. Existing replacement proof invalidation/versioning is unchanged. Preserve invoice upload, owner invoice access, proof upload/replacement, mandatory rejection reason, request_new_proof, payment statuses and Finance validation/rejection. Do **not** re-gate proof/review on plan presence or change M5/M7.

Files treatment:

| Existing area | Future change |
|---|---|
| payments/payment-documents.ts, invoice branch | M6 first-issuance guard inside existing transaction before any incoming asset/business mutation; add plan binding to its audit |
| Same file, invoice replacement/proof branches | Preserve existing behavior; no new planning prerequisite for historical payment continuation |
| payment-decisions.ts and payment-rejection-input.ts | Unchanged validation/rejection/actions/reasons |
| M5/M7 payment services/routes/helpers | Unchanged |
| Portal shared PaymentBlock | Unchanged proof/rejection/replacement behavior |
| Finance queue/read models | Filter premature M6 invoice tasks only; preserve existing payment buckets/history |

## 9. Freeze after invoice

New uploads are refused after real invoice issuance for the phase, regardless of whether a plan row exists. Also treat advanced payment states/proof/validation evidence as frozen or inconsistent, never permission to add retrospective planning. Check the freeze after taking the payment lock.

DN UI becomes read-only “Plan confirmé — Facturation engagée.” There is no post-invoice new version, re-invoicing design, transfer of payments or response rewrite. Existing real financial evidence and permitted payment/reupload operations continue. Plan freeze is not a new payment status.

## 10. Finance queue and derived stages

Keep existing actionable Finance buckets. Exclude M6 awaiting_invoice rows from invoice_to_send and counts until the shared decision allows them. Do not add a planning informational bucket. Existing invoiced/proof/validated/rejected historical M6 stays visible in its existing bucket, even without a plan.

```text
confirmed current plan + awaiting_invoice → invoice_to_send
invoice → awaiting_applicant
proof → proof_to_validate
validated/rejected/closed dossier → existing done/inactive rules
```

For new-flow M6 invoice aging, start at current responded_at confirmation time, rather than charging Finance for planning waits. V2 invalidation removes the task; V2 confirmation restarts its eligible age. M5/M7 aging remains unchanged. No new bucket contract is needed.

Derived, not persisted M6 planning stages:

| Stage | Meaning / next actor |
|---|---|
| plan_required | No current transmitted plan before first invoice; DN uploads externally validated PDF |
| awaiting_applicant_response | Current pending_response; applicant sees two actions |
| revision_requested | Current reasoned response; DN reworks outside AIDN and transmits new version |
| invoice_available | Current confirmed plan and first-invoice decision true; Finance |
| awaiting_payment | Existing invoice/awaiting_proof; applicant |
| proof_pending_validation | Existing pending_validation; Finance |
| payment_validated | Existing validated state |
| historical_continuation | Existing invoice/payment without a recorded plan; preserve actual payment actions |
| read_only | M6/dossier closed or next phase already open; retain actual history |

Integrity failures are explicit blocker fields on these read models, not silently invented successful stages. No phase status column or persisted canInvoice boolean.

## 11. Authorization and safe API contracts

Proposed route for upload, in existing site-inspection router:

```text
POST /api/site-inspection/phases/:phaseId/audit-plans
{
  uploadAssetId,
  expectedCurrentPlanId: number | null,
  plannedStartAt, plannedEndAt: string | null,
  location, scope, assignedInspectorId
}
```

DN roles: dn_agent, dn_supervisor, SU. Dates must parse with explicit offset; end null or >start. PDF file facts and actor come from server. Selected user must exist/active and may temporarily be required to hold current operational r3_agent role; API/schema names remain assignedInspectorId/assigned_inspector_id. expectedCurrentPlanId prevents stale upload from unexpectedly replacing a version a DN editor has not seen.

Responses use §6 routes and exact document ID; reason is trimmed and bounded 1–2000 characters. No user-supplied respondedBy/status/actor accepted. Consistent HTTP: bad payload 400, unauthenticated 401, wrong staff role 403, foreign record 404, closed/stale/already-responded/frozen/slot/integrity conflict 409. Existing domain error codes remain when accurate; plan-specific codes include AUDIT_PLAN_REQUIRED, AUDIT_PLAN_STALE, AUDIT_PLAN_ALREADY_RESPONDED, AUDIT_PLAN_FROZEN_INVOICED and AUDIT_PLAN_EVIDENCE_REQUIRED.

GET `/api/site-inspection/by-request/:requestId` gains role-filtered planning fields. Use explicit whitelists rather than exposing raw rows.

```ts
type ApplicantAuditPlan = {
  planId: number; versionNumber: number; documentVersionId: number;
  documentAddress: string;
  plannedStartAt: string; plannedEndAt: string | null;
  location: string; scope: string; transmittedAt: string;
  applicantStatus: 'pending_response' | 'confirmed' | 'revision_requested';
  applicantComment: string | null; respondedAt: string | null;
};
type ApplicantPlanningView = {
  stage: PlanningStage;
  currentPlan: ApplicantAuditPlan | null;
  capabilities: { canConfirmPlan: boolean; canRequestRevision: boolean };
};
```

No Portal plan history array, old version IDs/documents, internal uploader/inspector IDs, internal validation information, filesystem keys, prior internal opinion or raw error internals. Returned comment is the applicant's own current revision reason. No plan → null. Current transmitted plan is visible while awaiting either response; confirmation is not a prerequisite for reading it.

DN additionally receives current response actor/time, inspector/uploader metadata, safely authorized prior version list and canUploadPlan/freeze/blocker. Finance can receive current confirmed metadata and capability; no applicant-response controls. R3-only receives no new plan upload/response permission or new document audience in this slice. Preserve its existing later visit/payment/opinion projection.

Add applicant action key `respond_inspection_audit_plan` pointing to the current plan card with both response buttons. A revision_requested plan has no second applicant action; next work belongs to DN. DN cockpit prioritizes plan-to-transmit/revision-reason/wait-applicant over the old premature Finance label. No read endpoint creates/backfills a row.

## 12. File-access policy and protected grants

| Actor | Current transmitted PDF | Superseded PDF | Upload/modify | Respond |
|---|---|---|---|---|
| dn_agent / dn_supervisor | Yes | Yes, M6 internal history | Upload new version before freeze; no overwrite | No |
| SU | Yes | Yes | Same workflow guards | No applicant impersonation |
| Owner applicant | Yes | **No in this first implementation** | No | Current pending plan only |
| Foreign applicant | No / 404 | No | No | No / 404 |
| Finance | Current confirmed plan if needed | No | Existing Finance payment actions only | No |
| Current CI/R3, assistants, Reception/DG | No new plan-file rights | No new rights | No | No |

Resolve owner plan→phase→request and active-version identity; a generic “M6 file” context is too broad. Owner applicant gets current only, never superseded through direct ID, grant issuance, generic version/history endpoint or action feed. Backend still retains all historical documents/responses for DN and later transversal Documents/Historique work. This supersedes the earlier Portal published-history design.

**Native-grant boundary:** existing files.controller.content trusts a valid five-minute bearer grant without rechecking current document policy. A previously issued V1 link must not become a Portal history bypass after V2 transmission. Add a narrowly scoped audit-plan delivery recheck for this new owner. Use the grant's authenticated signed subject to resolve owner/current permission (DN/SU history, applicant current ownership, Finance current confirmed), before streaming; do not decode an unverified subject or depend on ambiguous Admin+Portal browser cookies. A small validated-subject helper can reuse existing signature validation; preserve the existing verifier's contract/behavior for all other owners and the token format.

Tests must prove a V1 applicant grant issued before V2 is denied after supersession, while DN's authorized historical access remains possible. Already downloaded bytes cannot be revoked; no such guarantee is claimed. Do not design a generic grant revocation table/framework.

## 13. Admin DN UX

Compact **Plan d’audit** section ahead of the existing M6 payment section:

| State | Wording and action |
|---|---|
| None | “Plan d’audit à transmettre” → “Téléverser le plan validé” |
| Upload form | PDF, date début, date fin, lieu, périmètre, inspecteur; main action “Téléverser le plan d’audit validé” |
| Pending | “Plan transmis au postulant — En attente de réponse” |
| Confirmed | “Plan confirmé par le postulant — Confirmé le …”; Finance handoff |
| Revision requested | “Révision demandée par le postulant”; Motif + exact comment; “Téléverser une nouvelle version” |
| Invoiced | “Plan confirmé — Facturation engagée”; plan changes disabled |
| Historical financial evidence | Actual invoice/proof retained; no fabricated planning-complete message |
| Closed | Read-only current/internal history |

Never label these actions “Créer le plan”, “Valider le plan”, “Faire approuver par CI”, “Modifier le brouillon” or “Publier”. The plan is prepared and validated outside AIDN. Make upload's immediate transmission clear before the user submits.

DN/SU see upload controls; Finance sees only permitted read/capability/payment pane. R3 and other internal actors get no upload controls or internal validation task. Existing role combinations act through actual DN/Finance membership. No FB-25 role remapping is attempted.

Replace independent managed-plan scheduling edits with read-only transmitted plan/linked visit display; preserve existing later execution controls. Scheduling presentation for legacy phases without a transmitted plan remains historical infrastructure, not a second new-plan authoring route.

## 14. Portal UX and response handling

Only current transmitted plan and current response:

```text
Plan d’audit — Version N
Date / période · Lieu · Périmètre
[Consulter] [Télécharger]

Votre réponse
[Confirmer le plan] [Demander une révision]
```

Request revision opens a small form labelled **“Motif de la demande de révision *”**. Blank/whitespace input is rejected client-side and server-side; show error near the field. No chat, proposed date, DN reply or approval step.

After confirmation: “Plan d’audit confirmé — Confirmé le …”. After revision request: “Révision demandée — Votre demande a été transmise à la DN.” Show the applicant's submitted reason read-only; no second response button. New version replaces the card with pending actions and a short “Une nouvelle version du plan d’audit est disponible.” message. Do not expose a version-history browser.

Both buttons disable while a response is in flight; server governs double-response outcomes. Stale version/document 409 refreshes the card instead of resubmitting against the new version silently. On confirmation/slot failure, retain pending response and explain that DN must review the slot; no success message. Existing PaymentBlock appears once an invoice exists, including historical continuation, without a new plan prerequisite for proof/review.

## 15. Transactions and small concurrency contract

Reuse the existing **M6 payment row as serialization root** for plan upload, applicant responses and first invoice. No generic lock framework. Ownership can be checked read-only first for 404 privacy; recheck under locks.

```text
payment FOR UPDATE
→ request FOR SHARE (dossier and owner recheck)
→ M6 phase FOR UPDATE (open/type check)
→ affected plan rows in ID order
→ affected existing meeting rows in ID order
→ pinned document_versions and pinned/incoming assets in ID order
→ state/document/visit changes and actual audits
→ commit → existing after-commit relocation
```

This payment-first order matches current payment/proof/rejection patterns; do not introduce request-first then payment locking. Missing/inconsistent payment is an explicit error, never a serialization bypass. Asset evidence is checked under locks as well as metadata; source-owner relink protections in §5 prevent late generic maintenance corruption.

| Race | Authoritative outcome |
|---|---|
| Two uploads from same expectedCurrentPlanId | One commits next ordinal/current version; stale other gets 409. Fresh request may upload another version; no duplicate active version |
| Confirm twice | One response/time/visit/audit; exact retry returns original |
| Revision twice | Same normalized reason replay-safe; changed reason rejected, no overwrite |
| Confirm versus request revision | One wins; other gets already-responded. No confirmed visit if revision request won |
| V1 response versus V2 upload | Response wins: evidence retained when V2 supersedes it; V2 controls readiness. Upload wins: V1 response fails stale |
| V2 upload versus first invoice | Upload wins: invoice sees current pending V2 and fails. Invoice wins: upload sees invoice freeze and fails |
| Audit/document/visit failure | Whole command rolls back, including old-version supersession and applicant response |

The shared M6 invoice attachment path must invoke the decision **inside its existing transaction**, after payment/context locking and before incoming asset/version mutation. Guarding only SiteInspectionService.uploadInvoice or UI is insufficient. Add exact planId/versionNumber/documentVersionId to INVOICE_UPLOADED in that transaction. It must never commit first issuance against V1 confirmation after V2 upload.

Generic/dedicated M6 schedule/reschedule must consult managed-plan existence before making independent changes and serialize with the same payment root where they can race. No change to M3/M4 paths. No new meeting after pending/revision_requested response.

Physical filesystem removal outside the application cannot be prevented by SQL locks. Fail explicitly for unavailable plan evidence; never erase an actual response or reactivate old confirmation to compensate.

## 16. Historical compatibility without a recovery engine

| Existing state | Proposed behavior |
|---|---|
| Open M6, no invoice and no incompatible legacy visit | New V2 flow required: real upload → actual applicant response → first invoice |
| Open M6, existing invoice/proof/payment, no plan | Preserve real financial evidence and existing invoice replacement/proof/review progression under existing guards; no retrospective plan or confirmation |
| Existing scheduled/held visit | Preserve actual row/assignment/history; never convert its not_required into confirmed plan evidence |
| Closed M6 | Read-only planning; no uploads/responses or automatic reopening |
| M7 already open | Preserve progression and history; do not invent new M6 evidence |

Do not build migration-time conversion, adoption endpoints, multi-visit recovery selection or a generic recovery state machine. Before implementation/rollout, run a **read-only inventory** in the intended environment to learn whether open/uninvoiced legacy visits actually require handling.

If such a visit would conflict with first V2 plan/visit creation, leave it intact and block the conflicting new planning command with a DN review explanation. Do not silently retire/adopt an unlinked historical visit or grant a first-invoice bypass. The ordinary V1→V2 retirement rule applies only to a visit explicitly linked to a previous new-flow plan. A concrete recovery action should be designed separately only for real identified cases. This is a safe explicit hold boundary, not a speculative recovery implementation.

Existing invoiced/paid rows remain visible in Finance and Portal even without a plan. “Historical continuation” describes preserved financial progression, not a claim that external validation/applicant response happened. No client legacy flag can waive the new first-invoice gate. Closed planning commands are separate from preserving current legacy later operations until their dedicated slice.

## 17. Audit events

Reuse logAudit with module M6, explicit requestId, actual userId **or** applicantId, and transaction executor. Core state lives in the plan row. Actor timestamps come from the successful server transaction.

| Event | Required traceability |
|---|---|
| AUDIT_PLAN_UPLOADED | requestId, phaseId, planId, versionNumber, documentVersionId, uploadAssetId, uploader; previousPlanId if any |
| AUDIT_PLAN_CONFIRMED | Same exact identity, actual applicant actor/time, derived siteVisitId |
| AUDIT_PLAN_REVISION_REQUESTED | Same identity, applicant actor/time, exact normalized mandatory reason |
| AUDIT_PLAN_SUPERSEDED | Old/new plan identities, original document identity retained, supersededAt and retired linked visit ID when relevant; actor is DN uploader |
| MEETING_SCHEDULED | Existing convention; actual applicant actor, source audit_plan_confirmation, planId; not forged DN action |
| INVOICE_UPLOADED | Existing event/payload; M6 first issuance additionally binds current plan/version/document and respondedAt |

No events for fictional draft/CI validation/publication. No new response audit on exact replay. Revision comments stay stored on their historical rows as well as in audit. Event inventory/request resolution tests must include the new actions without refactoring unrelated audit history.

## 18. Derived API capabilities and source changes

New implementation module (proposed): `apps/api/src/modules/site-inspection/audit-plan/`:

| File | Responsibility |
|---|---|
| audit-plan.types.ts | Upload/response commands, facts and role-safe view types |
| audit-plan.policy.ts | Single first-invoice decision, response/freeze/capability/stage predicates |
| audit-plan.facts.ts | Single/batch active/history/asset evidence reads; no write-side recovery |
| audit-plan.service.ts | Payment-serialized upload/response transactions and audits |
| audit-plan.visit.ts | Narrow confirmation-derived meeting insertion and linked normal revision retirement |
| audit-plan.controller.ts | Authenticated parsing, bounded reason/IDs and scoped errors |
| audit-plan.view.ts | Explicit DN/owner/Finance projections |

Keep physical evidence helpers with facts/service unless size warrants a focused audit-plan.evidence.ts. No separate plan header repository, internal publication service or negotiation subsystem.

Existing files to extend:

- API schema and bounded future migration/journal/snapshot; site-inspection route/service/types/applicant-view.
- payments/payment-documents.ts first-invoice M6 branch; finance-queue.ts/types; request cockpit/fact batching and applicant-actions loaders/policy/shared action type.
- meetings service/write entry points for managed-schedule guard and transaction-aware adapter only.
- uploads types/storage-context/new-owner SU relink guard; files context/access plus plan-scoped native-grant current-policy recheck in files.controller/file-grant helper.
- shared error mapping and audit action/request inventories where existing architecture requires.
- Admin site-inspection API/types/M6 page/helpers/rail, new AuditPlanCard.tsx; FinancePaymentPane/S5PaymentsPage server capabilities; query invalidation.
- Portal requests API/types/SiteInspectionSection, new InspectionAuditPlanCard.tsx and current-response action renderer; no history page or shared PaymentBlock rewrite.

Illustrative proposed commands/interfaces:

```ts
type UploadAuditPlanCommand = {
  phaseId: number; uploadAssetId: number; expectedCurrentPlanId: number | null;
  plannedStartAt: string; plannedEndAt: string | null;
  location: string; scope: string; assignedInspectorId: number;
};
type RespondAuditPlanCommand = {
  planId: number; expectedDocumentVersionId: number;
} & ({ action: 'confirm' } | { action: 'request_revision'; applicantComment: string });

uploadAuditPlan(command: UploadAuditPlanCommand, actorUserId: number): Promise<DnPlanningView>;
respondToAuditPlan(command: RespondAuditPlanCommand, applicantId: number): Promise<ApplicantPlanningView>;
loadAuditPlanFacts(executor, phaseIds: number[]): Promise<Map<number, AuditPlanFacts>>;
canSendInspectionInvoice(facts: AuditPlanFacts): Eligibility;
```

DN capabilities: canUploadPlan plus freeze/integrity blocker. Applicant capabilities: canConfirmPlan and canRequestRevision, both true only for exact current pending plan with valid evidence/open phase. Finance: canSendInvoice for first issuance plus existing replacement/review permissions; no plan write. Permissions are server-derived and reinforced by routes/transactions, not UI-only calculations. Do not duplicate the invoice rule across consumers.

## 19. Three future implementation slices

All steps below are **unstarted**. Future implementation requires a separate instruction; this report performs no source changes or commits.

### INSPECTION-V2C1 — Plan backend foundation

Scope: one table/migration, upload/versioning, physical document owner/access, active selection, DN read model, authorization and upload/supersession audit. No applicant responses or Finance gate yet.

- [ ] Write failing DB/HTTP tests for valid PDF upload, unique active/version numbering, file integrity, wrong role, closed M6 and superseded response retention.
- [ ] Implement bounded schema/owner integration and atomic upload/transmission/current selection; protect generic asset relink and read audiences from the start.
- [ ] Test simultaneous uploads/rollback, exact asset retry and current-only file access, including stale native grants for this new owner.
- [ ] Replay migration on disposable PostgreSQL, check schema drift and role/read-model inventories. Review one-table model and absence of internal approval/draft/publication.

Independently testable deliverable: DN transmits immutable real plan versions and reads current/history; owner can read current PDF but cannot respond yet. Existing first-invoice behavior is not claimed fixed until C2. Deploy C1 alone only in a test environment; do not roll out an unguarded partial planning workflow as workshop-complete.

### INSPECTION-V2C2 — Applicant response + Finance gate

Scope: two applicant actions, mandatory revision reason, atomic confirmation/site_visit, current-version invalidation, first-invoice decision, Finance queue/cockpit, direct HTTP protection and simple historical policy; preserve FB-19.

- [ ] Write failing tests for owner/stale/double/opposite responses and blank/oversized reasons; pin row/audit immutability.
- [ ] Implement transactional response/derived visit and linked normal revision retirement; prohibit independent managed scheduling.
- [ ] Write and pass direct-service/HTTP Finance bypass tests plus V1-confirmed/V2-current denial; consume one decision in command, queue/read model/capability.
- [ ] Use two independent transactions/barriers for upload-versus-invoice and double responses; prove one coherent winner and no duplicate visit.
- [ ] Run unchanged M6 proof/replacement/rejection/validation and M5/M7/M3/M4 regressions; preserve historical invoiced/paid progression and block unconfirmed first issuance.

Independently testable deliverable: backend enforces current applicant response and Finance gate with auditable version-bound evidence; UI not yet claimed complete.

### INSPECTION-V2C3 — Admin/Portal + acceptance

Scope: compact upload/transmitted/response/reason UI, current-only applicant plan/two buttons, Finance capability integration, discovery, full regressions and browser acceptance.

- [ ] Write Admin/Portal tests for correct language/roles, reason validation, exact response IDs, stale refresh, current-only files and no history/draft/CI approval UI.
- [ ] Implement cards/action feed/cockpit and server-driven capabilities, preserving payment widgets and existing later M6 controls.
- [ ] Run full suites, fresh disposable PostgreSQL replay, workspace build/typecheck, targeted lint and diff checks.
- [ ] Execute scenarios §21 with fresh mock data and role sessions; record actual plan/doc/response/invoice IDs and negative HTTP/file outcomes.
- [ ] Review FB-16–19 only; stop before FB-20–25 design/implementation. Roll out the complete entry workflow only after C1–C3 acceptance.

### Review focus

- C1: supersession must preserve original response kind/reason/time, not just an event saying it once existed.
- C1/C3: known old asset IDs and previously issued grants must not become a Portal history browser.
- C2: confirm versus revision race must never leave both a revision reason and an executable confirmed visit.
- C2: first invoice and V2 upload must serialize; no stale V1 invoice after V2 commits.
- C2/C3: legacy real invoice/proof/review remains usable without invented plan evidence; replacement is not accidentally treated as unconfirmed first issuance.

## 20. Automated test plan

| Layer | Planned tests / expected result |
|---|---|
| Unit policy | No plan, pending, revision_requested, current confirmed, V1 confirmed/V2 pending, closed/frozen and physical-integrity errors; same invoice decision in all consumers |
| Schema DB | One active phase version, positive unique numbering, valid date period, coherent pending/confirmed/revision fields, whitespace/length reason check, superseded confirmed/revision evidence unchanged |
| Upload DB/HTTP | DN/SU valid real PDF accepted/transmitted; wrong actor denied; missing/corrupt/wrong-owner/linked/trashed file rejected; complete rollback on document/link/audit failure; exact retry does not create V2 |
| Versioning DB | V1→V2 atomically supersedes prior row; old metadata/PDF/response untouched; active latest deterministic; missing V2 file never reactivates confirmed V1 |
| Confirm DB/HTTP | Owner exact current plan/document; foreign 404; stale/closed denied; one time/visit/audit on double confirm; existing role assignment mapped through neutral inspector ID |
| Revision DB/HTTP | Nonblank bounded reason required (spaces/tabs/newlines rejected); actual reason/actor/time persisted and audited; Finance blocked; same reason replay-safe, changed/opposite response rejected; DN cannot convert it to confirmed |
| Site-visit boundary DB | No new managed visit before confirmation; exact derived start/location/inspector; collision rolls back response; new upload retires only known linked old scheduled visit; no generic/dedicated schedule/reschedule bypass; M3/M4 unchanged |
| Finance DB/HTTP | First invoice no plan/pending/revision/old confirmation denied before asset/business mutation; confirmed current allowed; shared lower-level service protected; replacement/proof review follows existing behavior; no client legacy/operation bypass |
| Concurrency DB | Two uploads, double/competing responses, response-versus-new-upload, V2 upload versus first invoice in both orders; transaction barriers, one winner/current version/visit, no deadlock or stale binding |
| Historical DB | New uninvoiced flow required; invoiced/paid proof/review/replacement retained; no fake plan/response; closed/M7-open unchanged; unlinked historical visits preserved and conflict held for review rather than automatically adopted |
| Files HTTP/integration | Owner current direct/grant allowed; foreign/wrong-role denied; owner superseded direct/new-grant/old-grant denied after V2; DN history allowed; no generic history leak; SU stale relink cannot move plan asset |
| Admin UI | Exact external-validation/upload wording; current reason and DN next action; no authoring/CI approval/publish button; invoice task only after current confirmation; freeze after invoice; expected-current upload conflict refresh |
| Portal UI | Current-only plan, two pending buttons, required reason form, confirmation/revision read-only result, exact IDs in payload, request-in-flight disable, stale/opposite response handling, no history/internal identity leak |
| Regression | M5/M7 invoice/proof/review/rejection/history unchanged; M6 request_new_proof/replacement unchanged; M3/M4 meeting negotiation unchanged; action/audit inventories and batched query budgets |

Representative outcome tests:

```text
V1 revision_requested(reason R, time T) → DN uploads V2:
  V1 remains revision_requested with exactly R/T; superseded_at added;
  V2 pending_response; Finance blocked.

Owner confirm and request_revision run concurrently:
  exactly one actual response; confirm winner has exactly one visit;
  revision winner has no visit; losing opposite action returns 409.

Finance loaded V1 task; V2 upload commits first:
  initial invoice transaction fails; no invoice version/link/audit commits.

First invoice transaction commits against V1 first:
  V2 upload fails frozen; existing invoice/proof history remains intact.
```

Future verification: existing serial API suite on a disposable migrated PostgreSQL DB; Admin/Portal Vitest with two workers; workspace `npm run typecheck`, `npm run build`, targeted lint and diff checks. No tests are pointed at the user's demonstration database.

## 21. Future browser acceptance

Use fresh independent M6 scenario fixtures and DN, owner/foreign applicant, Finance and unauthorized internal sessions. Record actual IDs/times, not only success screenshots.

### Scenario A — Confirmation

1. DN opens M6. Finance has no invoice task/count; direct first-invoice HTTP denied.
2. DN uploads/transmits real externally validated V1 PDF with tracking metadata. No draft/CI validation/publish step appears.
3. Owner sees current V1, metadata, Consulter/Télécharger and two response buttons. Reading/downloading records no response.
4. Owner confirms V1. Verify exact plan/document response, one site_visit and original respondedAt on replay.
5. Finance receives invoice_to_send and can issue invoice. Bind audit to actual V1. New plan upload now denied by freeze.
6. Owner uploads proof; Finance validates using existing workflow and bucket transitions.

### Scenario B — Revision request

1. On a separate fresh dossier DN transmits V1; owner selects Demander une révision.
2. Empty/spaces-only reason rejected. Valid reason persists with actor/time; no visit is created and Finance remains blocked.
3. DN sees exact reason, with no reply/CI approval/convert-to-confirmed control.
4. DN reworks/revalidates externally and uploads actual V2. V1 document/response/reason/time remain internally historical; Portal shows only V2 pending response.
5. Owner confirms V2. Verify new exact response/visit; Finance becomes eligible.
6. Finance invoices, owner uploads proof, Finance requests replacement with mandatory reason; owner replaces proof and Finance validates. Actual versions retained.

### Scenario C — Current-version invalidation before invoice

1. Confirm V1 but do not invoice; leave Finance pane open.
2. DN uploads V2. V1 confirmed evidence retained, its linked scheduled visit retired, V2 pending and Finance task removed.
3. Stale invoice upload and old-plan response both denied; owner must respond to V2. Old V1 applicant file grant fails after supersession.
4. Confirm V2, then invoice; no duplicate active visits. Repeat upload-versus-invoice concurrency with DB/HTTP barriers as automated evidence.

### Negative/historical cases

- Foreign applicant read/respond/file → 404/denial without disclosure.
- Finance/R3/assistant upload or applicant-response impersonation → denied; existing R3 later rights unchanged.
- Double/opposite response and changed revision reason → safe original evidence, no overwrite.
- Closed M6 and already-open M7 → no new planning mutation/reopening.
- Historical invoiced/paid M6 → actual financial progression preserved, no plan/confirmation manufactured.
- Existing unlinked legacy visit → preserved, no silent confirmed-plan conversion or generic recovery flow.
- M5/M7 payment and M3/M4 meeting smoke regressions remain unchanged.

## 22. Remaining risks, verification and stop

Decisions now fixed by the revised request: outside-AIDN preparation/internal validation, one table, two applicant actions, mandatory revision reason, current-only Portal, neutral inspector field, freeze after invoice, three implementation slices. These replace the earlier recommendations; no repeated approval of those decisions is requested.

Small technical choices resolved here: superseded_at preserves immutable response kind; site_visit_id preserves exact derived execution link; confirmed replies do not carry a comment; first invoice is distinguished from existing replacement; old native grants get a plan-only current-policy recheck. These additions are scoped safeguards, not extra business workflows.

Residual implementation risks: out-of-band file loss, slot collision between transmission and confirmation, metadata not semantically matching PDF (intentionally not validated), and real open/uninvoiced legacy visits. Inventory actual legacy cases before adding recovery; do not invent that engine now. Post-invoice replanning and FB-20–25 stay deferred.

Planning verification: baseline/source/status and file-grant behavior were inspected, the prior design was replaced, and the document was checked for scope/contract consistency. No application tests/build/typecheck/database command was rerun for this documentation-only task. Inherited **V2A** baseline was API1131 + Admin579 + Portal214 =1924 passing tests and workspace typecheck; these are not fresh revised-V2B execution results.

Expected future C1–C3 outcome: FB-16 real externally validated plan transmitted; FB-17 exact current confirmation or motivated revision request; FB-18 no unconfirmed first invoice; FB-19 existing proof/review lifecycle retained. No claim of GREEN implementation is made now.

**Stop after this revised planning report. No implementation, migration or commit.**

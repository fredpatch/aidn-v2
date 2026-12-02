# INSPECTION-V2A — M6 workshop audit, FB-15 → FB-25

Date: 25 November 2026. Baseline: `4926104144c5050402784e2c811afc4019e33586`.

Audit only. The supplied INSPECTION-V2A feedback matrix is the business authority. Existing Inspection/CI behavior is examined as implementation, not validated target behavior. No application fixes, new migrations, schema redesign, backfill, synthetic evidence, or development/staging database changes were made. M5/M7 were inspected only at the M6 entry/exit boundary. No work on FORMAL-V2B3 or other workshop rows.

**Main conclusion:** current M6 is invoice/payment + scheduled visit + one internal opinion. Any accepted opinion automatically closes the phase. It has neither audit-plan confirmation nor the validated result/FNC/PAC sequence nor signed closure. CI currently owns operational actions. Payment, storage, scheduling, audit and closure primitives are reusable; the current orchestration is not authoritative.

## 1. Evidence and inspection boundary

All source references below are relative to the repository root; line numbers refer to the baseline above.

| Key | Active files inspected and decisive evidence |
|---|---|
| E1 | `apps/api/src/modules/site-inspection/site-inspection.service.ts:64` opening; `:100` bundle; `:143` assignment; `:170` payment delegation; `:204` scheduling; `:235` held guard; `:277` verdict; `:322` automatic closure; `:367` queue classification; `:409` assigned queue |
| E2 | `apps/api/src/modules/site-inspection/site-inspection.route.ts:14` queue, `:23` bundle, `:33` opening roles, `:41` Finance invoice, `:49` applicant proof, `:57` Finance decisions, `:71` planning roles, `:78` held and `:86` verdict roles; controller ownership/projection at `site-inspection.controller.ts:15` and `:35` |
| E3 | `apps/api/src/shared/db/schema.ts:23` roles, `:81` phase states, `:93` meeting states, `:134` opinion enum, `:168` document-owner enum, `:500` phases, `:528` closure circuits, `:573` meetings, `:622` confirmation check, `:628` signed-CR check, `:631` final-CR check, `:638` negotiation events, `:740` opinions, `:757` payments, `:833` document versions, `:885` analytics reports |
| E4 | `apps/api/src/modules/meetings/meeting-confirmation.ts:22` eligible types, `:29` initial status, `:59` report eligibility; `meetings.service.ts:394` schedule, `:578` generic status refusal for site visits, `:618` reschedule, `:685` CR attachment; `meeting-negotiation.service.ts:60` explicit confirmation; `meeting-write.ts:34` locking, `:50` owner check; `meetings.route.ts` |
| E5 | `apps/api/src/modules/payments/payment-documents.ts:25` phase/payment lock, `:45` invoice, `:108` proof; `payment-decisions.ts:33` rejection, `:91` validation; `payment-rejection-input.ts:24`; `finance-queue.ts:37` bucket policy, `:104` supported phases; `payments.route.ts`; `packages/shared/src/applicant-actions.ts:103` proof eligibility |
| E6 | `apps/api/src/modules/phase-closure/phase-closure.policy.ts:95` M6 deferred, `:105` M6 mapping; `phase-closure.service.ts:113` draft, `:163` send, `:198` signed return, `:213` M4 readiness recheck; `phase-closure.route.ts:11`; `phase-closure.controller.ts:60` retired direct close; `apps/api/src/modules/certificates/certificates.service.ts:110` M7 opening |
| E7 | `apps/api/src/modules/site-inspection/applicant-view.ts:15`; `apps/api/src/modules/meetings/applicant-view.ts:28`; `apps/api/src/modules/files/file-access.policy.ts:34` staff scope and `:76` applicant closure policy; `file-context.ts:132` M3 signed-closure evidence; `file-grant.ts`; `apps/api/src/modules/requests/dossier-open.ts:24` terminal dossiers |
| E8 | `apps/admin/src/pages/phases/site-inspection/SiteInspectionPhasePage.tsx:126` role-specific section, `:218` main composition, `:236` verdict card; `components/SiteVisitCard.tsx:81` invoice UI gate, `:87` inputs, `:142` held button; `components/VerdictCard.tsx:81` auto-close wording, `:88` form guard, `:127` submission; `helpers.ts:83` next work, `:98` held owner; `SiteInspectionRail.tsx` |
| E9 | `apps/admin/src/pages/inspections/MyInspectionsPage.tsx:74`; `components/InspectionPane.tsx:136`; `apps/admin/src/pages/payments/S5PaymentsPage.tsx:61`; `apps/admin/src/lib/home-for.ts:8`; `apps/admin/src/App.tsx:146`; `apps/api/src/modules/requests/cockpit-next-action.ts:296` Finance, `:318` opinion, `:364` fallback; `packages/shared/src/role-analytics.ts:123` |
| E10 | `apps/portal/src/pages/requests/components/SiteInspectionSection.tsx:26` closed view, `:74` proof, `:90` steps, `:107` payment, `:116` meeting; `apps/portal/src/components/request/PaymentBlock.tsx:62` invoice, `:70` proof; `MeetingDetails.tsx:27`; `apps/portal/src/components/meetings/MeetingConfirmationPanel.tsx`; `apps/api/src/modules/applicant-actions/applicant-actions.policy.ts:79` |
| E11 | `packages/shared/src/statuses.ts:128` validated display naming, `:137` r3_agent = Agent CI, `:150` Cellule Inspection; `packages/shared/src/operational-queue.ts:81` CI owner, `:89` held predicate |
| E12 | `apps/api/src/scripts/check-site-inspection-integrity.ts:18` diagnostic Finding type, `:33` read-only historical integrity query; active migrations including `apps/api/drizzle/0009_session1_meet1_meeting_confirmation.sql` |

Caches consulted: `exploration-cache/tasks/current-task.md`, `exploration-cache/sessions/2026-07-27-m6-m7.md`, `exploration-cache/09-qa/BUILD_AND_TEST_COMMANDS.md`; schema/workflow cache locations were located. Historical cache describes the original verdict flow and a prior applicant-opinion leak fix. Active source, current tests and replayed PostgreSQL catalog take precedence. `exploration-cache/reference/**` was excluded as current implementation authority.

Search boundary: active API/Admin/Portal/shared source and schema, plus non-reference docs/cache, for `PAC`, `FNC`, `plan action`, `corrective action`, `action plan`, `remediation`, `finding response`, `non-conformity response`, supervision and variants. No reliable PAC/FNC business implementation or validated acronym definition was found. The `Finding` in E12 is a data-integrity diagnostic; the `reports` table in E3 is generated analytics, not an inspection supervision report.

## 2. Actual current M6 workflow and guards

```text
M5.status = closed + dossier open
→ DN/SU explicitly opens M6
→ phase open + payment awaiting_invoice
→ independent branches:
   Finance invoice → applicant proof → Finance validation
   DN schedules site_visit (one assigned user, date/time, optional location)
→ assigned r3_agent records held (scheduled + payment validated)
→ assigned r3_agent submits one verdict + note
→ opinion + M6 closed + both audit events commit atomically
→ M7 can be explicitly opened because M6.status = closed
```

The last step makes M7 available; it does not automatically insert M7. All three verdicts (`compliant`, `non_compliant`, `compliant_with_reserves`) follow the same closure path. There is no FNC resolution or positive-outcome requirement. E1/E6.

| Progression point | Actual server predicate / database evidence | Consequence |
|---|---|---|
| M6 opening | `openSiteInspectionPhase`: request/dossier open, M5 exists and `closed`, no M6 | Preceding phase **status-only** boundary; this service does not verify its signed evidence |
| Invoice eligibility | Existing M6 payment, dossier open, payment not validated/rejected | No visit/plan/confirmation prerequisite; eligible immediately after opening |
| Planning | `scheduleMeeting`: open phase/dossier, phase M6 permits type site_visit, slot checks | No invoice, payment or confirmation prerequisite on server |
| Applicant confirmation | `initialConfirmationStatus(site_visit) = not_required`; SQL enforces it | Neither active explicit confirmation nor applicant confirmation evidence |
| Ready to perform | `canRecordSiteVisitHeld = scheduled && payment.status === validated` | Computed capability, no stored ready state |
| Held | Assigned site_visit, scheduled, validated payment; compare-and-set then `SITE_VISIT_HELD` | Payment is a genuine guard. No plan confirmation or date-arrived guard; no separate in-progress stage |
| Opinion | Open dossier, locked open phase, no prior opinion, validated payment, latest non-rescheduled visit held and assigned to actor | Scalar opinion is accepted without a result package |
| Generic closure readiness | `closureBlocker('M6', ...) = PHASE_CLOSURE_NOT_SUPPORTED` | Generic signed-courrier circuit cannot start for M6 |
| Effective legacy closure | Successful opinion command | **Status-based auto-close**, not authoritative signed evidence |
| M7 opening | Open dossier, M6.status closed, no existing M7 | **Status-only** boundary; no opinion outcome or signed-return verification |

Current next-action policy prioritizes applicant payment action, Finance invoice/proof review, then held-without-opinion work for CI; other M6 work falls back to generic DN treatment. E9. These are discovery projections, not additional business guards.

Active routes under `/api/site-inspection`: `GET /my-queue`, `GET /by-request/:requestId`, `POST /requests/:requestId/start-site-inspection`, `POST /phases/:phaseId/invoice`, `POST /phases/:phaseId/requests/:requestId/proof`, `POST /phases/:phaseId/payment/validate`, `POST /phases/:phaseId/payment/reject`, `POST /phases/:phaseId/site-visit`, `PATCH /site-visits/:meetingId/held`, `POST /phases/:phaseId/verdict`. Shared `/api/meetings` supplies scheduling/rescheduling and the other meeting-type lifecycles; its presence does not enable M6 confirmation or CRs.

Visit states: `scheduled`, `held`, `no_show`, `rescheduled`, `file_cancelled` are representable in SQL. The dedicated M6 write records held only; generic status writes reject site_visit entirely. Rescheduling inserts a replacement with the same assignee/location and leaves the original `rescheduled`, with audit history. There is no explicit M6 in-progress/cancel/postpone command or independently stored confirmed/ready state. No heldAt/heldBy columns exist; audit supplies actor/time. E3/E4.

M6 does not enforce one live visit per phase: the partial unique index protects an agent's exact scheduled slot. Bundle/verdict select latest non-rescheduled visit; assigned access can match any non-rescheduled assigned row. `site_inspections` has no unique phase constraint; single opinion is enforced by the service's phase row lock and existence check. These are recovery/inventory risks, not evidence that affected production dossiers exist.

## 3. Planning, confirmation and reuse

Current scheduling supplies inspection phase, visit ID, one assigned user, one planned timestamp and optional site/location. It does **not** supply a distinct audit notification, audit-plan file, planning range, inspection scope, participant list, publication/transmission record, or acknowledgement of a specific plan version. Applicant sees the visit date/location/status and an appointment invitation; that invitation is not an audit plan. E1/E3/E8/E10.

There is no M6 confirmation action, confirmation timestamp, confirmedBy, rejection/counterproposal or audit-plan confirmation event. Database constraint `meetings_type_confirmation_chk` requires site_visit iff confirmation_status is not_required. Visibility and download do not constitute confirmation.

Generic negotiation elsewhere is reusable **with extension**: applicant-owned transactional confirm/counterproposal, DN accept/refuse with reasons, `confirmedAt`, append-only actor events, audit mirror, explicit authorization and UI controls. Confirming actor is recorded in negotiation history rather than a separate confirmedBy column. It currently excludes M6 and binds appointments, not a versioned audit-plan package. Reuse therefore needs a genuine plan binding and policy/schema changes later; merely exposing a button is insufficient. E4.

## 4. Payment sequence and evidence

M6 delegates to the same generic payment infrastructure as M5/M7. Finance/S5 is `s5_agent`; only Finance/SU send invoices and validate/reject proofs. Applicant upload is token-owned and cross-checks request, phase and applicant. E2/E5.

Invoice attachment creates protected linked asset/current document version, timestamp and audit, and moves payment to `awaiting_proof`. It models invoice availability, not a separate delivery acknowledgement. The Finance queue already advertises `invoice_to_send` immediately from M6 opening. UI asks for an invoice before planning, while server scheduling does not: neither order implements applicant-confirmed planning before invoice.

Applicant proof upload/replacement creates a new current version, preserves the previous version in trash/history and sets `pending_validation`. Finance validation row-locks payment and records `validatedBy`/`validatedAt`. Rejection requires an action and nonblank bounded reason: `request_new_proof` returns to `awaiting_proof`; `reject_dossier` atomically rejects payment and dossier. Rejected/closed dossiers are read-only. Invoice replacement before completion supersedes invoice evidence and invalidates a pending proof when necessary. E5.

Limits: backend permits replacing pending proof, while Portal PaymentBlock disables resubmission during `pending_validation`; requested replacements are offered after Finance rejection. M6 bundle shows current proof, not an applicant history browser. Rejection reason/action remain until changed and are not cleared by proof replacement; audit does not provide a full immutable reason-and-version decision ledger. Finance validation trusts pending payment status rather than joining current physical evidence. These are existing mechanics/limits, not extra workshop requirements. FB-19's stated upload→review behavior is supported, while FB-18 sequencing is not.

## 5. Actual result, finding and PAC model

`site_inspections` stores only ID, phase FK, meeting FK, assigned actor FK, three-value verdict, note, submittedAt. One submission closes the phase; there is no edit/version endpoint. E1/E3.

| Requested result | Current representation and lifecycle |
|---|---|
| Supervision report | Absent: no inspection report owner/category, upload, validator or versioned supervision file. Scalar note is not this report; generated analytics `reports` has no inspection FK |
| FNC zero/one/many | No FNC collection at all. Neither identity/reference, description, attachments, owner, per-FNC state nor history. A global non_compliant/reserves verdict cannot represent one or many FNC |
| Closure-meeting CR | No distinct inspection closure meeting/CR. Regular site_visit report is rejected by application; signed/final site_visit CR is also forbidden by SQL checks |
| Prepared → signed return → final | Exists for other meeting types, not M6. Cannot assume that generic CR is the workshop's distinct closure-meeting CR |
| Validated result package | No package identity, component completeness, validation action, validator/time, or capability |
| PAC | **NOT IMPLEMENTED**. No reliable equivalent, semantics, FNC relationship, responsible actor, document or data stored |
| Individual accept/reject/close | No FNC command, actor permission, reason, timestamp or decision history |

**FNC #1 cannot be closed while FNC #2 is unresolved**: neither can be represented. The application treats findings, to the extent implied by its note/verdict, as one global opinion followed by phase closure. This is a major FB-23 mismatch in behavior, classified NOT IMPLEMENTED for the missing individual lifecycle.

Known workshop sequence, kept separate from the code:

```text
DN audit notification / audit plan
→ applicant explicitly confirms
→ Finance invoice
→ applicant proof / Finance validation
→ actual audit
→ validated result package:
   supervision report + FNC(s) + closure-meeting CR
→ PAC
→ individual FNC processing
→ all required findings resolved
→ signed returned closure courrier
```

Detailed ordering/dependencies of PAC versus individual accept/reject/close decisions: **NEEDS BUSINESS CONFIRMATION**. Neither active code nor the supplied matrix establishes them sufficiently to design transitions. PAC is deliberately not expanded.

## 6. Closure and FB-11

**FB-11 status for M6 specifically: MISMATCH.** M6 currently closes without any genuine signed returned closure courrier. Payment alone and held alone do not close it, but payment + held + assigned opinion do; there is no all-findings-resolved guard. E1/E6.

The hardened generic closure infrastructure exists but is not integrated into M6:

- DN supervisor/SU deposits a real uploaded draft. The service does not generate the draft.
- Reception/Assistant DG/SU marks it in the signature circuit and records a distinct scanned signed return. DG involvement is represented by circuit state/audit; it is not cryptographic signature verification.
- Signed return claims/links actual upload/version evidence, replaces current draft version, sets signed-return state, phase closure URL and closedAt, and commits phase close/audits atomically. Physical relocation follows commit.
- Schema supports a circuit for an M6 phase, including state/date/document coherence and one active attempt, but no SQL constraint requires every closed phase to have one.
- Current generic readiness explicitly refuses M6. Its Admin page omits PhaseClosureCard. Signed-return readiness recheck is currently M4-specific; a future M6 integration needs its own recheck/freeze rule.
- Strong current-version/linked-asset signed-closure read verification and applicant signed-closure file exception are currently **M3-only**, not generic M6 capabilities. An M6 integration must extend them explicitly. E6/E7.

## 7. Current and expected actors

Roles actually present: `dn_agent`, `dn_supervisor`, `assistant_dn`, `s5_agent`, `r3_agent`, `SU`, `reception`, `assistant_dg`, `assistant_dj`; applicants use separate authentication. There is **no separate CI role**. Shared validated display labels intentionally map `r3_agent` to Agent CI / Cellule Inspection. E3/E11. R3 and CI cannot currently be treated as separately enforced actors.

| Action | Current actor | Workshop expected actor | Status |
|---|---|---|---|
| Create audit plan | None; DN/SU can schedule only | DN | NOT IMPLEMENTED as a plan |
| Send audit plan | None | DN | NOT IMPLEMENTED |
| Confirm audit plan | None | Applicant | NOT IMPLEMENTED |
| Send invoice | s5_agent/SU | Finance/S5 after valid planning | MISMATCH in eligibility; role matches |
| Upload/replace payment proof | Owning applicant | Applicant | GREEN mechanics |
| Validate/reject payment | s5_agent/SU | Finance/S5 | GREEN mechanics |
| Schedule inspection | dn_agent/dn_supervisor/SU | DN planning | PARTIAL |
| Perform/record inspection | Assigned r3_agent (CI label); SU must itself be assigned | Operational allocation requires confirmation; CI is oversight only | MISMATCH for CI ownership |
| Upload supervision report | None | Not allocated precisely by supplied matrix | NOT IMPLEMENTED; NEEDS BUSINESS CONFIRMATION for owner/validator |
| Create FNC | None | Not allocated precisely | NOT IMPLEMENTED |
| Handle PAC | None | Not allocated precisely | NOT IMPLEMENTED |
| Accept FNC | None | Not allocated precisely; CI not operational owner | NOT IMPLEMENTED |
| Reject FNC | None | Not allocated precisely; CI not operational owner | NOT IMPLEMENTED |
| Close FNC | None | Not allocated precisely; CI not operational owner | NOT IMPLEMENTED |
| Prepare closure courrier | M6 unsupported; generic dn_supervisor/SU | DN/signature allocation to confirm for M6 | MISMATCH integration |
| Send through signature circuit | M6 unsupported; generic reception/assistant_dg/SU | Signature-circuit actors; matrix does not name an M6-specific role | MISMATCH integration |
| Record signed return | M6 unsupported; generic reception/assistant_dg/SU | Signature-circuit actors | MISMATCH integration |
| Close M6 | Automatic in assigned R3/CI opinion command | Signed-return transaction after required work | MISMATCH |

`assistant_dn`, Reception and DG actors have no M6 bundle/planning/payment authority through current routes. Existing generic signature-circuit permissions must not be mistaken for active M6 authority. SU passes role gates but the held/opinion services still compare its own user ID to the assignee. E2/E6.

## 8. CI read-only pilotage

| Capability | Actual CI-labelled r3_agent behavior |
|---|---|
| View inspection | Assigned non-rescheduled missions; SU sees all. Pure r3_agent bundle calls are assignment-checked |
| View plan | No audit-plan concept; date/location/assignment only |
| View payment | Queue/bundle status and current files; file access policy is M6 stage/role-based, not assigned-mission-scoped |
| View result | Own mission's internal verdict/note, not a validated package |
| View FNC/PAC | Absent |
| View closure | Closed status/current opinion; no signed-circuit projection |
| Mutate inspection | **Yes**: held and verdict; verdict closes M6 |
| Mutate payment | No Finance mutation permission through M6 routes |
| Mutate FNC/PAC | No such model/commands |
| Mutate closure | **Yes indirectly** through automatic opinion closure; no signed-circuit action |

FB-25 is **MISMATCH**, both for operational mutation and limited assigned-mission visibility rather than dedicated read-only oversight. Existing queue/analytics UI can be reused with extension; merely hiding buttons would leave mutation authority on the server.

## 9. Portal and internal information

Applicant currently sees invoice, payment status/rejection reason, proof upload/replacement when offered, visit schedule/location/status/invitation and phase open/closed. It has no audit plan or confirmation, supervision package, FNC, PAC, closure-meeting CR, or signed M6 closure courrier. Closed summary says the internal opinion was treated; it does not show its content. E10.

No confirmed internal-information leak was found in the inspected M6 applicant projection: API removes the entire internal opinion and assigned staff ID, whitelists visit fields and checks dossier ownership (foreign applicant gets 404). Generic meeting/invitation reads also check owner. This is source/test review, not a live penetration-test claim. Finance rejection explanation is intentionally applicant-visible. New inspection documents will need explicit audience policy: current generic file policy must not be assumed to distinguish unpublished/internal/final versions of nonexistent models. E7.

## 10. Operational discovery and UX gaps

| Actor | What exists | Gap classification |
|---|---|---|
| DN | Demandes cockpit routes to M6; invoice/proof waits and held-without-opinion explicitly named; detailed phase checklist shows paid/planned/held/opinion | **UX DISCOVERY GAP**: planning/ready supported work often requires opening dossier because global next action falls back to “Traiter [phase]” |
| DN | No plan-to-prepare/awaiting-plan-confirmation/result-incomplete/FNC/PAC/closure-ready states | Missing business models, not merely UX discovery |
| Finance | `/paiements-s5`, default landing; invoice_to_send/proof_to_validate/awaiting_applicant/done/inactive; new-proof-request marker | Discovery exists, but invoice is offered too early relative to FB-18 |
| R3/current CI | `/mes-inspections`, default landing; awaiting_payment/to_hold/verdict_due/closed/inactive, assignment and current payment | Queue starts from visit rows, so unscheduled phases absent; scheduling is currently DN work. Scope/report/FNC work absent from model |
| CI oversight | Assigned visit/payment/opinion visibility; all assignments only for SU | Missing read-only process projection and role separation |

Additional UI/server inconsistencies, left unchanged: DN detail renders a verdict form when paid/held although server rejects DN verdict writes; R3-only detail can show held while unpaid though queue/API correctly block it; DN detail helper assigns held work to DN while server assigns R3/CI; scheduling UI requires invoice while server does not. These are documented corrections for later work, not newly invented workshop requirements. E8/E9.

## 11. Reusable infrastructure

| Candidate | Classification | Reason |
|---|---|---|
| Generic payment attachment/proof/Finance decisions | REUSE AS-IS | FB-19 core primitives, ownership, versioning and transactions already exist |
| M6 invoice eligibility / Finance queue | REUSE WITH EXTENSION | Gate both command and discovery on authoritative confirmed planning |
| Meeting scheduling, slot checks, rescheduling | REUSE WITH EXTENSION | Dates/site/assignment reusable; no audit scope/plan identity or authoritative M6 attempt policy |
| Appointment negotiation/history/UI | REUSE WITH EXTENSION | Explicit owned confirmation exists elsewhere, but M6 excluded and plan-version binding absent |
| Document/version and asset primitives | REUSE WITH EXTENSION | Keep current-version/attachment machinery; add appropriate inspection ownership and audiences later |
| Protected file grant signing/expiry primitive | REUSE AS-IS | Existing protected delivery primitive; policies/context need extension for new owner models |
| File authorization/context | REUSE WITH EXTENSION | Define plan/result/FNC/PAC/CI audiences and phase-general signed-closure evidence |
| Audit-log writer | REUSE AS-IS | Actor/time/action persistence reusable; business decision history needs explicit entities/events |
| Generic signed phase closure | REUSE WITH EXTENSION | Existing draft/circuit/distinct return and atomic close, but no M6 readiness/integration |
| Other meeting CR lifecycles | REUSE WITH EXTENSION | Prepared/signed/final patterns reusable; distinct inspection closure-meeting identity and constraints missing |
| R3/CI cockpit shell, DN cockpit, Portal | REUSE WITH EXTENSION | Routing, lists, read-only presentation and shared payment UI reusable; states/ownership must change |
| Scalar opinion + auto-close orchestration | NOT SUITABLE | Cannot stand for validated package, individual FNC/PAC or signed closure |
| Analytics reports / diagnostic Finding | NOT SUITABLE | Neither is an inspection supervision report/FNC model |

## 12. PostgreSQL schema capability and minimum later deltas

A fresh disposable local PostgreSQL database replayed all existing migrations through 0021. `information_schema.columns`, `pg_tables` and `pg_constraint`/`pg_get_constraintdef` were queried read-only after replay. Captured catalog: [postgres-schema.json](../qa/inspection-v2a/postgres-schema.json). This verifies the repository-replayed schema, **not** development/staging deployment parity or historical record counts. The disposable DB was removed after the tests.

| Target | Classification | Smallest necessary later model work, not an approved design |
|---|---|---|
| Audit plan/notification/scope/participants | SCHEMA GAP | Inspection-linked identifiable versioned plan/document plus missing planning/transmission metadata |
| Applicant plan confirmation | SCHEMA GAP | Actor/time/event bound to actual plan version; revise site_visit confirmation restriction if meeting model reused |
| Validated audit result | SCHEMA GAP | Inspection-linked package/report evidence and explicit validation actor/time/state |
| Multiple FNC | SCHEMA GAP | Per-FNC identity/reference/inspection link/description/document ownership |
| PAC | SCHEMA GAP | Persist agreed PAC data and relationship after business definition; no reliable existing equivalent |
| Individual FNC lifecycle | SCHEMA GAP | Per-FNC state/decisions/reasons/actors/timestamps/history |
| Closure-meeting CR | SCHEMA GAP | Distinct inspection relationship and prepared/returned/final evidence; current site_visit constraints block reuse |
| Signed phase closure | SUPPORTED WITH APPLICATION WORK | Existing phase/circuit/version/asset structures can represent it; add M6 policy/commands/projection and retire auto-close |
| CI read-only projection | SUPPORTED WITH APPLICATION WORK | Permission/read-model work over existing data; CI/R3 identity separation still needs business decision |

These are lower bounds, not a proposed migration. No schema changes were generated. No generic documents table should be assumed: files are represented by owner rows, upload assets and document_versions. Planning, reports and findings cannot be safely shoehorned into a verdict note or generic audit JSON as a completed business model.

## 13. Historical compatibility

No existing user dossiers were inventoried or modified. Classifications below describe how representable historical states encounter a future rework; they are not claims about affected counts.

| Existing state | Required treatment / compatibility |
|---|---|
| Visit and R3 assignment | **readable**; preserve dates/site/assignee/history. **needs explicit recovery** for a genuine plan/confirmation; not_required must never become synthetic applicant acceptance |
| Invoice/payment/proof already present | **readable**; retain actual versions/Finance decisions. Whether pre-confirmation paid planning is **grandfathered** needs an explicit policy; no invented earlier plan |
| R3 opinion | **readable** as scalar opinion. **incompatible** as a validated supervision/FNC/CR package; open V2 work **needs explicit recovery** |
| Closed M6 from automatic opinion | Preserve original status/time/provenance; **grandfathered** transition requires explicit policy. **incompatible** as proof of signed closure; no automatic reopening or fabricated signed return |
| Already-open M7 | Preserve progression/history; explicit **grandfathered** policy required. Do not reopen M6 or fabricate evidence merely to satisfy a new guard |
| Historical closure URL/circuit, if any | **readable**, but classify authority only from real linked signed-return evidence; status/URL alone insufficient |
| Superseded/wrong-assignee visit opinions, multiple current visits or duplicate opinions | **needs explicit recovery** if present. Existing read-only integrity script is reusable; it was not run against user data |

Closed dossier (`completed`, `cancelled`, `rejected`) guards are distinct from closed phase guards. Scheduling and opinion require open M6, but held checks dossier openness, not M6 openness; shared M6 rescheduling lock also does not enforce phase-open as M3/M4 do. Do not claim all closed M6 records are uniformly immutable based on K7 alone. E1/E4/E7/E12.

## 14. Required FB comparison matrix

| ID | Workshop feedback | Current behavior | Status | Evidence | Gap / next action |
|---|---|---|---|---|---|
| FB-15 | Inspection fully reworked | Legacy payment/visit/global opinion → automatic closure still active | MISMATCH | E1/E6/E8 | Replace orchestration; reuse suitable primitives |
| FB-16 | Audit notification / audit plan | Visit creation/date/location/one assignee and applicant schedule; no actual notification/plan/scope/participants | PARTIAL | E1/E3/E8/E10 | Model and publish actual plan with required metadata/evidence |
| FB-17 | Applicant confirms audit plan | M6 explicitly not_required; SQL and policy exclude confirmation | NOT IMPLEMENTED | E3/E4 | Genuine applicant command and plan-version/actor/time evidence |
| FB-18 | Finance invoice after planning | Correct Finance role; immediate eligibility at M6 opening | MISMATCH | E2/E5/E9 | Gate Finance command and queue after confirmed planning |
| FB-19 | Applicant payment proof | Owned upload/replacement, versions, Finance validate/reject with reason; Portal current-file UI | GREEN | E2/E5/E10 | Reuse mechanics; preserve documented history/UI limits |
| FB-20 | Audit performed | Assigned held action requires validated payment; plan confirmation absent, no in-progress state | PARTIAL | E1/E11 | Bind readiness to agreed planning/payment evidence |
| FB-21 | Validated result: report + FNC + closure CR | Scalar verdict/note only; site_visit CR excluded | NOT IMPLEMENTED | E1/E3/E4 | Inspection-linked validated package and distinct closure CR |
| FB-22 | PAC | No reliable equivalent found | NOT IMPLEMENTED | E3/E12; search scope §1 | Confirm semantics/actors/dependencies before modeling |
| FB-23 | Individual FNC accept/reject/close | No individual FNC lifecycle; global opinion closes everything | NOT IMPLEMENTED | E1/E3 | Individual identities/decisions/history and all-required-resolution policy |
| FB-24 | Signed closure courrier | Generic M6 closure refused; any opinion auto-closes M6 | MISMATCH | E1/E6/E7 | M6 readiness + real signed circuit/return + atomic close and evidence-qualified unlock |
| FB-25 | CI read-only pilotage | CI-labelled r3_agent operates held/opinion/closure; assigned visibility only | MISMATCH | E2/E9/E11 | Reconcile actor identity, enforce read-only API/UI, provide oversight projection |

FB-11 remains the existing transversal ID: **M6-specific status MISMATCH**, not a new feedback item.

## 15. Confirmed mismatches and real clarification points

Confirmed: no confirmed audit plan; invoicing can precede planning; no validated audit-result package/FNC/PAC/closure CR; no independent FNC accept/reject/close; opinion auto-closes M6 without signed courrier, including adverse opinion; CI is operational. These are not contingent on new business decisions.

Business decisions genuinely still needed:

1. Map workshop R3 operational actor versus CI oversight to actual users/role keys. CI's read-only principle is already explicit; its operational replacement/allocation is not.
2. Define PAC semantics/data, responsible actor and relationship/order with each FNC's accept/reject/close decisions. **NEEDS BUSINESS CONFIRMATION**; no acronym expansion inferred.
3. Allocate supervision/package validation, FNC decisions and closure-meeting CR responsibilities. Define which findings are required/resolved and acceptance/rejection/closure meanings; do not derive them from the old three verdict values.
4. Specify whether audit-plan revisions need renewed applicant confirmation, and whether plan rejection/counterproposal is required (existing appointment negotiation is an option, not an invented requirement).
5. Agree explicit recovery/grandfathering for preexisting paid/opinion/closed-M6/already-open-M7 states. Preserve real history; no synthetic evidence or automatic reopening.

## 16. Recommended implementation slices in dependency order

Recommendations only; none implemented or authorized as migrations by this audit.

1. Resolve actor/PAC/FNC decision semantics and historical transition policy; inventory historical anomalies read-only in the intended environment.
2. Introduce authoritative audit notification/plan identity, versioned evidence, metadata and DN publication; add applicant-owned explicit confirmation and immutable actor/time/version history. Present work in DN/Portal queues.
3. Gate Finance invoice command and discovery after confirmed planning; reuse proof/rejection/validation primitives and preserve actual historical payments according to agreed policy.
4. Define authoritative inspection attempt/assignment and planning+payment readiness; enforce actual operator permissions and CI read-only access on server and UI.
5. Add inspection-linked supervision report, individual FNC identities and distinct closure-meeting CR, then package validation with real evidence.
6. Add agreed PAC relationship and independent FNC accept/reject/close history. Derive required-resolution readiness without a global verdict shortcut.
7. Integrate M6 generic closure draft/signature/real returned evidence, atomic close and M6→M7 boundary verification; retire auto-close. Include applicant closure visibility and historical policy.
8. Finish CI oversight projection, actor-specific discovery and cross-role acceptance. Each earlier slice should already carry its own permissions/projection/tests; this last pass verifies the complete circuit.

No unrelated M7 redesign, new generic workflow engine or other feedback rows are proposed.

## 17. Baseline verification

Fresh verification results are recorded below after execution. Logs are ignored local `.superpowers/inspection-audit-*.log`; full-suite results describe the current baseline, not compliance with the workshop target.

| Verification | Fresh result |
|---|---|
| API full suite, disposable migrated PostgreSQL | **1131/1131 passed**, 226 suites, 0 failed/cancelled/skipped/todo; 167.92 s |
| Admin full suite | **579/579 passed**, 58 files; 72.16 s |
| Portal full suite | **214/214 passed**, 22 files; 28.78 s |
| Total | **1924 passing tests** |
| Workspace typecheck | Passed for API, Admin, Portal and shared |
| Build | Not run in this audit; previous session results are not presented as fresh evidence |
| Existing migrations | Fresh replay through 0021 passed on disposable PostgreSQL; catalog captured; database dropped |
| Source changes / new tests | None; existing tests establish baseline and intentionally encode some obsolete behavior |

Commands (root unless noted):

```powershell
# API child process, apps/api cwd, DATABASE_URL overridden to a new disposable DB
node --import tsx src/scripts/migrate.ts
node --import tsx src/scripts/seed-system-parameters.ts
node --import tsx --test --test-concurrency=1 "src/**/*.test.ts"
# Fixture user 1 inserted only in that disposable database for existing FK fixtures.

npm test --workspace=apps/admin -- --maxWorkers=2 --minWorkers=2
npm test --workspace=apps/portal -- --maxWorkers=2 --minWorkers=2
npm run typecheck
git diff --check
```

The loopback-only temporary runner used a new `aidn_inspection_audit_*` database and removed it in `finally`; credentials were never printed. No existing user database was used for tests. Warnings in frontend logs concern existing React Router future flags, with no failing suites. Full logs: `.superpowers/inspection-audit-api-full.log`, `inspection-audit-admin-full.log`, `inspection-audit-portal-full.log`, `inspection-audit-typecheck.log`, `inspection-audit-migrate.log`.

Directly relevant existing tests exercised within those totals include API `site-visit-held.db/http`, `verdict-atomic.db`, `site-visit-reschedule.invariant`, `inspection-queue.db`, `applicant-view`, `meeting-status-site-visit.http`, negotiation, payment-decisions/finance-queue, file access/context, cockpit-next-action and phase-closure DB/routes. Admin covers site-inspection helpers/rail/payment/verdict, MyInspections, Finance queue and generic negotiation/closure UI. Portal covers dossier/phase wording, shared payment and generic meeting confirmation/report actions; no dedicated SiteInspectionSection test was found. Baseline green does **not** imply FB compliance: verdict atomicity tests explicitly assert the old auto-close and closure tests explicitly assert M6 unsupported. No unrelated failures were repaired and no browser E2E run is claimed.

## 18. Proposed focused browser acceptance plan

This is a later execution plan, not a browser replay performed by this audit. Use a fresh mock dossier and distinct DN, Finance, agreed operational R3, read-only CI, owner applicant, foreign applicant, Reception/Assistant DG and SU sessions. Do not reuse/mutate the existing Formal demonstration dossier for this audit.

| Step | Current-baseline observation to reproduce | Later workshop acceptance |
|---|---|---|
| Open M6 | M5 closed permits DN opening; Finance invoice task appears immediately | Agreed opening preserved, planning task discoverable |
| Plan | DN sees one assignee/date/location, no actual plan file | DN publishes real plan/scope/participants/site/date evidence; owner applicant receives it |
| Confirm | No M6 confirmation command; download is passive | Explicit owned confirmation stores actor/time/exact plan version; foreign applicant denied |
| Invoice | Finance can invoice before planning | Before valid confirmation, command and queue block invoice; afterward Finance discovers it |
| Payment | Invoice visible; proof upload → review → reasoned replacement → validation | Owner isolation, actual versions, correct Finance permissions; unsupported actors denied |
| Held | Unpaid held rejected; assigned paid visit accepted | Both confirmed plan and validated payment required; unassigned/operator-forbidden users denied |
| Result | No report/FNC/PAC/closure CR controls; one verdict note | Real supervision report + FNC(s) + distinct closure CR, with agreed validation/evidence lifecycle |
| Individual FNC | Cannot represent #1/#2 independently | Close #1 while #2 remains unresolved; independent reasons/history, closure still blocked |
| PAC | No action | Execute agreed dependencies and actors; do not assume ordering until confirmed |
| Closure | Any opinion closes M6, even non_compliant | Opinion alone and unsigned draft leave M6 open; missing package/unresolved required FNC block closure |
| Signed return | M6 generic circuit unsupported | Authorized draft → signature circuit → distinct signed return; stale/foreign/unsigned evidence refused; close and next-phase availability atomic |
| Portal/security | No internal opinion/assigned ID in owner payload | Published plan/result/FNC/PAC and signed closure only per agreed audiences; internal drafts/notes protected |
| CI | Assigned CI user can operate held/verdict | Read-only plan/payment/result/FNC/PAC/closure pilotage; mutation denied via direct HTTP as well as UI |
| Historical | Old opinion/close/payment/assignment remain representable | Original evidence readable; explicit recovery/grandfathering, no manufactured plan/signature or reopened historical phase |

Stop after this audit. No implementation slice has been started.

# FORMAL-V2A — M4 current-state audit and target architecture

Date: 2026-11-11. Baseline: `39c2e901ea66cff4de3d09235e69d4df83b314a1`.
Scope: inspection, targeted verification and documentation only. No application
source, migration, production data or business behavior changed in this task.

**Decision: Option C, a bounded backend orchestration hardening.** Four reachable
command-integrity gaps rule out a read-model-only delivery: status-only DG return,
mutable closed-M4 meetings, multiple active formal meetings, and readiness that
can become false between closure deposit and signed return. Reuse the existing
commands, versioning, negotiation and generic closure infrastructure. Do not copy
M3's team/legal/CI orchestration or replace M4 with a new persisted status machine.

**Historical boundary:** OMA-FORMAL describes a different, referenced Mongoose
application. Active M4 is PostgreSQL, with eleven fixed supporting slots. It has
no `DocumentRequirement`, `DocumentSubmission`, `formalRequestStatus`, M4 DN
document review, or OMA-FORMAL-8 replacement workflow. These are not missing reads
of an already implemented active feature. Sections 5, 14 and 24 explain the
consequences. The brief's nonblocking supporting checklist is the target baseline;
the active implementation still blocks **closure**, although not DG or scheduling.

Evidence convention: paths and line numbers below refer to this baseline.
`API/` means `apps/api/src/modules/`, `schema` means
`apps/api/src/shared/db/schema.ts`. Findings distinguish source-reachable paths,
failure scenarios inferred from transaction boundaries, and tests actually run.
No production dossier inventory, concurrency stress run or browser replay was
performed for this audit. Passing existing tests does not disprove uncovered bugs.

## 1. Current M4 lifecycle

| Step | Artifact/source of truth | Command | Actor | Current guard | Resulting state |
|---|---|---|---|---|---|
| Activate | M3/M4 phase rows; fixed slot rows | `openFormalPhase` | DN agent/supervisor/SU | Open dossier, closed M3, no M4 | Open M4, then 11 missing slots; not one transaction |
| Register formal courrier | `dg_circuit_documents`, linked asset/version | `submitFormalLetter` | Own applicant or DN/SU | Dossier open; locked open M4; no letter | One `formal_request_letter`, `submitted`, independent version ownership |
| Supporting upload | Fixed slot + linked current version | `submitDocument` | Own applicant | Open phase/dossier; locked missing slot | `submitted`, URL/time; one-shot |
| Supporting review | Not implemented in M4 | None | None | None | No M4 verdict or reviewer |
| Corrected upload | Not implemented in M4 | None in M4; M5 `resubmitDocument` later | Applicant in M5 | M5 rejection/correction guard | Replaces version and resets M5 evaluation, not a generic M4 submission |
| DG transmission | Letter circuit | `confirmPrintedForSignature` via courriers | Reception/assistant DG/SU | Open dossier/phase; `submitted` | `in_signature_circuit`, sent date |
| DG return | Letter circuit + returned version | `returnSigned` | Same | New asset; circuit locked in signature | Current version replaced, `pending_review`, dates, audit |
| Legacy alternative | Letter status/timestamps only | `markLetterSigned`, then `markLetterPendingReview` | Same | Open dossier; expected prior status | `submitted → signed → pending_review` **without returned scan** |
| Formal meeting plan | `meetings`, negotiation event | `scheduleMeeting` | DN agent/supervisor/SU | Open M4/dossier; formal letter `pending_review` | Scheduled, awaiting applicant; checklist not checked |
| Confirmation | Meeting + event | Applicant confirmation / staff offline confirmation | Own applicant / DN/SU | Locked scheduled meeting; expected negotiation state; dossier open | Confirmed; evidence event |
| Counter-proposal | Meeting + events | Propose alternate, accept/refuse alternate | Own applicant / DN/SU | Ownership; locked scheduled meeting; expected confirmation state | Awaiting DN, refusal or replacement confirmed meeting |
| Replanning | Old/new meeting rows | `rescheduleMeeting` | DN/SU | Scheduled meeting, dossier open | Old `rescheduled`, new scheduled/awaiting applicant; history retained |
| Held/absent/cancelled | Recorded meeting outcome | `markMeetingStatus` | DN/SU | Scheduled and operationally confirmed; dossier open | `held` / `no_show` / `file_cancelled`; M4 cancellation also rejects dossier |
| DN meeting report | `meeting_report` version | `attachMeetingReport` | DN/SU | Held; report not frozen by signed/final copy | Optional versioned report |
| Applicant signed report | `meeting_report_signed` version | `submitSignedMeetingReport` | Own applicant | Held; DN report; no signed copy; dossier open | Signed copy, freezes original report |
| Recevability courrier | No distinct active M4 artifact | None found | None | None | No active recevability gate |
| Closure deposit | `phase_closure_circuits`, draft version | `startPhaseClosure` | DN supervisor/SU | Locked open phase; returned letter; no persisted missing slot; resolved latest meeting | Unique submitted closure; M4 remains open |
| Closure print/circuit | Closure circuit | `markPhaseClosureInCircuit` | Reception/assistant DG/SU | Locked submitted closure; dossier open | `in_signature_circuit` |
| Signed closure return | Signed closure version, circuit, phase | `recordPhaseClosureReturn` | Same | Locked circuit and phase; open dossier/phase; expected circuit state | Atomic signed return + M4 `closed`, dates/URL + audits |
| Phase 3 availability | Closed M4 | `openDeepEvaluationPhase` (M5) | DN/SU | Open dossier, closed M4, M5 absent | M5 phase/payment/evaluations created separately; not auto-opened by M4 |

Anchors: `API/formal-request/formal-request.service.ts:72,119,188,222,260`;
`API/courrier-tasks/courrier-tasks.service.ts:425,474`;
`API/meetings/meetings.service.ts:391,553,596,660`;
`API/meetings/meeting-negotiation.service.ts:57,80,123`;
`API/phase-closure/phase-closure.service.ts:98,148,180`;
`API/deep-evaluation/deep-evaluation.service.ts:66`.

## 2. Current persisted state

| Fields/relationship | Actual meaning | Classification |
|---|---|---|
| `phases.id/requestId/phaseCode/openedAt` | Phase identity and activation | A |
| `phases.status/closedAt` | Persisted lifecycle summary, normally written with closure evidence | B; historical inconsistency possible |
| `phases.closureDocumentUrl` | Mirror of signed closure, or old direct-close evidence | B / D depending origin |
| `phases.closureNote` | Recorded business note | A |
| Formal slot `id/phaseId/slot` | One fixed requirement instance | A |
| Slot `status/submittedAt` | Submission summary; only missing/submitted | B |
| Slot `fileUrl` | Original submission reference also presented as current file | A/B ambiguity; see section 13 |
| Letter circuit `id/requestId/entityType` | Unique dossier/courrier relationship | A |
| Letter circuit `status` | Physical circuit summary, also independently advanced by legacy shortcuts | B on physical path; C on bypass path |
| Letter deposit/signature/signed/review dates | Event dates; do not independently prove file evidence | A event records, integrity depends on command |
| Meeting `phaseId/type/agent/schedule/location` | Meeting identity and appointment | A |
| Meeting `status` | Business outcome, not redundant phase state | A |
| Confirmation/alternate dates and state | Summary of append-only negotiation events | B |
| Meeting report/signed URLs and dates | Evidence references/current-version mirrors | A/B |
| Closure draft/return URLs, creator and dates | Documentary and event evidence | A |
| Closure `status` | Circuit summary with database consistency checks | B |
| Dossier `status/rejectionReason` | Overall lifecycle/outcome; cancellation can reject dossier | A business outcome, not an M4 stage |
| Version owner/file/MIME/uploader/time | Durable polymorphic evidence history | A |
| Version `isCurrent/trashedAt` | Current/history metadata | B |
| Upload uploader/app/origin/storage/owner | Ingestion provenance and ownership | A |
| `formalRequestStatus`, generic submissions, recevability IDs | Absent active schema; reference-only design | D, not fields to remove here |

Schema anchors: circuits `schema:408-422`, phases `509-524`, closure `531-572`,
meetings `585-646`, slots/evaluations `715-745`, versions `842-866`, assets `914-934`.
There is no direct M4 meeting FK or one persisted workflow-stage column: reads
select meetings through phase identity, and circuits through request/entity type.

## 3. Artifact versus progression state; comparison with M3

A = real artifact/reference; B = useful derived cache; C = parallel progression;
D = legacy/compatibility. Persistence alone is not a defect. Retain circuit states,
phase lifecycle and negotiation summaries; make their transition authors reliable.

Concrete divergences: shortcut `pending_review` need not have returned evidence;
partially initialized slots can pass closure's missing-row count; an M5 correction
changes the current version without changing M4's displayed URL. These justify
targeted repairs, not removal of every stored status.

| Concept | M3 | Active M4 | Gap / direction |
|---|---|---|---|
| workflowStage | Backend artifact-derived | No coherent Formal stage projection | Add small derived projection, no stage column |
| nextAction | Backend owner/action | Admin/Portal/cockpit predicates | Centralize core progression; separate checklist actions |
| capabilities | Actor-aware backend | Route guards + local UI predicates + meeting adapter | One authority policy shared by reads/writes |
| readiness | Artifact policy, held final meeting | Generic closure policy; status/count/resolved meeting | Preserve generic host, correct M4-specific facts |
| artifact snapshot | Repeatable-read service; batched cockpit | Sequential bundle/closure reads | Coherent snapshot; batch multi-dossier facts |
| closed phase | M3-specific guards/projection | Several guards check dossier only | Enforce M4 closure on all M4 writes |
| actor authority | Distinct supervisor, assistant DN, DG/legal | DN agent can open/plan; supervisor deposits closure | Preserve actual M4 ownership unless explicitly revised |
| evidence verification | Linked/current/physical evidence in key guards | Status-only shortcuts; mixed raw URLs/current versions | Verify required durable evidence, not dates alone |
| meetings | Active-attempt guard; failed history; held gate | Historical replacements, but duplicate active M4 allowed | Reuse lock/history mechanics; add M4 invariant |
| closure | Shared signed-return infrastructure | Same subsystem | Reuse, revalidate/freeze before final return |

M3 foundations: `docs/technical/prelim-v2a.md` (artifact snapshot, 13 readiness
conditions, no invented recovery evidence), `prelim-v2b.md` (Admin authority),
`prelim-v2c.md` (external projection), `prelim-v2d.md` (runtime validation).
M4 does not need orientation, proposal CI, two DG cycles, legal Decision or new team.

## 4. Formal courrier gate

Portal ownership is checked in `API/formal-request/formal-request.controller.ts:14,
36,53`; staff DN/SU can use the same upload route (`formal-request.route.ts:34`).
The command accepts `uploadAssetId`, locks phase and asset, creates a unique
letter circuit, links `dg_circuit_document` ownership and versions transactionally
(`formal-request.service.ts:124-181`). A retry with the same attached asset returns
the existing circuit; another upload is rejected. The retry may succeed after
closure, but does not mutate evidence. This is not a closed-phase write bypass.

Physical deposit/internal scan is supported **as a staff-uploaded file**, not an
unscanned paper registration. Upload provenance records staff/applicant, app and
origin; there is no explicit business `portal/physical/internal` source field.
Admin's letter card offers no staff registration control despite API support.
`useFormalLetterActions.ts` is unused; `FormalLetterCard.tsx:21` tells staff to wait
for the applicant. Target: explicit scan-on-behalf action, provenance and audit.

The main guard is preserved today up to scheduling: zero supporting submissions
does not prevent letter registration, DG print/return, or scheduling once the letter
is `pending_review` (`meetings.service.ts:414-426`). Supporting completion **does**
block generic closure (`phase-closure.policy.ts:69-72`). That is an active old rule
which conflicts with the brief's broader nonblocking checklist target; it is not a
DG gate violation. Remove that coupling deliberately in the later implementation,
with changed tests, while documenting M5's separate evaluation obligations.

## 5. Supporting checklist and OMA-FORMAL-8

Active slots (`formal-request.service.ts:34-49`, `schema:117-134`):
`form_dn_air_r2_3_f_e_010`, `form_dn_air_r2_3_f_e_012_personnel`,
`certification_personnel_list`, `maintenance_procedures_manual`, `quality_manual`,
`sms_manual`, `capability_list`, `training_program`, `subcontractor_contracts`,
`technical_documents`, `compliance_statement_011`. The formal letter is separate.

| Question | Active answer |
|---|---|
| Seeding | Eleven rows inserted when M4 opens; no generic catalog seed |
| Repeatability/conditionality | One row per `(phaseId,slot)`; no conditional or repeatable requirement model |
| Status | `missing` / `submitted`, not review outcomes |
| Upload | Applicant-only route, locked missing slot, same-asset replay supported |
| DN review / requires_correction | Absent in M4; evaluation belongs to M5 |
| Replacement/archive/latest-active submission | No active M4 submission entity or archive state |
| File currentness | Version owner and partial unique current index; not a latest-active submission query |
| Gate exclusion | Excluded from DG/schedule; included in current closure readiness |

OMA-FORMAL-8's `requires_correction → old submission replaced → old document
archived → new submission submitted → DN review again` exists in legacy history,
not active M4. Active M5 `resubmitDocument` versions corrected slot evidence and
clears verdict/evaluation time/deadline (`deep-evaluation.service.ts:267-325`).
It does not implement the generic legacy submission lifecycle.

Conclusion: keep the active fixed checklist for immediate hardening. It cannot
be advertised as the generic reviewed checklist described in the legacy spec.
Porting review/replacement/conditionality requires its own scoped design, including
ownership relative to M5. Do not silently import fourteen legacy requirements,
duplicate DN review in two phases, or treat missing legacy models as runtime bugs.

## 6. DG circuit

Active model: `dg_circuit_documents(entityType='formal_request_letter')` plus the
generic courrier task adapter, not legacy `DGReview`. There is one circuit per
request/entity; the document has independent version ownership. Reception,
assistant DG and SU handle print and signed scan; DN consumes the returned letter.
No structured DG accept/refuse business decision exists for this M4 circuit:
`pending_review` means returned for treatment, not supporting-document approval.

The proper return path locks the circuit, trashes the old current version, writes
the returned scan, links asset, records timestamps and audit in one transaction
(`courrier-tasks.service.ts:474-541`). Relocation happens after commit. It shares
M3's physical-print/scan principle, but not all M3 locking: M4 guard checks precede
the return transaction; print uses an unconditional update outside a transaction.

**F1 / P1:** exposed legacy commands reach `pending_review` through two status-only
updates, without print or return file. Routes/controllers really call them; these
are not retired 410 routes (`formal-request.route.ts:38-48`, controller `markSigned`
and `markPendingReview`, service `:188-253`). Scheduling/closure trust that status.
Retire these mutating shortcuts or route them through an evidence-requiring
command; a compatibility response must not fabricate a returned document.

Circuit duplication is constrained; documentary bypass and stale guard windows
are the material problems. Validate the historical owner fallback before using
its evidence; numeric ID coincidence is not provenance (section 14).

## 7. Formal meeting

Type `formal`, DN agent/supervisor/SU plan and record outcomes. Applicant confirms
or proposes another slot; DN accepts/refuses or records offline confirmation.
Event history is durable. Replan/accepted alternate inserts a replacement row and
marks the original `rescheduled`, preserving its appointment and history. Slot
conflicts roll back replacement; negotiation updates lock the meeting.

**F2 / P1:** `meeting-write.ts:32-38` checks phase openness only for M3. For M4 it
checks dossier openness. A closed M4 inside an active dossier can still accept
meeting negotiation, outcome or report writes. `bundle-meeting.ts:58` and cockpit
read-only predicates repeat the M3-only condition. A leftover confirmed M4 meeting
can even be cancelled after M4 closes, rejecting the later-phase dossier.

**F3 / P1:** `meetings.service.ts:410-412` prevents duplicate scheduled/held attempts
only for M3. M4 allows multiple formal meetings at different slots. The DB unique
index (`schema:621`) protects an agent/time, not one active formal meeting per
phase. Bundle and closure choose the latest non-rescheduled date; another meeting
remains actionable by ID. Applicant ownership prevents cross-dossier action,
but not targeting an obsolete still-scheduled duplicate in the same dossier.

**F4 / P2, policy discrepancy:** `no_show` satisfies the existing resolved-meeting
closure test. Pure policy also accepts `file_cancelled`, but normal M4 cancellation
rejects the dossier, so dossier-open guards prevent normal closure afterward.
Do not claim cancellation normally unlocks M5. A held meeting is not required
today. Target should require held evidence for the intended main sequence; keep
failed attempts as history and allow a deliberate replacement, not automatic
progression. Changing the old dossier-rejection semantics of cancellation needs
an explicit policy decision; do not inherit M3 retry semantics automatically.

DN CR and applicant signed CR exist and freeze correctly on signed return, but
neither is a current closure gate. M4 needs the active-attempt invariant and closed
phase protection; it does not need M3's two distinct meeting types or final CR.

## 8. Recevability versus closure courrier

| Evidence | Current M4 closure requirement | Target recommendation |
|---|---|---|
| Formal meeting held | Not required; latest resolved outcome suffices | Require held, keep failure history distinct |
| Meeting report | Optional | Keep optional until explicit rule says otherwise |
| Applicant signed meeting report | Optional | Keep optional and immutable after closure |
| Recevability courrier | Not currently used; no dedicated active model/command | Do not invent artifact or treat a label as evidence |
| Phase closure courrier draft | Required to start supported closure | Required |
| Formal letter DG return | Required as `pending_review`; shortcut bypass exists | Require actual linked returned evidence |
| Signed closure return | Required; performs actual close transaction | Required, remains final gate |
| Supporting completion | Required by current readiness | Parallel follow-up; remove progression coupling under brief |

There are not two active alternative recevability/closure documents. Recevability
is a missing explicit business concept in this implementation; the closure courrier
is a separate, implemented final evidence chain. Whether it may carry a recevability
decision in its content is a product/document-template question, not proof of an
existing command. Do not add a second mandatory courrier on assumption.

The supported close path follows the CDC principle: the signed formal closure
courrier materializes transition. Direct phase-close endpoints are retired (410).
Historical closed rows can predate this infrastructure; never infer a signed
closure from the phase flag alone.

## 9. Generic closure reuse

`API/phase-closure/` already hosts M3/M4/M5 readiness, deposit, reception print,
DG scan and final close. DN supervisor/SU deposits; reception/assistant DG/SU
prints and records the return. Closure documents share owner
`phase_closure_document`, owner ID = phase ID. Return uses a distinct asset from
the draft, versions evidence, and updates circuit + phase + audit atomically.
M5 becomes available, not automatically created. `phases.closureDocumentUrl`
mirrors the signed return. No independent M4 close command should be added.

**F5 / P1:** readiness is checked at deposit (`phase-closure.service.ts:107-109`),
but not again at return (`:186-193`). Source-reachable sequential counterexample:
returned letter + complete slots + held meeting → deposit closure → schedule a
new future formal meeting → signed closure return. The new meeting is unresolved,
yet the final command still closes M4. No concurrency is needed for this path.
Target: freeze substantive M4 progression once closure starts and revalidate final
facts under compatible locks. Keep this a phase-specific policy in the shared
closure service, not a copied M4 closure subsystem. Recovery from a blocked
closure needs an audited explicit action; do not silently discard real drafts.

## 10. Portal projection

The bundle is **server-whitelisted**, not a full staff object filtered in React.
Ownership is enforced before reads/uploads. Explicit mapping selects phase dates,
document slots/current-version metadata, letter summary, audience-specific meeting
and neutral `closureInProgress`. Applicant meeting projection omits staff IDs,
internal remark and staff negotiation history. No cross-dossier leak was found in
this path. Supporting slot IDs remain technical command/evidence identifiers;
their presence alone is not a critical security defect.

**F6 / P2:** the applicant letter summary still exposes internal circuit ID, raw
status, `signedAt` and `pendingReviewAt` (`formal-request.service.ts:57-66,438`).
Portal maps the same circuit vocabulary to labels (`FormalPhaseSection.tsx:29`).
This needs an external processing projection; no readiness object, full DG row or
staff actor IDs should be introduced. Closure files are deliberately staff-only;
a neutral external closure status does not authorize a download.

**F7 / P2 supporting F2:** Formal section passes confirmation/report panels without
`readOnly` (`FormalPhaseSection.tsx:276,280`). These default false and do not consume
the surrounding read-only provider (`MeetingConfirmationPanel.tsx:79,105`,
`MeetingReportPanel.tsx:39,49`, `DossierView.tsx:184`). Together with the backend
M3-only closed predicate, a held closed-M4 report can advertise a signed upload.
Fix both server commands/capabilities and Portal defenses.

External current concepts: formal letter submission, missing/submitted checklist,
meeting proposal/confirmation/counter-proposal, report/signed report, neutral
closure progress and closed phase. There is no M4 corrections-requested UI backed
by active review state. Do not display fictional DN review progress.

## 11. Admin UX

The workspace displays letter status/current evidence and version counts, eleven
supporting uploads, meeting,
checklist, next action and shared closure card. It answers what happened and
which files exist, with dates/version counts. The generic closure endpoint answers
whether a closure may start. Ownership labels exist, but progression is fragmented.

**F8 / P2:** local `formalNextAction` prioritizes missing supporting pieces before
letter circuit work (`apps/admin/src/pages/phases/formal/helpers.ts:109,119`).
Portal presentation does similarly before meeting negotiation
(`FormalPhaseSection.tsx:69,72`). Reception may have actionable print work while
the Formal workspace says wait for applicant documents. The fixed progress/checklist
mixes parallel completeness with core progression, obscuring available work.

**F9 / P2:** DN scan-on-behalf API has no Formal letter-card action (section 4).
**F10 / P3:** local closure blockers repeat backend readiness
(`FormalPhasePage.tsx:48,143`, `formal/helpers.ts:30`). Server still authorizes the
actual operation; this is duplicated logic, not client-side authorization bypass.
Resolved meeting indicators can look successful for absence, further obscuring
the current semantics. Target one server-owned next action, separate supporting
follow-up and explicit outcome labels; no visual redesign in this audit.

## 12. Real role matrix

DN = `dn_agent` / `dn_supervisor`; own = authenticated applicant's dossier/meeting.
Roles are cumulative; the table describes grants from individual roles.

| Action | Applicant | dn_agent | dn_supervisor | SU | reception | assistant_dg | assistant_dn |
|---|---|---|---|---|---|---|---|
| Read M4 bundle | Own | Yes | Yes | Yes | No | No | No |
| Open M4 | No | Yes | Yes | Yes | No | No | No |
| Register formal letter | Own | Yes | Yes | Yes | No | No | No |
| Upload supporting slot | Own | No | No | No via this applicant route | No | No | No |
| M4 review/correction command | Absent | Absent | Absent | Absent | Absent | Absent | Absent |
| Formal DG print/return | No | No | No | Yes | Yes | Yes | No |
| Legacy DG shortcuts | No | No | No | Yes | Yes | Yes | No |
| Plan/status/DN report/offline negotiation | No | Yes | Yes | Yes | No | No | No |
| Applicant confirm/alternate/signed report | Own | No | No | No via applicant route | No | No | No |
| Read closure state | No | Yes | Yes | Yes | Yes | Yes | No |
| Deposit closure | No | No | Yes | Yes | No | No | No |
| Closure print/return | No | No | No | Yes | Yes | Yes | No |
| Download M4 supporting/report evidence | Own | Yes | Yes | Yes | No | No | No |
| Download formal DG evidence | Own | Yes | Yes | Yes | Yes | Yes | No |
| Download closure evidence | No | Yes | Yes | Yes | With circuit | With circuit | No |

Other roles (`assistant_dj`, inspection/certificate roles) gain no M4 command
authority from those roles alone. They may own other dossier stages. M5 reviews
of formal slots are separate DN commands; they are not M4 permissions.
Evidence: `formal-request.route.ts:16-52`, `meetings.route.ts:17,24,38,69`,
`phase-closure.route.ts:14,18,22`, `files/file-access.policy.ts:30-95`.
M4 opening/planning by agent is current policy, not automatically a defect because
M3 reserves some actions for supervisors. Preserve this unless business ownership
is deliberately changed. Assistant DN is not a substitute for DN agent here.

## 13. Files, versions and evidence policy

| Evidence | Owner/currentness | Applicant / staff access | History and caveat |
|---|---|---|---|
| Formal letter + DG scan | `dg_circuit_document`, circuit ID | Own applicant; DN/SU/reception/assistant DG | Returned version replaces current, original retained; legacy owner fallback exists |
| Supporting slot | `formal_request_document`, slot ID | Own applicant; DN/SU | One-shot M4; M5 may replace current version |
| DN meeting report | `meeting_report`, meeting ID | Own applicant; DN/SU | Versioned; frozen once signed return exists |
| Applicant signed report | `meeting_report_signed`, meeting ID | Own applicant; DN/SU | Separate chain; immutable same-asset replay |
| Closure draft/return | `phase_closure_document`, phase ID | Staff DN/SU; reception/assistant DG with actual circuit; no applicant | Draft superseded by signed current version; historical versions remain authorized |

At most one current version per owner is protected by partial unique index
(`schema:858-866`). `trashCurrentVersions` retains old rows and marks them
non-current/trashed (`uploads/upload-attachment.ts:216-229`). Files resolve linked
ownership server-side (`files/files.service.ts:21`, `file-context.ts:82-95`);
knowing a URL does not grant access. Historical access is intentional, not a leak
solely because a version is no longer current.

**F11 / P2:** legitimate M5 correction trashes previous slot versions, creates
current corrected evidence and updates `documentEvaluations.resubmittedFileUrl`,
but not `formalRequestDocuments.fileUrl` (`deep-evaluation.service.ts:300-311`).
M4 bundle uses original slot URL with the new current-version upload date
(`formal-request.service.ts:407-415`). This is an ambiguous original/current
evidence presentation. Decide and expose both meanings, or use authoritative
current version consistently; do not silently rewrite historical evidence.

Linked assets are relocated after commit; stale **unlinked staging** cleanup uses
row locks/SKIP LOCKED and excludes linked dossier evidence (`uploads.service.ts:
154-188`). Address rewrite already covers slot/evaluation URLs, reports, old phase
closure, closure draft/return and version references (`files/address-rewrite.ts:
27-39`). Do not create a second rewrite registry.

**F12 / P3:** analytics demo reset deletes phase/slot/meeting/circuit rows without
covering all corresponding polymorphic version/asset owners
(`scripts/seed-analytics-demo-data.ts:157-217`). This can leave unresolved demo
evidence. It is dev-tooling debt, not demonstrated production corruption.
Full dev reset has loopback/name/explicit-yes guards (`scripts/db-reset-dev.ts:
23-67`); it is not a dossier migration or recovery tool.

## 14. Historical compatibility and exploration evidence

Read active cache manifest/current task, Admin/Portal maps, workflow notes, QA
commands and PRELIM-V2A/B/C/D reports. Requested `04-backend/API_ROUTES.md` and
`05-data/DATA_MODELS.md` do not exist here; active equivalents include
`exploration-cache/project/architecture.md`, `project/database-schema.md`,
`project/legacy-phase2-courrier-audit.md`, with source routes/schema authoritative.
The old schema overview's table count is stale; do not use it as a schema inventory.
Requested `oma-phases/`, `documents/`, `dg-circuit/`, `portal/`, `admin/` module
names describe the reference structure; active equivalents are formal-request,
phases, courrier-tasks, uploads/files, meeting, phase-closure and shared API routes.

OMA-FORMAL-1..8 summaries were located and reviewed under
`exploration-cache/reference/aidn-v2-legacy/exploration-cache/tasks/summaries/`:
`2026-05-26-oma-formal-1-api-foundation.md` and
`2026-05-27-oma-formal-{2-formal-courrier-registration,3-dg-circuit,
4-formal-meeting,5-supporting-document-uploads,6-document-review,
7-phase-closure,8-corrected-document-reupload}.md`.
OMA-FORMAL-0 was not located. Local `git log --all --grep=OMA-FORMAL` found no
matching commits. The later legacy summaries also show evolving closure rules;
they are historical context, not evidence of active implementation. The active
July legacy-courrier audit already documents the print/scan sequence.

| Possible existing active data | V2 handling |
|---|---|
| Open M4, valid letter/current scan and one meeting | Resume naturally from artifacts |
| Submitted original letter | Resume physical DG circuit |
| Legacy `signed` / status-only `pending_review`, no provable returned file | Explicit recovery to register real return; no synthetic evidence |
| Empty/partial slot initialization | Explicit audited repair of missing fixed rows; no submitted/reviewed invention |
| Multiple non-rescheduled meetings | Review authoritative attempt; explicitly supersede others with preserved history |
| Held meeting without CR | Resume under current optional-report rule; do not invent CR |
| `no_show` previously considered ready | Preserve outcome/history, require replacement for stricter future held gate |
| Closed M4 with old closure URL but no circuit | Legacy read-only, provenance label; no fake new signed circuit |
| Closed M4 without any closure evidence | Legacy anomaly/read-only and explicit support review; never infer signature |
| Letter versions apparently stored under old `formal_request_document` owner | Existing heuristic is not proof of ownership; validate dossier/provenance or require recovery |
| M5 corrected formal slot | Present original versus current evidence consistently |
| Generic legacy requirement/submission records | Different repository/data store; no automatic active SQL migration |

No live database inventory was made. These are code-supported compatibility
classes, not claims that a given number of production dossiers has each anomaly.
**F15 / P2:** fallback in `formal-request.service.ts:384-393` reads old letter
versions when new-owner versions are absent and circuit ID does not collide with
this phase's slot IDs. It does not check slots in another dossier: an unrelated
slot can share that numeric ID, and its versions may be presented as this letter's
metadata/URL. This is an ownership heuristic, not proven legacy provenance.
Validate resolved dossier/owner before projecting it; otherwise require recovery.
File download authorization remains separate, so this is not evidence of a
cross-dossier download bypass. Never fabricate DG return, held meeting, review
verdict or signed closure to make a stage appear complete.

## 15. Transactions and concurrency

| Command | Transaction / lock / uniqueness | Idempotence | Material risk |
|---|---|---|---|
| Open M4 | Separate phase/slot/audit writes; unique request/phase + phase/slot | Existing phase refused | Partial initialization, F13 |
| Register letter | TX; dossier SHARE, phase UPDATE, asset lock; unique circuit | Same attached asset | Sound duplicate protection |
| Legacy DG status | No TX; read then unconditional update | Status-dependent refusal | Documentary bypass, stale overwrite, F1 |
| Generic M4 print | Guard/read outside TX; unconditional update | No | Duplicate audit/date; race with shortcut/closure |
| Generic M4 return | TX circuit UPDATE + asset/version/audit; open checks before TX | Same asset | Strong evidence atomicity, stale phase guard window |
| Supporting upload | TX locked slot + asset; phase read without lock; phase/slot and current-version unique | Same asset | Same-slot uploads serialized; must also serialize with closure before nonblocking target |
| Meeting create | TX, dossier SHARE; M4 phase not UPDATE locked; agent/time unique | No | Different-slot duplicates, closure race, F3/F5 |
| Negotiation/replan/status | TX meeting UPDATE, events/audit; replacement slot unique | Confirm supports retry | Same-row serialization; no closed-phase/active-attempt protection |
| DN/signed report | TX meeting UPDATE, asset/version/audit | Same asset | Correct freeze; closed-M4 hole |
| Closure deposit | TX dossier SHARE + phase UPDATE; unique closure | Same draft URL | No duplicate circuit; later facts remain mutable |
| Closure return | TX closure UPDATE + phase UPDATE; signed version + audits | Same signed URL | Atomic close; no readiness recheck, F5 |
| Open M5 | Separate phase/payment/evaluation writes; phase unique | Existing phase refused | Partial initialization; adjacent scope |

**F13 / P2:** M4 slot initialization failure after phase insert leaves an existing
phase; retry refuses `PHASE_ALREADY_OPEN`, uploads fail `SLOT_NOT_FOUND`
(`formal-request.service.ts:87-102,289`). This is a failure scenario inferred from
transaction boundaries, not an injected runtime failure in this audit.
**F14 / P2:** closure only counts persisted missing slots, so an empty/partial
checklist can pass while bundle synthesizes missing rows (`phase-closure.policy.ts:
169`, `packages/shared/src/applicant-actions.ts:84`, formal service `:403`). This
is distinct from healthy seeded dossiers and from the proposed nonblocking rule.

Use one compatible dossier/phase/meeting/circuit lock order in subsequent fixes.
A read-only phase check before a transaction is insufficient for close races.
Do not add a uniqueness migration until existing duplicates are inventoried and
classified. Serialized phase-level schedule checks can be the first safe step.
No concurrent stress or fault-injection claim is made here.

## 16. Queries and read model

Source inspection, **not runtime query measurement**:

| Surface | Current read behavior |
|---|---|
| Populated Formal bundle with slots and letter | Seven base SQL reads: phase, circuit, slots, batched slot versions, letter versions, meeting, closure flag |
| Applicant bundle with meeting | Above + dossier/phase/latest negotiation event + ownership: typically 11; legacy fallback adds one |
| Staff bundle with meeting | Typically 12; alternate collision read adds one; legacy fallback adds one |
| Separate closure state | Two reads, or five for open phase without circuit (three M4 fact reads) |
| Admin workspace | Bundle + closure state + dossier state + phase summary; repeated dossier hooks share query keys |
| Dossier cockpit/list | Existing bulk facts and pure next-action mapping; do not call a new per-dossier workflow endpoint in a loop |
| Portal dossier | Progress eagerly queries M3–M7 once processing starts; section bundles share query keys |

Anchors: formal service `:334,343,353,360,372,384,423,436`;
`bundle-meeting.ts:56-60`, `meeting-negotiation.view.ts:173,200,220,233,237`;
closure service `:70-88`, policy `:187-196`;
Portal `useDossierProgress.ts:54-58`, `usePhaseBundle.ts:19`;
`API/requests/requests-cockpit.db.test.ts`, `cockpit-next-action.test.ts`.
Slot versions use `IN(ownerIds)`, not a version query per document. No demonstrated
SQL per-document N+1 or measured latency problem warrants an optimization project.
Conditional version reads are skipped when slots/circuit are absent; unopened M4
returns after one service read (plus applicant-controller ownership if applicable).

The real concern is coherent semantics across independently fetched facts and
three next-action implementations. Build a compact snapshot for one workspace and
reuse pure mapping with existing bulk cockpit facts. Add a query budget for a
multi-dossier test if this changes list loading; no premature caching/materialized
stage table. Existing list tests are coverage evidence, not fresh benchmark results.

## 17. Automated coverage and verification

| Area | Existing coverage | Missing / priority |
|---|---|---|
| Letter/slot gate, duplicate and replay | `applicant-actions.guards.db.test.ts:156-190` | Actual returned evidence versus shortcut; P1 |
| Supporting corrected upload/review | M5 guards/evaluation, not M4 model | No M4 feature to claim; scope before adding tests |
| DG circuit | `courrier-tasks.db.test.ts`; file context/policy | M4 legacy-route bypass and close race; P1 |
| Negotiation/replanning/ownership | `meeting-negotiation.db.test.ts:130,207,312,471,625` | M4 duplicate active and obsolete same-dossier meeting; P1 |
| Failure outcomes | Generic confirmation/status/closure tests | Held versus absence M4 target; P2 |
| Reports/version freeze | `meeting-signed-report.db.test.ts:218,329` includes formal | Closed M4 with open dossier; P1 |
| Closure/rollback/concurrent start | `phase-closure.db.test.ts:387,428,467,519,604` | Readiness changes between deposit and return; P1 |
| Portal ownership/projection | Controller ownership, negotiation audience tests | Whole M4 external contract, internal fields exclusion; P2 |
| File roles/version resolution | `file-access.policy.test.ts`, `file-context.test.ts`, rewrite tests | Original/current M5 correction presentation; P2 |
| Closed dossier | `requests/dossier-open.db.test.ts` | Closed **M4 phase**, active dossier; P1 |
| Historical data/bootstrap | Existing closure history tests `:676` | Partial initialization/recovery/ambiguous letter owner; P2 |
| Admin/Portal progression | Formal helpers, phase closure UI, phase wording and dossier actions | Core work visible with missing checklist; P2 |
| Reset | Generic storage cleanup/rewrite | Demo linked-owner cleanup; P3 |

Fresh runs on 2026-11-11, without production-source changes:

```text
npm test --workspace @aidn/admin -- src/pages/phases/formal/helpers.test.ts src/pages/phases/phase-closure-ui.test.tsx
  2 files, 38 tests passed
npm test --workspace @aidn/portal -- src/pages/requests/components/phase-wording.test.ts src/components/meetings/dossier-actions.test.tsx
  2 files, 33 tests passed
```

API: Node24 `--import tsx --test --test-concurrency=1` from `apps/api`, with these
seven existing files:

```text
src/modules/phase-closure/phase-closure.db.test.ts
src/modules/applicant-actions/applicant-actions.guards.db.test.ts
src/modules/courrier-tasks/courrier-tasks.db.test.ts
src/modules/meetings/meeting-negotiation.db.test.ts
src/modules/meetings/meeting-signed-report.db.test.ts
src/modules/files/file-access.policy.test.ts
src/modules/files/file-context.test.ts
Result: 114 tests, 23 suites, 114 passed, 0 failed/cancelled/skipped.
```

Verification used a new loopback `aidn_formal_audit_<timestamp>` database, replayed
existing migrations, seeded system parameters and the system user ID1 required
by existing preliminary fixtures. The first run exposed that absent fixture FK;
the second passed with it present. Both disposable databases were dropped.
No new migration was created or deployed to the application database. No browser
E2E, full suites, builds, typechecks, production inventory or race probes were run
for this documentation task. React Router future warnings are non-failing existing
warnings. Earlier PRELIM-V2D totals are historical, not this audit's test results.

## 18. Concrete defects register

No P0 demonstrated. P1 means workflow integrity/authorization, P2 functional/UX,
P3 cleanup. Priority is not inferred from whether a field is persisted.

| ID | Severity | Defect and evidence type | Repair direction |
|---|---|---|---|
| F1 | P1 | Reachable status-only DG shortcuts bypass returned file | Retire/delegate to evidence-aware physical path |
| F2 | P1 | Closed-M4 meeting writes allowed with dossier open | Phase guard and shared lock order, all commands |
| F3 | P1 | Multiple active formal meetings; stale attempts actionable | Serialize phase, active-attempt invariant/recovery |
| F5 | P1 | Readiness invalidation between closure deposit/return | Freeze + transactional final revalidation |
| F4 | P2 | Absence satisfies current closure meeting rule | Deliberate held-versus-failed policy update |
| F6 | P2 | Internal circuit vocabulary in applicant projection | External whitelist contract |
| F7 | P2 | Portal closed-M4 panels ignore read-only context | Explicit read-only defense + server capabilities |
| F8 | P2 | Missing checklist shadows available core workflow | Server action authority; independent checklist |
| F9 | P2 | Scan-on-behalf API absent from Formal workspace | Authorized staff registration action |
| F11 | P2 | Original slot URL paired with corrected current version date | Explicit original/current semantics |
| F13 | P2 | Non-atomic M4 initialization; failure scenario inferred | One transaction + audited repair |
| F14 | P2 | Partial rows pass existing completion guard | Normalize/repair existing rows; target separates checklist |
| F15 | P2 | Numeric legacy fallback may select another dossier's slot versions | Validate ownership/provenance before projection |
| F10 | P3 | Client mirrors closure readiness | Consume authoritative projection |
| F12 | P3 | Demo reset can leave polymorphic evidence owners | Later focused tooling cleanup |

Additional baseline discrepancy: active closure demands all eleven supporting
pieces. This is an explicit old policy, not an accidental DG guard; reconcile it
under F8 and the brief's nonblocking target rather than misreporting existing code.

## 19. Technical debt that can remain

Keep fixed slots, version owner types, useful status caches, same-asset replay,
optional CR/signed CR, separate M5 evaluations and historical authorized file
access. Keep compatibility only where old letter-owner provenance can actually be
verified; the current numeric fallback needs F15 hardening.
Retain generic closure routes/cards and neutral applicant closure flag during
transition. Demo-reset cleanup is lower priority than integrity. Do not remove
legacy columns or batch-rewrite URLs merely to match M3 naming. These concessions
do not excuse writable closed phases or fictitious documentary progression.

## 20. Selected architecture

**Exactly Option C — bounded Formal backend orchestration refactor.**

Its boundary is a shared M4 artifact/authority policy, consistent phase-level
serialization and a compact derived read contract. Keep existing command URLs
where safe; harden their internals. Retire only incompatible status-only shortcuts.
No replacement generic closure, meeting, storage or document system; no new
persisted `formalRequestStatus`. The scope is materially smaller than PRELIM-V2A.

## 21. Exact justification

Option A fails: active commands can advance without returned evidence and mutate
closed-phase meetings; frontend progression is fragmented. Option B alone fails:
a coherent read model cannot prevent calling the existing shortcut routes, cannot
serialize two meeting schedules and cannot make signed closure revalidate changed
facts. The four P1 paths justify command-level orchestration changes under Option C.
This decision is based on reachable source paths, not a desire for M3 symmetry or
a claim that all M4 commands are unsafe. Transactional upload ownership, returned
closure evidence and report freeze are already valuable and must remain.

## 22. Proposed target workflow

```text
M3 closed → activate M4
formal courrier with provenance and linked file
→ physical DG print/circuit → linked returned scan
→ one authoritative formal appointment (failed attempts remain history)
→ formal meeting held
→ closure-ready (optional CR; no invented recevability document)
→ versioned closure draft → physical closure DG circuit
→ signed closure return + final fact validation → M4 closed → M5 available

Alongside throughout: supporting checklist → missing/submitted follow-up
Future reviewed/corrected checklist, if commissioned separately, remains parallel.
```

Missing supporting files must not become a core next-action blocker or prerequisite
for DG, meeting or M4 closure under the supplied baseline. This changes the old
closure policy explicitly. Before making that change, support a legitimate path
for still-missing files after M4 closes, under a later-phase authority, rather
than leaving applicants unable to supply them. M4 commands themselves stay frozen.
The exact M5 boundary is important: `openDeepEvaluationPhase` creates evaluations
for all eleven slots regardless of submission/file (`deep-evaluation.service.ts:
91-99`), and `setVerdict` does not verify submitted/current evidence (`:230-250`).
Thus ordinary newly allowed incomplete dossiers can have eleven fileless
evaluations, not only an anomalous empty evaluation array. Guard validation of
absent evidence and test continued submission/follow-up before removing the old
gate. Do not count a vacuous empty-evaluation check as approval either. This is
a bounded downstream safety dependency, not a generic M5 redesign.
Supporting uploads also need a shared phase lock: reading open phase then locking
only the slot currently permits a stale open-phase write at concurrent closure.
Absence is not held evidence; no second
recevability gate, mandatory report or new role is introduced on assumption.

Closed M4 is read/download only for M4 commands. M5 correction remains a distinct
later-phase command and may legitimately add a new formal-slot version; historical
M4 presentation must distinguish the original from later current evidence.

## 23. Proposed API/read model

Proposed, **not implemented**:
`GET /api/formal-workflow/requests/:requestId`, audience determined by authenticated
identity and ownership/role checks, not a client-supplied `audience=staff` switch.

Staff contract:

```text
phase {id,status,openedAt,closedAt}
workflowStage                    // derived; never persisted independently
nextAction {key,label,ownerRole}  // role ownership, not arbitrary internal user IDs
capabilities                    // actor-specific; backed by same command policy
readiness {ready,blockers}       // core gates only, plus evidence anomaly reasons
formalCourrier {evidence,provenance}
dgCircuit {state,printAction,returnedEvidence}
meeting {current,history,outcome,negotiation,reportEvidence}
closure {state,draftEvidence,signedEvidence}
supportingChecklist {items,counts,actions} // independent follow-up
compatibility {issues,recoveryCapabilities}
```

Do not expose a fake `recevability` artifact: omit or use an explicit unsupported
value until its business/document relationship is settled. Candidate stages:
not_open, awaiting_formal_courrier, awaiting_dg_print, awaiting_dg_return,
awaiting_formal_meeting, awaiting_meeting_confirmation, awaiting_meeting_outcome,
closure_ready, closure_in_progress, closed, recovery_required. Negotiation action
priority is contextual; it must not be hidden behind missing supporting documents.

Applicant contract is a separate server adapter: external submission/processing
status, own document items, safe appointment/confirmation actions, authorized report
links, neutral closure status and closed/read-only flag. Exclude internal circuit
IDs/states, staff nextAction/readiness, staff history/actors and internal recovery
metadata. Preserve protected-file grants and applicant-action deep links.

Use one snapshot builder/pure policy for endpoint, closure readiness and cockpit
mapping, with batched fact loading for lists. Compatibility adapters can keep old
bundle clients working during rollout. Never make capabilities a substitute for
write-time authorization/locks. Return stable business refusal codes for closed,
stale, duplicate and missing-evidence commands.

## 24. Proposed migration impact

This audit creates **no migration**. The first implementation slice can harden
transactions/guards without a new state column. Before any constraint or repair,
run a read-only inventory of actual M4 phases, slot completeness, active meetings,
letter evidence/version ownership and closure provenance. Produce an anomaly list;
do not mutate data just by opening a dossier.

Subsequent optional migration: single-active-formal-meeting constraint only after
explicit duplicate recovery; provenance fields only if upload/audit metadata cannot
express required business source. Fixed-slot completion/read model requires no
legacy Mongoose migration. Missing rows may be repaired idempotently with audit,
never with fabricated submission/review evidence. Closed legacy dossiers stay
read-only and visibly legacy. A returned status alone cannot be backfilled into a
verified signed-return version. Remove the old supporting closure gate through
policy/tests, not by deleting legitimate existing uploads/evaluations.

## 25. Proposed Admin changes

Consume server stage/nextAction/capabilities and generic closure readiness. Separate
main progression from the supporting checklist. Show actual failed/held/current
meeting outcomes and read-only history; identify explicit recovery instead of
choosing the newest duplicate invisibly. Add DN-authorized physical-scan registration
with source/audit. Keep reception/assistant DG work in the courrier workspace and
link to it where authorized; do not grant DN print/return authority. Show original
and current evidence meaning consistently. Replace local chains only after the
backend contract is proven; retain established layout and shared closure card.

## 26. Proposed Portal changes

Consume external server projection, keep existing dossier routes/hashes and query
invalidation. Render applicant actions independently of checklist completeness.
Show processing and appointment vocabulary, not DG implementation states. Propagate
read-only explicitly to confirmation/report panels, and obey server capabilities.
Keep safe own negotiation history/report access and current versus historical
meeting identity. Show neutral closure-in-progress/closed status; no closure file
download without a separate permission decision. Do not invent M4 correction UI
before an active reviewed-checklist contract exists.

## 27. Explicit exclusions

No FORMAL-V2B implementation, migration, production repair, new frontend, visual
redesign, push or deployment. No M3 changes, CI/team/legal duplication, legacy
Mongoose port, new mandatory recevability artifact, artificial signature or held
meeting, generic document-review rebuild, altered certificate number or automatic
M5 creation. No policy widening for closure downloads. No broad performance work
or claim of production/browser acceptance based on these targeted tests.

## 28. Risks and decisions to carry forward

| Risk | Impact | Control |
|---|---|---|
| Status-only historical returns become treated as verified | False progression | Evidence provenance and explicit recovery |
| Strict held gate strands absence/cancelled dossiers | Business compatibility | Preserve failed history; define replacement/cancellation policy |
| Removing checklist closure gate leaves missing files unuploadable or fileless M5 evaluations validatable | Downstream approval/evidence gap | Continued follow-up path, absent-file verdict guards and empty-evaluation tests |
| New active-meeting constraint fails on real duplicates | Deployment failure/data loss | Inventory, explicit reconciliation, then constraint |
| Lock-order changes introduce deadlocks | Unreliable writes | Shared lock order and focused concurrent tests |
| Closure freeze has no recovery | Drafts strand phases | Explicit audited recovery/cancel policy before rollout |
| External adapter accidentally returns staff fields | Information exposure | Whole-response allowlist tests and ownership HTTP cases |
| Original/current file ambiguity rewrites history | Misleading evidence | Separate provenance/versions; preserve original links |
| Legacy documentation mistaken for active capability | Wrong implementation scope | Keep repository boundary visible in cache |

Open policy decisions are limited: absence/cancellation replacement ownership,
recevability content versus a distinct future artifact, and future M4-versus-M5
review ownership. None authorizes fabricating evidence or blocks the immediate
P1 command safeguards. Supporting documents' nonblocking target comes from this
brief; implement its downstream consequences explicitly.

## 29. Ordered implementation slices

| Order / slice | Small concrete scope | Acceptance evidence |
|---|---|---|
| 1 — FORMAL-V2B1, evidence and immutability safeguards | Inventory/report script; retire DG status-only mutation; transactional open-phase/evidence guards on formal DG, supporting uploads and meeting writes; atomic M4 opening; validate legacy fallback ownership | Legacy route cannot advance without scan; closed M4/open dossier writes refused without side effects; failed initialization rolls back; unrelated slot versions never projected |
| 2 — FORMAL-V2B2, authoritative meeting and closure | Serialized active-attempt invariant; explicit duplicate recovery; freeze/revalidate final closure; document held/failure policy; decouple supporting closure gate only with continued-file follow-up and M5 absent-file validation guards | Concurrent schedules produce one authoritative attempt; stale ID refused; changed facts cannot close; missing checklist does not block core sequence; eleven fileless evaluations cannot be validated; legitimate later submission remains possible |
| 3 — FORMAL-V2B3, compact derived contract | Shared artifact policy/snapshot and bulk cockpit adapter; safe applicant projection; original/current evidence semantics; no stage column | Contract/role/ownership tests; closed capabilities false; bounded list queries; legacy anomalies explicit |
| 4 — FORMAL-V2C, Admin integration | Consume contract; remove duplicate predicates; separate checklist; authorized scan-on-behalf | Role/action tests; missing pieces do not mask DG/meeting work; shared closure still used |
| 5 — FORMAL-V2D, Portal integration | External contract, stable navigation, read-only panels, safe meeting actions | Own/other applicant HTTP; no staff fields; closed/historical panels inert |
| 6 — FORMAL-V2E, multi-role E2E | Real Admin/Portal/DG/closure flow, failures, historical anomalies, mobile | Physical-scan evidence chain; missing-checklist progression; held meeting; signed closure; later M5 availability; no cross-role/closed write |

These are bounded slices within selected Option C, not separate architecture
options. Do not start UI integration before the command guarantees and contract.
The generic closure/storage/negotiation rewrites are explicitly removed from the
roadmap. A generic reviewed supporting-document system remains separately scoped.

## 30. Recommended next task

**FORMAL-V2B1 — Formal evidence and closed-phase command safeguards.** Begin with
the four P1 counterexamples and a read-only anomaly inventory; implement only the
first slice above with focused regression tests. Preserve current roles, generic
closure and durable document ownership. Treat this report as the implementation
input; do not assume OMA-FORMAL-8 is already active. Stop the present task at this
audit and recommendation.

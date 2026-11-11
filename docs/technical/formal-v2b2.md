# FORMAL-V2B2 — authoritative Formal meeting and closure policy

Date: 2026-11-11. Accepted B1 baseline:
`1e0bf59a0da72f14058e6899262080fc1b0896fb`.
The user explicitly approved the limited closure-recovery migration after the
preflight stop below. This report describes the resulting B2 implementation;
the historical stop/proposal is retained in the appendix, not an outstanding gate.

## 1. Sources and cache inspected

Accepted Formal audit/B1 reports, current task/manifest/workflow cache, actual
meeting and negotiation commands, B1 phase guard and returned-file proof,
generic phase-closure service/policy/courrier adapter, SQL/schema/shared closure
contracts, M5 evaluations/uploads, applicant-action bulk loader and staff cockpit.
Plan: `docs/superpowers/plans/2026-11-11-formal-v2b2.md`. No legacy Mongoose port.

## 2. Active formal meeting definition

`scheduled` is active irrespective of `awaiting_applicant`, `awaiting_dn` or
confirmed negotiation state. `rescheduled`, `held`, `no_show` and `file_cancelled`
are terminal/historical, not active appointments. Authoritative means the attempt
whose outcome governs current M4 progression; a held/no-show attempt can remain
authoritative until an explicit new appointment supersedes it.

The pure kernel `formal-meeting-authority.ts` never uses scheduled date to select
authority. A sole non-rescheduled attempt is unambiguous. Several require a valid
explicit decision covering the exact complete phase meeting-ID set; another
scheduled competing row invalidates such a decision. The latest decision uses
audit ID, not potentially misleading event/appointment dates.

## 3. Scheduling serialization

Formal create/replan uses B1's request UPDATE → M4 phase UPDATE → meeting locks
before checking authority. A scheduled authority refuses another creation with
FORMAL_MEETING_ACTIVE_EXISTS. Concurrent distinct slots/agents produce one success
and one conflict. New explicit appointments after held/no-show are allowed while
M4 is open/unfrozen and receive their own authority decision; old outcomes remain.
Replan and accepted alternate also record the replacement authority atomically.
No formal-meeting uniqueness migration is introduced.

## 4. Historical duplicate recovery

No production inventory was run; disposable duplicates demonstrate the need for
explicit recovery rather than assuming a clean deployment. New staff command:

```text
POST /api/meetings/:id/recover-formal-authority
{ "reason": "..." }
```

Roles: existing `dn_agent`, `dn_supervisor`, SU. The selected existing attempt
must belong to an open/unfrozen M4. Competing scheduled rows become rescheduled;
their original dates/events/reports remain. Held/no-show/cancelled outcomes are
not rewritten: explicit authority audit supersedes them logically. The decision
covers all attempt IDs and records reason/actor/request. Same decision retries
write nothing. An already superseded attempt cannot use recovery to silently
replace a valid current authority. Nothing is repaired during reads.

## 5. Stale meeting refusal

The shared M4 meeting lock verifies authority for confirmation, counter-proposal,
accept/refuse, offline confirmation, replan, outcome, DN report and applicant
signed report. Superseded IDs refuse409; unresolved historical ambiguity requires
explicit recovery. The Formal bundle now resolves the same authority, omits an
ambiguous current meeting and exposes a small recovery flag rather than selecting
the newest appointment. Historical reads/downloads and failed outcomes remain.

## 6. Held, no-show and cancellation semantics

Only authoritative **held** satisfies the meeting part of core readiness.
Scheduled, no-show, rescheduled and file-cancelled cannot satisfy it. No-show
leaves M4 open and permits an explicit replacement, which must be confirmed and
held normally. Explicit M4 `file_cancelled` still rejects the dossier; there is
no replacement path for that rejected dossier. M3 cancellation behavior is unchanged.
Historically closed no-show dossiers are never reopened or rewritten.

## 7. Checklist decoupling

Supporting missing/submitted slots no longer participate in M4 core readiness,
deposit or final signed-return gates. All eleven rows/uploads are preserved.
DG and meeting progression remains documentary. The authoritative pure
`formalCoreReadiness` returns ready/blockerCode/blockerMessage from verified
return, authoritative meeting/outcome, compatibility ambiguity and active closure
context. Caller guards enforce dossier/phase eligibility; missing pieces are
parallel follow-up, not a core blocker.

## 8. M5 missing-evidence safeguard

All `validated`, `rejected` and `needs_correction` outcomes review real submitted
evidence; none is a missing-file bookkeeping status. Verdict commands now require
submitted slot state, exactly one current nontrashed matching version, one linked
nonorphaned asset and its physical file. Fileless evaluations remain pending and
refuse M5_SUPPORTING_EVIDENCE_REQUIRED. Verdict mutation and evidence replacement
serialize with request → closed M4 → open M5 → slot → evaluation → asset locks.
No broad M5 redesign, new review model or invented positive verdict.

## 9. Continued post-M4 submission

```text
POST /api/deep-evaluation/evaluations/:evaluationId/submit
{ "uploadAssetId": 123 }
```

Applicant-only, own dossier/evaluation, eligible dossier, M4 closed, M5 open, slot
still missing. Ownership is checked before preparing upload and inside mutation
locks; another applicant receives404. The command reuses the fixed slot and
`formal_request_document` version owner, records first submission and clears the
evaluation for normal DN review. No reopening M4 or duplicate store. Existing
`/resubmit` stays correction-only for submitted originals with a correction verdict;
it cannot serve as a backdoor first upload. M5 close versus upload is serialized.

## 10. Original and current evidence

Slot `fileUrl/submittedAt` retain the first actual submission, including a first
submission made later in M5. Corrections leave that original untouched while
changing current versions and evaluation correction references. Formal bundle
`fileUrl/currentVersionUploadedAt` now use the current nontrashed version together;
`originalFileUrl/originalSubmittedAt` explicitly identify first evidence. Existing
historical file access remains. This fixes F11's old-URL/new-date mismatch without
building a new UI or full B3 artifact contract.

## 11. Closure freeze

Once a submitted/in-signature closure exists, ordinary M4 phase guards refuse
FORMAL_WORKFLOW_FROZEN. New meetings, replan/outcome/negotiation, report mutations,
formal letter mutations and supporting uploads are blocked. Closure operations
explicitly opt into their own transitions under the same lock order. Proven
already-committed same-asset deposit replay remains non-mutating.
Reads/downloads remain available; cancelled attempts do not freeze the phase.

## 12. Final readiness revalidation

Before claiming the signed upload or writing closure completion, M4 return locks
request → phase → closure and revalidates documentary returned courrier and
authoritative held meeting. Dossier/phase and circuit states must remain eligible.
Missing supporting pieces are excluded. Controlled invalidation of meeting outcome
or loss of formal-return evidence refuses before new asset link/version, phase
close or success audit. The existing all-or-nothing signed closure transaction
and B1 proof guarantees are retained. No direct-close shortcut is restored.

## 13. Explicit closure recovery

```text
POST /api/phase-closures/:id/cancel
{ "reason": "..." }
```

DN supervisor/SU, M4-only, mandatory reason, before signed completion. The circuit
becomes cancelled; phase remains open. Original draft, version history and actual
signature-sent date are retained. Audit records actor/reason/previous state;
retries do not duplicate it. The active freeze releases, and a new closure uses a
new circuit ID. A late return targeting the cancelled attempt refuses completion.
Completed signed closure cannot be cancelled or reopen M4. Read state retains
cancelled history, while queues/current-circuit selectors exclude it. Historical
draft file authorization is preserved and tested.

## 14. Business error mappings

French409 conflicts: FORMAL_MEETING_ACTIVE_EXISTS,
FORMAL_MEETING_RECOVERY_REQUIRED, FORMAL_MEETING_NOT_AUTHORITATIVE,
FORMAL_MEETING_REQUIRED, FORMAL_MEETING_NOT_HELD,
FORMAL_CLOSURE_IN_PROGRESS, FORMAL_WORKFLOW_FROZEN,
PHASE_CLOSURE_CANCELLATION_NOT_ALLOWED, PHASE_CLOSURE_CANCELLED,
M5_SUPPORTING_EVIDENCE_REQUIRED, M5_NOT_OPEN,
SUPPORTING_DOCUMENT_ALREADY_SUBMITTED. Missing recovery/cancellation reason is400.
Ownership remains404/403 according to existing authentication conventions. B1's
retired shortcuts remain410; stale/frozen requests never emit success events.

## 15. Audit and backend action compatibility

New dedicated actions: FORMAL_MEETING_AUTHORITY_SELECTED (decision plus complete
attempt coverage, recovery flag/reason) and FORMAL_CLOSURE_CANCELLED. Existing
schedule/outcome/report/closure events remain. First M5 submission uses
FORMAL_DOCUMENT_SUBMITTED with **slot** entity ID; correction uses evaluation ID.
Both explicitly record request/applicant, verified with deliberately divergent
slot/evaluation IDs. New dossier activity labels use French business wording.

Applicant actions exclude frozen/closed M4 and stale/ambiguous meetings. Missing
files remain parallel actions; while M5 is open they advertise existing missing
slot follow-up with M5 context. Staff cockpit prioritizes real DG, negotiation and
closure work over checklist reminders and calls out unresolved authority.
Bulk applicant loading is10 SQL reads; populated staff cockpit31,32 with viewer,
measured constant across1vs4 dossiers. Documentary proof shares one four-read bulk
loader with commands, preserving B1 semantics; no per-dossier workflow queries.

## 16. Concurrency coverage

Tests run simultaneous schedules at different slots and verify one active attempt.
No-show→replacement preserves history and refuses old IDs. Replan/accepted alternate
preserve replacement authority. Closure cancellation versus signed return is run
in both launch orders: exactly one wins, with coherent phase/circuit/evidence/audit
and retained draft. Supporting/later-phase upload tests observe real PostgreSQL
blocking at close boundaries. Closed-dossier mutation matrix now covers65 commands,
including all three new routes.

## 17. Checklist and M5 tests

Supporting completeness does not enter core policy; valid returned
letter plus held authority permits closure. Real-file tests cover fileless M5
verdict refusal, first later submission, review/correction, preserved original
evidence, actor/ownership, missing file, and concurrent M5 close refusal. Test
fixtures create real linked/versioned files rather than faking submitted status.
No live data repair, fake returned scan or synthetic held outcome.

## 18. Freeze and revalidation tests

After a real closure deposit,12 substantive command paths refuse frozen state;
aggregate phase/meeting/slot/circuit/closure/version/asset/audit/event snapshots
remain unchanged. Final return rechecks each non-held outcome and missing formal
proof before attachment/completion, preserving retry/recovery. Same-draft start
replay, unrelated draft refusal, cancelled late return, completed-cancel refusal,
authorized historical access and cancellation races are covered.

## 19. Verification results

Final serial API run: **1067/1067 passed,221 suites,0 failures/cancelled/skipped**,
122.4s. Fresh frontend compatibility: Admin529/529, Portal201/201; both
typechecks/builds pass. Independent cross-module review found no material defect.
Targeted runs: meeting authority11 tests, backend actions/cockpit82 tests,
M5 real-file6 tests, inventory13 tests, closure DB26 tests. Final API typecheck,
build, touched-file ESLint and whitespace checks pass on the integrated tree.

Required API execution is Node24 `--import tsx --test --test-concurrency=1
"src/**/*.test.ts"` from `apps/api`, with a new migrated loopback disposable DB,
parameters/user1 fixture and guaranteed DROP in finally. Root npm commands:
`npm run typecheck --workspace=apps/api`, `npm run build --workspace=apps/api`.
Frontend suites use `--maxWorkers=2 --minWorkers=2`; their assertions/timeouts are
unchanged. Router future and Vite bundle-size notices are non-failing warnings.

No development/staging/production migrations, repair or inventory were performed.
No new browser replay claim. Initial regression failures established the prior
unsafe behaviors; the first full run passed1064 tests and failed only the static
new-route inventory, which was corrected together with actual closed-dossier
coverage. No assertions were removed to bypass the new rules.

## 20. Approved schema and migration impact

User-approved two-step extension only:
`0017_formal_v2b2_closure_cancelled_enum.sql` adds cancelled and commits;
`0018_formal_v2b2_closure_recovery.sql` changes closure phase uniqueness to exclude
cancelled attempts and adapts unsigned cancellation coherence while retaining
signature-sent history. Matching Drizzle snapshots/journal and shared enum are
included. No meeting constraint, new table, column or invented backfill.

Fresh replay succeeds on disposable PostgreSQL. Generator with a process-only
unconnectable dummy URL reports “No schema changes, nothing to migrate”, confirming
snapshot consistency without accessing an existing database. Existing rows need no
repair. Deployment requires coordinated API/shared-contract rollout; rollback
cannot blindly restore the old unique index after multiple retained cancellations.

## 21. Remaining Formal audit findings

F3/F4/F5 and F8's backend progression/checklist coupling are addressed. F11 original/
current evidence data mismatch is corrected. F6 full safe external vocabulary,
F7 comprehensive Portal read-only/capability integration, remaining F8 frontend
chains, F9 staff scan UI and F10 duplicated local readiness remain B3/Admin/Portal
work. F12 demo-reset cleanup remains deferred. Historical partial slots or unproven
legacy evidence are reported, not repaired or fabricated. No full Formal workflow
endpoint/stage projection or generic reviewed-checklist system was introduced.

## 22. Risks and follow-up

Explicit recovery is necessary for ambiguous existing histories; no production
prevalence is inferred from disposable fixtures. Authority decisions live in the
durable audit and exact row coverage fails closed if history changes outside valid
commands. Old closed no-show dossiers stay read-only. New current/closure selectors
must consistently exclude cancelled attempts; inventory recognizes legitimate
cancelled history and audited terminal meeting lineage without autorepair.

Frontend actions/forms still need B3 integration for the new first-submission and
recovery commands; existing UI is not claimed to expose these workflows. Backend
actions may offer M5 missing-file context, while the full Portal form integration
is deferred. External filesystem loss cannot be transactional with PostgreSQL;
required evidence is checked at relevant commands and final M4 return.

## 23. Recommended next slice

FORMAL-V2B3: compact server-owned Formal read model and safe applicant projection,
reusing the B2 core policy/authority/bulk evidence and recovery status. Then Admin/
Portal integrations and real multi-role browser validation. Do not implement B3
in this task. One dedicated local B2 commit only; no push/amend.

## Appendix — historical preflight stop, resolved by user authorization

The following analysis was delivered before the user approved the migration. Its
stop condition is resolved; it explains the approved schema boundary.

## Required stop condition

The B2 request explicitly requires stopping if safe closure recovery cannot be
represented without a schema change. Task14 requires cancellation of an unsigned
closure attempt while preserving its evidence/history, leaving M4 open and allowing
later work and a new closure attempt. The current schema cannot represent that
outcome. This is a source-level blocker, not a finding about production data.

## Exact current limitations

| Evidence | Constraint / behavior | Consequence |
|---|---|---|
| `apps/api/src/shared/db/schema.ts:83` and `packages/shared/src/phase-closure.ts:6` | Only `submitted`, `in_signature_circuit`, `signed_returned` | No cancelled/aborted attempt state |
| `schema.ts:549`; migration0011 line26 | Unique `phase_closure_circuits_phase_idx(phase_id)` | A retained old attempt prevents insertion of its replacement |
| `schema.ts:558`; migration0011 line17 | Signature/signed-file coherence check is defined for those three states | Cannot retain an interrupted signature circuit under a new state without adapting its checks |
| `modules/phase-closure/phase-closure.service.ts`, `startPhaseClosure` | Any existing phase closure rejects a different draft; same draft replays | No existing recovery command or active-versus-history selection |
| Same service, `getPhaseClosureState` / `closureInProgress` | Assumes one circuit per phase | Retained cancelled attempts need explicit read/command selection semantics |

Full paths for module references above start with `apps/api/src/`.
The original constraints are committed in
`apps/api/drizzle/0011_workflow_foundation_1a_phase_closure.sql`.

Deleting the closure would erase the attempt record. Reusing its row or resetting
`in_signature_circuit` to `submitted` would overwrite the identity/state of a real
attempt and would not represent cancellation. Encoding cancellation only in an
audit JSON field while leaving the circuit operational would create competing
sources of truth. None is an acceptable no-migration workaround.

## Smallest proposed migration — not created or executed

1. Add **`cancelled`** to `phase_closure_status`.
2. Replace the unconditional unique phase index with a partial unique index on
   `phase_id WHERE status <> 'cancelled'`. A phase may retain cancelled attempts,
   but has at most one non-cancelled attempt, including a completed signed one.
   This is a closure constraint, **not** a formal-meeting uniqueness constraint.
3. Adjust the closure consistency check: preserve current requirements for all
   existing states; cancelled rows must have no signed date/document and may
   retain their real `signature_sent_at` if already sent to signature.

No new table or mandatory column is required for this minimal proposal.
The existing audit can record cancellation actor, timestamp, reason, phase and
attempt ID; the retained circuit stores cancelled state, dates and draft address.
Existing version/asset ownership remains `phase_closure_document`, owner=phase ID.
The cancelled draft is retained; a new draft supersedes the current version using
the established version-history mechanism. No fake signed-return evidence.

The enum addition must commit before another migration uses its new value; the
existing per-migration transaction runner supports this as two ordered migration
steps. Existing rows need no backfill, repair, cancellation or reopening. All old
states continue satisfying the revised check, and the old unique index already
implies the proposed non-cancelled uniqueness for existing data.

## Required application changes with that migration

- Mirror the enum extension in the shared contract and Drizzle schema.
- Add explicit staff-only M4 cancellation, proposed for existing deposit authority
  `dn_supervisor` / `SU`; no new role. Require a reason and an unsigned attempt.
- Serialize request → M4 phase → closure. Cancel versus signed return must have
  one winner. A completed signed closure can never be cancelled or reopen M4.
- Preserve cancelled attempts, dates, negotiation/report evidence and versions;
  emit a dedicated cancellation audit exactly once. Same cancellation retries
  are idempotent. A late scan for a cancelled attempt must refuse completion.
- Select the non-cancelled attempt explicitly in existing closure reads, courrier
  queues and mutation guards. Keep historical file authorization and evidence
  access intact. No new full Formal read endpoint or UI redesign.
- Define freeze from the active unsigned closure only; after explicit cancellation
  it releases M4 workflow writes. New closure start creates a new attempt ID.
- Keep M3/M5 command semantics unchanged; cancellation authority is M4-only in
  this slice despite the shared enum/table. Run shared-consumer checks because
  the generic closure contract gains a value.

This requires coordinated API/contract rollout: the migration alone must not be
treated as a finished feature. Downgrade after real cancellations is not a blind
index rollback, because several preserved attempts could share a phase ID.

## Scope held pending authorization

No partial B2 business changes were implemented: active/stale meeting invariant,
explicit duplicate reconciliation, held-only readiness, nonblocking checklist,
M5 evidence validation/continued first submission, original/current evidence,
closure freeze/revalidation/recovery, action priorities, mappings and new audits
remain pending. They interact and must be delivered together, as requested.
B1 guards and the accepted existing behavior remain in place. B3 is not started.

No uniqueness constraint for formal meetings is proposed. Before constraints or
data reconciliation, use B1's read-only inventory on authorized target data; no
live inventory or production-prevalence inference was made during this preflight.

## Verification and next decision

Verified the actual enum, committed migration constraints, shared contract and
closure command/read implementation by source inspection. Documentation JSON and
diff checks are appropriate for this documentation-only stop. No new API tests,
builds or database operations were run; B1's1029 passing tests are historical,
not a fresh B2 verification result. No implementation commit is claimed.

Next decision: authorize the limited closure-cancellation schema extension above,
then implement and verify B2 including its30 requested tasks. Without that change,
the requested freeze/recovery lifecycle cannot be delivered safely under the
explicit constraints. Do not silently omit recovery or continue with a partial B2.

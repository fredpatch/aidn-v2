# FORMAL-V2B1 — Formal evidence and closed-phase command safeguards

2026-11-11. Baseline: documentation commit `b06fddc`, accepted
[FORMAL-V2A audit](formal-v2a-audit.md). Scope is the first bounded backend slice.
No frontend integration, new workflow endpoint, persisted stage or migration.

## 1. Inspected cache and source

Read the accepted thirty-point audit, current task/manifest, active M3/M4 workflow
notes and supplied B1 specification. Traced formal-request, courrier-tasks,
meeting-write/negotiation/signed reports, phase-closure, upload attachment/version
linking, file existence/relocation, schema/statuses, error mapping and audit events.
Legacy generic Mongoose requirements/submissions remain outside this application.
Implementation checklist: `docs/superpowers/plans/2026-11-11-formal-v2b1.md`.

## 2. Read-only anomaly inventory

`apps/api/src/modules/formal-request/formal-anomalies.ts` provides an inspection
service and pure classifier. `apps/api/src/scripts/inspect-formal-anomalies.ts`
requires an explicitly supplied `DATABASE_URL`; it deliberately does not load the
development `.env`. From `apps/api`, run:

```text
node --import tsx src/scripts/inspect-formal-anomalies.ts
node --import tsx src/scripts/inspect-formal-anomalies.ts --check
```

Use a dedicated idle connection. Inspection starts
`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` and always rolls back, including
on success. No repair, backfill, audit write, file creation or ownership mutation.
Default output is JSON; `--check` exits1 on findings,2 on inspection failure.
Connection/driver errors are replaced by a neutral message. No filesystem address
or credentials are printed. Filesystem presence is sampled outside DB isolation.

Each issue includes requestId, phaseId, issueCode, P1/P2 severity, artifactIds,
description and `recoverableAutomatically:false`. Codes:

- `MISSING_FIXED_SLOT_ROWS`
- `MULTIPLE_NON_RESCHEDULED_FORMAL_MEETINGS`
- `LETTER_RETURN_EVIDENCE_UNPROVEN`
- `LETTER_CURRENT_VERSION_OWNER_MISMATCH`
- `CLOSURE_EVIDENCE_INCONSISTENT`
- `CLOSED_M4_WRITABLE_LOOKING_ARTIFACTS`

“Writable-looking” means unfinished historical artifacts, not an authorization
grant or proof that post-B1 commands permit a write. Optional report history and
later M5 version changes can be legitimate. Duplicate meetings are reported,
never reconciled. A numeric slot/circuit coincidence is not itself an anomaly
when the letter already has valid circuit-owned evidence.

## 3. Inventory result on disposable data

The real PostgreSQL inventory test seeds a closed M4 with missing slots, duplicate
scheduled formal meetings, unproven signed letter, coincident legacy slot owner
and absent closure evidence. Inspection reports exactly the six codes above for
that dossier. Tests observe `transaction_read_only=on` and repeatable-read inside
the diagnostic, compare rows/counts before/after, and verify transaction exit.
No existing development/staging/production inventory was run. These are test
findings, not claims about actual live dossiers.

## 4. Files created

Under `apps/api/src/modules/formal-request/`: `formal-phase-guard.ts`,
`formal-letter-evidence.ts`, `formal-anomalies.ts`, and regression files
`formal-request.db.test.ts`, `formal-letter-evidence.db.test.ts`,
`formal-closed-meetings.db.test.ts`, `formal-anomalies.test.ts`,
`formal-anomalies.db.test.ts`. Also `scripts/inspect-formal-anomalies.ts` and
`shared/testing/formal-fixtures.ts`. Documentation: this report, implementation
plan and workflow/cache handoff.

## 5. Files modified

API formal-request service/types, courrier-tasks service, meeting-write and meeting
service, phase-closure service, shared schema tuple reference and error map,
analytics audit-event catalogue. Existing applicant guard, meeting negotiation,
phase closure and closed-dossier tests were updated for the intended contract.
No Admin/Portal source or packages/shared source changed. Cache updates identify
the delivered safeguards and retain the accepted audit as historical evidence.

## 6. Legacy DG shortcut disposition

Both existing POST URLs remain authenticated and role-gated:
`/api/formal-request/requests/:requestId/letter/mark-signed` and
`/letter/mark-pending-review`. Their service functions unconditionally refuse with
`FORMAL_LETTER_RETURN_WORKFLOW_REQUIRED`, HTTP410. No status update, new version,
synthetic scan or success audit occurs, even on an operational dossier.
Historical `FORMAL_LETTER_SIGNED` analytics remains counted as a **legacy** action;
it is no longer catalogued as emitted by current code. Historical activity labels
and audit associations remain intact.

## 7. Evidence-aware returned-letter policy

`hasVerifiedFormalReturn(executor,requestId)` and
`assertVerifiedFormalReturn(executor,requestId)` require the actual request's
`formal_request_letter` circuit, returned state and signature-circuit marker,
current nontrashed circuit-owned version, a different previous superseded original,
one nonorphan linked asset with matching address, distinct storage and physical
returned file. An original upload linked to the same circuit is not a return.

New physical returns write exact returned-version and asset IDs into the existing
`COURRIER_SIGNED_RETURNED` audit in the same transaction as evidence and state.
Provable old physical returns can use the existing audit with matching dossier,
entity type and exact SQL audit/version transaction timestamp, together with the
same owned/versioned/linked physical evidence. Missing/ambiguous provenance fails
closed; no guessed backfill. Timestamp ordering must not compare PostgreSQL
timestamps against the application clock: a millisecond clock skew is legitimate.

The policy guards formal meeting creation and closure deposit, where continuation
depends on returned evidence. This strengthens documentary validity, without
changing the old checklist/meeting-outcome readiness rules. It is not a B3 read
model and does not retrofit evidence into legacy status-only records.

## 8. Shared M4 phase-open guard

`lockFormalPhase(tx,requestId,requireOpen=true)` locks request and M4 phase, checks
the existing dossier-open convention and refuses a non-open phase. M4 is the
active phase code; no legacy `formal_request` phase enum is introduced.

Meeting negotiation, status, replan, DN report and applicant signed report pass
through the shared meeting lock; M4 now calls this guard. Schedule, supporting
uploads, letter registration and physical DG commands use it too. Closed M4
cannot mutate those artifacts while the dossier continues in M5 or later.
Other phases retain their established guards and role authority.

## 9. Lock order

M4 writes now take request UPDATE → M4 phase UPDATE → business artifact → upload
asset/version. Opening takes request, closed M3, then creates M4/slots/audit.
Meeting ownership is checked before entering mutation locks to preserve IDOR404.
DG print and return validate the locked circuit inside their transaction.

M4 closure deposit/print/return participates in the same order. In particular,
return resolves context without locking, then locks request/phase **before** its
closure row. Keeping the old closure-row-first order would invert the new upload
and meeting lock order. This is serialization, not B2 closure freeze or readiness
revalidation. M3/M5 closure locking behavior is preserved.

## 10. Atomic opening and canonical slots

`openFormalPhase` serializes on the dossier, validates closed M3 and absent M4,
creates phase + exactly eleven expected slots + existing PHASE_OPENED audit in
one transaction. Audit failure rolls everything back and retry succeeds without
manual cleanup. Concurrent openings produce one complete phase.

The existing `FORMAL_DOCUMENT_SLOTS` tuple is authoritative; the Drizzle enum and
service use it rather than three independently maintained arrays. The open command
checks count, uniqueness, labels and returned inserted slot set. The SQL enum,
its values/order and tables are unchanged. No conditional/repeatable requirement,
review state or auto-repair was added. Partial historical phases are inventory
findings, not repaired by bundle reads.

## 11. Supporting-upload versus closure protection

Supporting upload locks the M4 phase before the slot/asset and checks its locked
status before a new link, version, slot update or audit. Closure uses the same
request/phase boundary. A close-wins test holds a phase UPDATE lock, starts the
upload, observes PostgreSQL blocking, commits closed state, then verifies refusal
and unchanged slot/version/asset ownership. This exercises the phase-close lock
boundary without implementing B2 readiness redesign.

A same-asset retry succeeds only if the original slot/letter operation actually
committed: linked owner plus matching version and submitted slot evidence, not
the link alone. Such replay writes no new business evidence. New attachments on
closed M4 fail. Closure's already-recorded signed-return replay remains unchanged.

## 12. Legacy ownership fallback

The active schema has no proven relationship from a formal circuit to a legacy
supporting-slot owner. Therefore the numeric `formal_request_document` fallback
is removed rather than guessed. Modern `dg_circuit_document` versions remain
available. Where the circuit has no own version, the letter summary omits file
evidence and marks optional `compatibilityRecoveryRequired:true`. Historical rows
and files are retained, permissions unchanged. Explicit future recovery must use
real provenance; B1 does not create a recovery command.

## 13. Business refusal contract

Common French mappings across module controllers:

| Code | HTTP | Meaning |
|---|---|---|
| FORMAL_PHASE_NOT_OPEN |409| Formal phase closed; action unavailable |
| FORMAL_RETURN_EVIDENCE_REQUIRED |409| Register the signed returned document first |
| FORMAL_LETTER_RETURN_WORKFLOW_REQUIRED |410| Retired shortcut; use the physical courrier workflow |

Existing dossier-closed/ownership/slot/circuit errors remain in their own
conventions. Retired endpoints return410 irrespective of the dossier state; they
are inert. Real authenticated HTTP tests verify410 for both shortcuts and409 with
French wording for a closed-M4 applicant meeting command.

## 14. Regression coverage

Tests cover status-only bypass refusal without audit/version mutation; real
print/scan/current evidence and audit; original-asset reuse; missing physical file;
audit/version/asset tampering; provable versus ambiguous historical return;
closed-M4 confirm/counter-proposal/accept/refuse/offline confirmation/replan/status/
cancellation/DN report/signed report/new meeting while M5/dossier stays open;
closed supporting/letter uploads and committed replay; numeric cross-dossier owner
collision; valid modern evidence; and read-only inventory behavior.

Downstream negotiation/closure fixtures now seed complete documentary evidence
instead of status-only rows. This is test data, not an application backfill.
Closed-dossier tests still compare all mutation-sensitive tables and also recognize
the new unconditional retirement refusal for the two inert commands.

## 15. Fault injection and concurrency

Audit FK failure after slot insertion proves phase/slots/audit rollback; normal
retry creates one complete phase and one open audit. Concurrent opens serialize.
The upload/closure test observes a real `pg_blocking_pids` dependency while the
phase lock is held and verifies no new evidence when close wins. It uses a valid
phase-close boundary fixture; no new closure readiness rule is introduced.
Tests first exposed the old mutations, partial opening and ownership fallback
before their implementation changed. The evidence tests also caught application/
database clock comparison as an invalid provenance rule; proof retains database
version/history ordering and matching documentary audit instead.

## 16. Verification

Final fresh results on 2026-11-11, Node24:

| Verification | Result |
|---|---|
| Targeted opening/closed meetings/guard/inventory run |31 passed before final additions |
| Targeted DG/closure/negotiation integration run |62 passed before final clock regression |
| Final inventory focused suite |8 passed |
| Final physical DG focused suite |7 passed |
| Full serial API suite |**1029 passed, 218 suites, 0 failures/cancelled/skipped**, 102.4s |
| API typecheck |Pass |
| API build |Pass |
| ESLint on all new/modified API TypeScript files |Exit0, no lint errors/warnings |
| Requested diff whitespace check |Pass |
| Independent final implementation review |No remaining material issue found |

Exact required commands from root, except test from `apps/api`:

```text
npm run typecheck --workspace=apps/api
node --import tsx --test --test-concurrency=1 "src/**/*.test.ts"
npm run build --workspace=apps/api
```

Targeted ESLint used the union of changed and untracked/new `.ts` files under
`apps/api/src`, passed to the local eslint executable. Whitespace:
`git -c core.safecrlf=false diff --check --ignore-submodules=all`.
Git's LF→CRLF notices are line-ending normalization notices, not lint failures.

All API DB tests used new migrated loopback disposable PostgreSQL databases, with
system parameters and fixture user1; each database was dropped in finally. The
full-suite run includes the35 new regression tests. Earlier failures identified
expected retired-action catalogue/closed-dossier contract updates, incomplete
status-only test fixtures, UTC fixture configuration and the real clock-skew proof
bug; all were resolved before the final run. No existing development/staging DB
was migrated, reset or repaired. No frontend source changed, so no Admin/Portal
build/test claim is made; no browser replay was part of this backend slice.

## 17. Schema impact

No database schema change or migration. The TypeScript Drizzle enum references
the already existing identical canonical tuple; this does not change SQL values.
No new status, provenance column, meeting constraint or document model.

## 18. Remaining audit findings

F3 active-meeting reconciliation/invariant, F5 readiness change between closure
deposit/return, F4 held-only versus absence policy and nonblocking-checklist closure
remain B2. No auto-supersession, constraint, closure freeze or final revalidation.
F6 applicant circuit vocabulary, F7 Portal read-only panels/capabilities, F8 local
next-action/checklist presentation, F9 staff scan workspace and F10 duplicate UI
readiness await B3/Admin/Portal slices. F11 original/current M5 evidence semantics
and F12 demo-reset cleanup are unchanged. F14 historical partial rows remain
reported and retain old readiness policy pending B2; no automatic repair.

## 19. Risks and follow-up

Legacy signed/review states lacking documentary proof now cannot unlock a new
meeting or closure deposit; the inventory makes recovery needs visible. This is
intentional safety, and no B1 recovery endpoint silently manufactures evidence.
Filesystem mutation outside the application transaction remains external to SQL
locking. Whole-dossier UPDATE locks serialize M4 writes and may increase contention;
keep transactions brief. Read-side capabilities/UI can still look actionable on
closed M4 until B3/Portal integration; commands now refuse them safely.

Before B2 removes checklist closure blocking, define continued missing-file
submission after M4 closes and prevent M5 from validating fileless evaluations.
Do not merge that interacting policy change into B1.

## 20. Recommended next slice

FORMAL-V2B2: authoritative formal meeting reconciliation and closure policy, using
this guard/evidence policy and an explicit anomaly inventory. Preserve real failed
history, decide held/failure semantics and freeze/revalidate closure together.
Do not start B2/B3 as part of this delivery. One dedicated local commit, no push
and no amend of the accepted audit.

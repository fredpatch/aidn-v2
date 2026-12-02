Work in the existing repository.

Current baseline:
<commit 8fb00e790d90f5cf5cdacc057bfdd2e1b954ad2e>

Task specification:

# INSPECTION-V2E-E1 — PAC Foundation + Applicant Submission

## Task type

```text
IMPLEMENTATION
```

Implement only E1 from the approved V2E plan.

Do not implement E2 review behavior.
Do not implement E3 aggregate closure-readiness behavior beyond the minimum read model needed for E1.

Baseline:

```text
8fb00e790d90f5cf5cdacc057bfdd2e1b954ad2e
```

Current state:

```text
FB-16 GREEN
FB-17 GREEN
FB-18 GREEN
FB-19 GREEN
FB-20 GREEN
FB-21 GREEN

FB-22 target of E1
FB-23 not implemented yet
```

E1 goal:

```text
completed D3 result package
+ one or more FNCs
→ applicant can submit one PAC PDF per FNC
→ revision_requested FNC can receive a new PAC submission later
→ all PAC submission history is immutable
→ no team review command yet
→ no M6 closure
→ no M7 opening
```

---

# 1. Scope

Implement only:

```text
PAC submission schema
PAC document owner
PAC facts/read model
applicant initial PAC submission
applicant PAC resubmission after revision_requested state
submission history
submission idempotency
submission concurrency
file/grant access
Portal per-FNC PAC UI
Admin/internal read-only PAC visibility if needed
audit event for submission
```

Do not implement:

```text
PAC acceptance
revision-request command
team review command
review reason input
allPacsAccepted aggregate gate
M6 closure readiness enforcement
M6 closure
M7 opening
notifications
PAC correction after acceptance
PAC numbering system
```

---

# 2. Business invariant

Each FNC owns exactly one PAC chain.

```text
FNC 1
→ PAC submission v1
→ PAC submission v2
→ PAC submission v3

FNC 2
→ independent PAC chain
```

Do not implement one global PAC for the dossier.

---

# 3. PAC submission model

Use the approved one-table model:

```text
inspection_fnc_pac_submissions
```

Recommended fields:

```text
id
fnc_id
revision_number
client_submission_id
document_version_id
submitted_by_applicant_id
submitted_at

review_decision nullable
review_reason nullable
reviewed_by_user_id nullable
reviewed_at nullable
```

Even though review fields belong to E2 behavior, include them now if that keeps migration design stable.

Do not implement review mutations in E1.

---

# 4. Schema constraints

Required:

```text
FK fnc_id → inspection_fncs.id
ON DELETE RESTRICT

revision_number > 0

UNIQUE(fnc_id, revision_number)

UNIQUE(fnc_id, client_submission_id)

UNIQUE(document_version_id)
```

Review-shape constraints may be included now:

```text
unreviewed:
decision/reason/reviewer/time all null

accepted:
decision accepted
reason null
reviewer/time non-null

revision_requested:
decision revision_requested
reason trimmed non-empty <= 2000
reviewer/time non-null
```

No `rejected`.

---

# 5. PAC document owner

Add:

```text
inspection_fnc_pac
```

Use:

```text
ownerId = pacSubmission.id
```

Each submission owns one immutable PAC PDF.

Do not use:

```text
inspection_fnc
```

for PAC files.

Do not overwrite historical PAC PDFs.

---

# 6. Immutable submission evidence

Every PAC submission is immutable after creation.

Do not support:

```text
replace PAC PDF
edit PAC submission
trash PAC submission
relink PAC submission
restore PAC submission
```

A revised PAC must be:

```text
new submission row
new revision number
new ownerId
new PDF
```

---

# 7. Applicant eligibility

Applicant may submit only if all are true:

```text
authenticated applicant owns request
applicant account active
M6 open
no M7
result package completed_at != null
completed result still passes live integrity
FNC belongs to this result package
FNC still exists in frozen result
```

Current PAC chain must allow submission.

For E1:

```text
no current submission
→ allowed initial submission
```

and future-compatible:

```text
latest submission review_decision = revision_requested
→ allowed resubmission
```

If latest state is:

```text
submitted / review null
```

deny new submission.

If latest state is:

```text
accepted
```

deny new submission.

---

# 8. Current-state derivation

Implement shared derived PAC state:

```text
no submission
→ awaiting_submission

latest review_decision null
→ submitted

latest review_decision revision_requested
→ revision_requested

latest review_decision accepted
→ accepted
```

E1 itself will naturally create only:

```text
awaiting_submission
submitted
```

unless fixtures/test setup seed reviewed states.

Do not fake E2 transitions.

---

# 9. Applicant submission endpoint

Implement:

```http
POST /api/site-inspection/fncs/:fncId/pac-submissions
```

Strict body:

```json
{
  "uploadAssetId": 123,
  "clientSubmissionId": "uuid",
  "expectedCurrentSubmissionId": null
}
```

For resubmission:

```json
{
  "uploadAssetId": 456,
  "clientSubmissionId": "uuid",
  "expectedCurrentSubmissionId": 10
}
```

Do not accept:

```text
revisionNumber
reviewDecision
reviewReason
reviewedBy
submittedBy
submittedAt
fncId in body
packageId
```

Server derives all authoritative identities.

---

# 10. expectedCurrentSubmissionId semantics

Initial submission:

```text
expectedCurrentSubmissionId = null
```

means:

```text
there must be no current PAC submission
```

Resubmission:

```text
expectedCurrentSubmissionId = exact latest submission ID
```

and that current submission must be:

```text
revision_requested
```

This prevents stale dialogs from submitting against a newer revision.

---

# 11. Revision numbering

Server assigns:

```text
revision 1
revision 2
revision 3
...
```

under lock.

Do not accept revision number from client.

Do not calculate only in client.

Use FNC lock + latest submission lookup + unique constraint.

---

# 12. Idempotency

Use:

```text
clientSubmissionId
```

Same:

```text
FNC
clientSubmissionId
uploadAsset
```

→ exact replay returns existing submission.

No new:

```text
row
document version
revision number
audit event
```

Different asset with same key:

```text
409
```

Same asset under another key after already claimed:

```text
409
```

---

# 13. Replay before stale-current rejection

Critical.

If an exact retry arrives after:

```text
current submission now exists
revision advanced
```

resolve exact idempotency first.

Do not reject a legitimate network retry only because:

```text
expectedCurrentSubmissionId
```

is now stale relative to the already-created submission.

---

# 14. Concurrency

Test:

```text
two initial submissions
```

Expected:

```text
one creates revision 1
other conflicts
```

Same-key concurrent retry:

```text
one authoritative revision 1
other returns same result
```

Future resubmission concurrency:

```text
two revision-2 submissions
→ only one revision 2
```

No duplicate revision numbers.

No silent retargeting.

---

# 15. Stable lock order

Reuse existing request/package/FNC conventions.

Recommended:

```text
request share lock
→ M6 update lock
→ result package lock
→ FNC update lock
→ PAC submissions ordered by revision/id
→ upload asset/document locks
```

Applicant ownership/account checks must be revalidated under transaction context where needed.

---

# 16. PDF-only evidence

PAC submission requires one real PDF.

Validate:

```text
upload asset belongs to authenticated applicant
PDF MIME / extension according to existing upload rules
physical file present
non-empty
valid canonical storage move
```

Do not support incomplete PAC submission without PDF.

PAC is the uploaded file.

---

# 17. Storage context

Use canonical M6 storage, e.g.:

```text
dossiers/<request>/M6-demonstration-inspection/fncs/<fncId>/pac/<submissionId>/...
```

Exact path should follow existing storage-context conventions.

Important:

```text
submission ID must make each PAC revision physically independent
```

Do not place all PAC revisions under one replaceable current owner path.

---

# 18. File access

Owning applicant:

```text
can read all own PAC submissions for own FNCs
```

This includes historical revisions.

Active final-team member:

```text
can read all PAC submissions for assigned dossier
```

Existing DN/SU read-only support may remain only if consistent with current internal audience rules.

Foreign applicant:

```text
denied
```

Finance:

```text
no new access
```

CI/R3:

```text
no new access
```

---

# 19. Generic file mutation protection

`inspection_fnc_pac` must be business-service-only.

Generic:

```text
link
relink
replace version
trash
restore
```

must reject this owner, including SU.

Historical PAC evidence must not be editable through native generic file APIs.

---

# 20. Native grants

File grants must revalidate live:

```text
submission still exists
submission document pointer matches
owner/type match
physical PDF valid
applicant still owns dossier
team member still active where internal
```

Old PAC revisions remain readable to authorized users.

Unlike audit-plan supersession:

```text
do NOT revoke historical PAC revision access
```

---

# 21. Shared PAC facts

Create focused PAC facts/projection helpers.

Per FNC expose safely:

```text
fncId
pacState
currentSubmission
submissionHistory
submissionCount
canApplicantSubmitPac
integrityBlocker
```

Current submission should be highest `revision_number`.

Never silently fall back to older revision if latest submission evidence is invalid.

---

# 22. Submission history

Applicant and authorized internal readers should see:

```text
revisionNumber
submittedAt
PDF
reviewDecision
reviewReason where applicable
reviewedAt
```

E1 will normally show:

```text
submitted / en attente d’examen
```

for new submissions.

Keep the projection ready for E2 without implementing review commands.

---

# 23. Applicant projection

Extend the completed result FNC projection.

For each FNC:

```text
PAC state
current PAC
PAC history
canSubmitPac
```

Do not expose:

```text
reviewer user ID
submission owner IDs
documentVersion IDs
asset IDs
storage keys
package IDs
team membership internals
```

---

# 24. Portal UI

Inside each FNC card:

If:

```text
awaiting_submission
```

show:

```text
PAC requis
Soumettre un PAC
```

Upload:

```text
PDF only
```

If:

```text
submitted
```

show:

```text
PAC soumis — en attente d’examen
```

Show:

```text
revision
submission date
download link
```

No second upload action.

---

# 25. Future revision_requested compatibility

Even though E2 creates revision requests later, Portal E1 implementation should support rendering:

```text
Révision demandée
Motif: <reason>
Soumettre une nouvelle version
```

if API data contains such a reviewed submission.

This is read/UI compatibility, not review behavior.

---

# 26. Accepted compatibility

Portal should also render:

```text
PAC accepté
```

if seeded/API data contains accepted state.

No new submission action.

Do not implement acceptance command.

---

# 27. No dossier-wide PAC upload

Do not add:

```text
Soumettre un PAC global
```

Upload action belongs only inside each FNC.

Optional summary may show:

```text
PAC: 0/2 soumis
```

but avoid implementing aggregate accepted readiness in E1.

---

# 28. Internal/Admin read model

Internal result view may include per-FNC PAC state and history.

No review controls yet.

Admin can see:

```text
PAC requis
PAC soumis
revision history
PDFs
```

But not:

```text
Accepter
Demander une révision
```

until E2.

---

# 29. Audit event

On successful new submission:

```text
INSPECTION_FNC_PAC_SUBMITTED
```

Include:

```text
fncId
submissionId
revisionNumber
applicant actor
server timestamp
```

Do not store full PDF contents.

No duplicate audit on exact replay.

---

# 30. Result-package invariants

PAC submission must NOT mutate:

```text
inspection_result_packages.revision
completed_at
supervision
FNC finding
closure CR
```

D3 package remains frozen.

Test explicitly:

```text
package revision unchanged
completed_at unchanged
```

after PAC submissions.

---

# 31. M6/M7 invariants

After PAC submission:

```text
M6 remains open
closed_at remains null
M7 absent
```

No closure.

No phase transition.

No certificate/delivery opening.

---

# 32. Legacy verdict invariant

Managed legacy verdict remains:

```text
409 INSPECTION_LEGACY_VERDICT_NOT_ALLOWED
```

PAC submission must not alter that.

---

# 33. Historical compatibility

Completed D3 package + FNCs + no PAC data:

```text
PAC state = awaiting_submission
```

Completed zero-FNC package:

```text
no PAC UI
```

Closed legacy M6:

```text
no PAC mutation
```

Existing M7:

```text
no PAC mutation
```

Broken completed result evidence:

```text
block PAC submission
```

Do not allow PAC workflow on an integrity-broken published result.

---

# 34. Zero-FNC behavior

If:

```text
fncCount = 0
```

Portal shows existing result:

```text
Aucune non-conformité relevée
```

No:

```text
PAC requis
PAC submission action
```

No synthetic PAC row.

---

# 35. One-FNC scenario

Completed D3 result with:

```text
FNC A
```

Applicant:

```text
opens FNC A
uploads PAC v1 PDF
```

Expected:

```text
one PAC submission
revision 1
state submitted
history contains v1
applicant can download v1
team can read v1
```

---

# 36. Multi-FNC independence

Completed result:

```text
FNC A
FNC B
```

Applicant submits only PAC A.

Expected:

```text
FNC A → submitted
FNC B → awaiting_submission
```

No coupling.

No automatic PAC creation for B.

---

# 37. Resubmission fixture compatibility

Tests should seed:

```text
FNC A PAC v1 = revision_requested
```

Then applicant submits:

```text
PAC v2
expectedCurrentSubmissionId = v1.id
```

Expected:

```text
v1 immutable
v2 revision_number = 2
state submitted
both PDFs readable
```

This validates E1 resubmission before E2 exists.

---

# 38. Stale resubmission

If applicant opens revision-requested v1, then authoritative v2 appears elsewhere before submit:

stale request with:

```text
expectedCurrentSubmissionId = v1
```

must:

```text
409
```

Do not create v3.

Do not retarget automatically.

---

# 39. Automated schema tests

Cover:

```text
owner enum
table columns
revision > 0
unique fnc/revision
unique fnc/clientSubmissionId
unique documentVersionId
review-shape constraints
no rejected enum
restrict FK
```

---

# 40. Submission policy tests

Cover:

```text
owning active applicant allowed
foreign applicant denied
inactive applicant denied
M6 closed denied
M7 exists denied
package incomplete denied
package integrity broken denied
foreign FNC denied
initial awaiting allowed
submitted denied
accepted denied
revision_requested allowed
```

---

# 41. Idempotency tests

Cover:

```text
same key/same asset → same row

same key/different asset → 409

different key/same claimed asset → 409

exact retry after state advanced → same row

no duplicate audit
no duplicate document
no duplicate revision
```

---

# 42. Concurrency tests

Use deterministic DB barriers.

Cover:

```text
double initial submission
same-key concurrent retry
different-key concurrent race
double resubmission
```

No sleeps as concurrency proof.

---

# 43. File security tests

Cover:

```text
owning applicant current revision read
owning applicant old revision read
team member current/old read
foreign applicant denied
Finance denied
CI denied
generic SU mutation denied
grant subject revalidation
broken latest evidence fails closed
```

---

# 44. Applicant projection tests

Inject multiple PAC revisions.

Ensure applicant gets only:

```text
safe PAC state/history/file link
review reason
review date
```

Never:

```text
reviewer ID
storage key
asset ID
documentVersion ID
internal package/team IDs
```

---

# 45. Portal tests

Cover:

```text
PAC requis
submit v1
submitted state
history
no second submit while pending
revision_requested rendering
resubmit v2
accepted rendering
zero-FNC no PAC UI
multiple FNC independent states
```

---

# 46. Admin tests

Read-only E1 PAC rendering:

```text
no PAC
submitted PAC
revision history
revision_requested read state
accepted read state
```

Assert absence of:

```text
Accepter le PAC
Demander une révision
```

---

# 47. Full regression

Run targeted:

```text
D1 execution
D2 result evidence
D3 completion/publication
PAC foundation
files/grants
applicant projection
Portal inspection
Admin inspection
legacy verdict
M7 opening
```

Then full:

```text
API
Admin
Portal
```

FB-16 through FB-21 must remain GREEN.

---

# 48. Migration verification

Likely migration:

```text
0026_inspection_v2e_e1_pac_submissions.sql
```

Use fresh disposable PostgreSQL.

Verify:

```text
replay through 0026
Drizzle no drift
```

Do not migrate demonstration database.

No business backfill.

---

# 49. Build/tooling

Run:

```text
workspace typecheck
workspace build
affected-source ESLint
git diff --check
```

Record pre-existing warnings separately.

---

# 50. Browser acceptance — E1

Use real authenticated applicant/team/nonmember users, real uploads and disposable PostgreSQL.

## Scenario A — one FNC submission

```text
completed result
1 FNC
applicant uploads PAC v1
```

Verify:

```text
revision 1
submitted
one immutable PDF
Portal history
team read access
M6 open
```

## Scenario B — multiple FNC

```text
FNC A PAC submitted
FNC B no PAC
```

Verify independent states.

## Scenario C — revision resubmission

Seed/reach:

```text
PAC v1 revision_requested
```

Applicant sees exact reason and submits v2.

Verify:

```text
v1 preserved
v2 revision 2
both PDFs downloadable
current state submitted
```

No review command is exercised.

## Scenario D — replay/concurrency

```text
duplicate same-key submission
stale expectedCurrentSubmissionId
different-key same asset
```

Verify no duplicate revision.

## Scenario E — security

```text
foreign applicant
Finance
CI
SU generic mutation
```

denied.

---

# 51. Cleanup

Verify:

```text
disposable DB dropped
owned ports stopped
private config removed
PAC test PDFs removed
owned upload assets removed
```

Do not recursively delete shared directories.

---

# 52. Commit boundary

Create exactly one local commit:

```text
feat(inspection): add applicant PAC submissions
```

Do not push.
Do not merge.
Do not amend D3.

Preserve unrelated dirty/untracked files.

---

# 53. Expected report

Return:

1. baseline SHA;
2. branch;
3. migration/schema;
4. PAC owner;
5. PAC submission model;
6. current-state derivation;
7. applicant authorization;
8. initial submission;
9. resubmission;
10. revision numbering;
11. expectedCurrentSubmissionId semantics;
12. idempotency;
13. concurrency;
14. file/grant security;
15. applicant PAC projection;
16. Portal changes;
17. Admin read-only changes;
18. zero-FNC behavior;
19. multiple-FNC independence;
20. result-package invariant;
21. M6/M7 invariant;
22. legacy-verdict regression;
23. automated test totals;
24. browser acceptance;
25. replay/drift/build/lint;
26. known limitations;
27. local commit SHA.

Stop after E1.

---

# E1 acceptance criteria

```text
✅ One PAC chain exists independently for each FNC

✅ Applicant uploads PAC PDF inside the corresponding FNC

✅ One submission = one immutable PAC PDF

✅ New PAC revision creates a new submission row and PDF

✅ Old PAC revisions remain readable

✅ Applicant cannot submit while current PAC awaits review

✅ revision_requested permits a new submission

✅ accepted PAC blocks further submission

✅ Exact network retry does not create a duplicate revision

✅ Stale resubmission does not silently retarget

✅ Foreign applicant cannot submit/read

✅ PAC submission does not mutate the frozen D3 result package

✅ M6 remains OPEN

✅ M7 remains unavailable

✅ Legacy verdict remains forbidden

✅ No PAC review action is implemented

✅ FB-22 submission foundation is complete
```

Stop after E1.

Execution mode:

- Follow the repository AGENTS.md.
- Work only within this task’s scope.
- Use the current checkout unless isolation is genuinely necessary.
- Preserve unrelated dirty/untracked files.
- Use targeted tests during implementation.
- Run expensive full suites once the implementation is stable.
- Do not spawn subagents unless the specification explicitly requires review.
- Avoid repeated reads, retries and browser setup cycles.
- Report verification truthfully, distinguishing pre-fix and post-fix results.

Current known state:

- Branch: <main>
- Previous phase commit: 8fb00e790d90f5cf5cdacc057bfdd2e1b954ad2e
- Dirty files intentionally preserved: <list or none>
- Known infrastructure limitations: <list>
- Demonstration database must not be modified: yes/no

Implement the task completely, verify it, and stop at the requested boundary.

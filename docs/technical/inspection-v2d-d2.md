# INSPECTION-V2D-D2 — Result evidence and individual FNCs

30 November 2026. D2 only. This report deliberately stops before D3.

## 1. Baseline and branch

Baseline `5a4dbbe285e2a7cff609639d50d1e64fe958b725`; branch `codex/inspection-v2d-d2`. Existing dirty/untracked material was preserved and excluded unless listed as a D2 deliverable.

## 2. Delivered boundary

Delivered: supervision report, individual FNC identity, independent FNC PDF, metadata correction, package revision, derived evidence facts, internal read model, protected files/grants and Admin evidence UI.

Not delivered: closure CR, completion, freeze, validation/publication, applicant results, PAC, FNC decision/closure, M6 closure, M7 opening or CI pilotage redesign.

## 3. Migration 0024

`0024_inspection_v2d_d2_result_evidence.sql` adds only the two document-owner enum values and `inspection_fncs`. It adds no completion/publication column, synthetic row or backfill. FKs are restrictive; `(result_package_id, client_creation_id)` and nullable `document_version_id` are unique; metadata has trim/length checks.

## 4. Mutation authority

Every production D2 command rechecks active membership in the persisted final dossier team under transaction locks. DN, R3/CI, SU and primary-inspector labels do not independently authorize mutation. A non-primary final member succeeds.

## 5. Shared facts and policy

One batched facts loader supplies policy, commands, bundle, queue and capabilities. It verifies open M6/no M7, coherent current managed plan and exact held visit, package state, active membership and evidence integrity. Queue query count is fixed as mission/FNC volume grows.

## 6. Supervision report

The first upload and replacement are PDF-only, package-owned, pinned to expected package revision and expected current document version. The service derives actor, package, owner and state. Exact retry returns the authoritative view without a revision increment.

## 7. Individual FNC identity

Each FNC is a stable row with a UUID client creation key, optional business reference, required description and creator. Metadata correction preserves its identity. There is no deletion or decision lifecycle in D2.

## 8. Independent FNC PDFs

Each FNC owns at most one current independent document version and authoritative asset. Two FNCs cannot share a document version or claimed asset. An FNC may temporarily lack a PDF but then remains incomplete. Zero FNC creates no dummy or “néant” record.

## 9. Evidence validity

Validity requires the exact current untrashed document, exact owner/id, matching non-orphan asset, stable file address, PDF MIME on both records and a present non-empty physically valid PDF of the recorded size. Broken evidence is incomplete and unreadable.

## 10. Derived evidence states

The only states are `awaiting_result_evidence`, `result_evidence_in_progress` and `result_evidence_ready_for_closure_cr`. Ready means valid supervision plus every existing FNC fully documented; the empty FNC set satisfies the second predicate. It does not mean complete, validated, published or frozen.

## 11. Package revision

One successful business mutation increments `inspection_result_packages.revision` exactly once. Reads, validation failures, stale commands and exact replay increment zero. Tests exercise a sequence from revision 0 through 8 and query the final row directly.

## 12. Replay semantics

FNC creation resolves `(package, clientCreationId)` before comparing an advanced revision. Exact original normalized metadata and original optional upload asset replay without mutation; divergent reuse conflicts. Document and metadata retries use their original audit identity and never retarget a stale command.

## 13. Concurrency and atomicity

Stable request/phase/package/team/plan/visit/evidence locks serialize mutation. Claiming, versioning, FNC linkage, revision and audit commit in one transaction. A consumed asset, stale revision/version, inactive membership or audit failure leaves revision and evidence unchanged.

## 14. Generic file mutation protection

`inspection_supervision_report` and `inspection_fnc` are business-service-owned. Generic link, relink, trash, restore and version replacement reject them as source or target, including for SU. Only the result-evidence service can use the protected primitive after policy and locks.

## 15. Protected file and grant audience

Current final-team members and existing internal DN/SU read audiences may obtain current evidence grants. CI, Finance, applicants and foreign applicants cannot. Native grants revalidate the signed subject, live audience and exact current evidence, so an earlier grant cannot revive a superseded version.

## 16. Internal bundle and queue

The staff bundle and managed queue item share one `resultEvidence` shape with counts, exact incomplete FNC IDs, revision, documents, stage and server-derived capabilities. Reads are batched without per-FNC queries. Finance/CI audiences do not receive it.

## 17. Applicant projection

The applicant projection remains an explicit whitelist and now omits `resultEvidence` at the type boundary. Regression tests inject a fully populated internal result and prove no package ID, FNC metadata, description, actor or file address survives JSON projection.

## 18. HTTP contract

Four authenticated routes expose supervision record/replace, FNC create, FNC metadata correction and FNC document record/replace. Zod inputs are strict; positive route IDs are checked before lookup. Client package, actor, state, status and completion fields are rejected with mapped 400/403/404/409 responses.

## 19. Admin evidence UI

One reusable compact card appears on the M6 dossier page and managed queue pane. It offers capability-controlled supervision upload/replace, FNC create with optional initial PDF, metadata correction and per-FNC PDF attach/replace. Protected downloads use `FileLink`. There are no validate, publish, accept/reject, PAC or closure controls.

Successful command responses update both authoritative caches before refetch. A later refetch failure cannot discard success; conflicts show the server message, refresh and never auto-replay on a new revision. Package/request keys prevent form leakage between dossiers.

## 20. Required 0/1/2-FNC proof

Automated PostgreSQL tests prove valid zero-FNC readiness without a row; one incomplete FNC reports its exact ID; attaching its own PDF removes the blocker. Two FNCs have two IDs, owner contexts, document versions, assets and PDFs. Browser scenarios reproduce zero, two, and incomplete-then-documented states through real UI/HTTP.

## 21. M6, M7 and legacy invariants

After all D2 evidence, `completed_at=NULL`, M6 remains `open`, `closed_at=NULL`, M7 count is zero and direct managed legacy verdict remains `409 INSPECTION_LEGACY_VERDICT_NOT_ALLOWED`. D2 writes no `site_inspections` row and does not expose results to the applicant.

## 22. Real-browser acceptance

[QA evidence](../qa/inspection-v2d-d2/README.md): five checks pass in real Chrome with separate authenticated member, DN, CI, SU, Finance and applicant sessions. The fixture database, all owned upload keys, private configuration and ports were cleaned; `cleanup.json` independently verifies database absence.

## 23. Migration, drift and tooling

Fresh disposable PostgreSQL replay applied all 25 migrations through 0024 and found the FNC table plus both owner values. Drizzle generation reported “No schema changes”. Workspace typecheck and affected-source ESLint pass. No demonstration database was migrated or modified.

## 24. Automated verification and limitations

Final suites: API **1244/1244** across 245 suites; Admin **616/616** across 64 files; Portal **227/227** across 23 files; total **2087 passing tests**, with no failure, cancellation, skip or todo. Workspace typecheck/build, affected-source ESLint and browser acceptance pass. Final diff/staged checks are recorded in the delivery response.

Limitations are intentional D2 boundaries: there is no closure CR, completed transition, package freeze, result validation/publication, applicant result view, PAC/FNC decisions, M6 closure, M7 opening or CI redesign. Physical evidence can still be removed out of band; subsequent facts/access checks fail closed.

## 25. Local commit and stop point

Exactly one local commit `feat(inspection): add result evidence and individual fncs`; its exact SHA is reported in the delivery response. No push, merge or amend. Stop after D2.

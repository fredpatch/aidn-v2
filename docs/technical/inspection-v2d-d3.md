# INSPECTION-V2D-D3 implementation report

## 1. Baseline SHA

Implemented from `76b9f91f5ca92bafb63068a8a88683618227b291`.

## 2. Branch

Work is isolated on `codex/inspection-v2d-d3`; nothing was pushed, merged or amended.

## 3. Sources and cache inspected

The approved D3 brief, D1/D2 package code, file/grant policies, M6 UI, QA recipes, schema journal and workflow cache were reconciled.

## 4. Migration and schema

Migration `0025_inspection_v2d_d3_closure_completion.sql` adds only two owner enum values and the prepared/signed version pointers, unique indexes and coherence checks. It adds no backfill, status, validation or publication column.

## 5. Closure document owners

`inspection_closure_meeting_cr` owns the prepared CR and `inspection_closure_meeting_cr_signed` owns its distinct signed return. Both are business-service-owned.

## 6. Prepared lifecycle

An active final-team member uploads or replaces the CR with pinned package revision and current-version identity. Upload means transmission. Replay is neutral, stale replacement conflicts, and a signed return freezes it.

## 7. Signed lifecycle

The signed-return command pins the current prepared version, requires a separate PDF asset/version, derives the authenticated team actor, and records return plus finalization in one transaction. The applicant never uploads it.

## 8. Final CR semantics

The returned signed PDF is the final authoritative CR. No fake meeting, third final document or in-product approval exists.

## 9. Completeness predicate

One server predicate requires performed inspection, coherent package, valid supervision, valid prepared and signed CRs, and full documentation of every FNC. An incomplete FNC yields `fnc_document_missing:<id>`.

## 10. Zero FNC

Zero FNC satisfies the universal FNC condition. Automated and browser Scenario A prove completion, freeze and publication without a dummy record.

## 11. Multiple FNCs

Two FNCs remain two identities, owner contexts, versions, assets and PDFs. Browser Scenario B proves independent publication.

## 12. completed_at

The transaction providing the last evidence writes `completed_at` once and emits one audit without sensitive descriptions. Completion adds no second revision.

## 13. Freeze

After completion, supervision, FNC identity/metadata/PDF, prepared CR, signed CR and revision are immutable. Conflicts never reopen completion.

## 14. Cross-D2 completion

Supervision and FNC paths call the same completion decision. Tests cover signed-last, supervision-last and FNC-PDF-last, including concurrent last components.

## 15. Applicant prepared access

Before completion only the owner can read the current prepared CR. Superseded versions, foreign applicants and other result evidence remain denied, including through old grants.

## 16. Applicant publication

After completion and live integrity validation, a strict whitelist exposes only completion time, supervision, individual FNC data/PDFs and the signed CR. Package, revision, actor, asset, storage and audit internals stay private.

## 17. File and grant security

Both owners reject generic link, relink, replace, trash and restore, including for SU. Native URLs and grants revalidate owner, version, physical PDF, completion, current audience and package-wide integrity; one broken component denies every applicant result file while preserving `completed_at`.

## 18. Concurrency and replay

Each successful mutation increments revision once; failures and exact retries increment zero times. Locks prevent prepared-versus-signed and FNC-versus-signed retargeting, asset sharing and double completion.

## 19. Admin UI

The result card renders blockers, transmission/replacement, signed return, the freeze/publication warning and complete-but-M6-open state. It has no validate, approve or publish action.

## 20. Portal UI

Before completion the owner sees a download-only CR-to-sign card. After completion it renders supervision, each FNC, the signed CR, and `0 FNC : Aucune non-conformité relevée` only for finalized zero-FNC results.

## 21. M6 and M7 invariants

All completion paths leave M6 `open`, `closed_at` null and M7 absent. Direct M7 opening remains unavailable.

## 22. Legacy verdict

The package continues to reject the scalar verdict with `INSPECTION_LEGACY_VERDICT_NOT_ALLOWED`; completion performs no M6 closure.

## 23. Automated test totals

API: 1,261/1,261 across 145 files; all 70 database-bearing files ran in fresh clones of a migrated disposable template. Admin: 620/620 across 64 files. Portal: 230/230 across 24 files. Total: 2,111 passing, with zero skipped in the authoritative API run.

## 24. Browser acceptance

Chrome 151 passed 5/5 scenarios: zero FNC; two independent FNCs; exact incomplete blocker then completion; stale prepared replacement versus signed return; and freeze/audience/M6-M7/legacy invariants. Evidence is under `docs/qa/inspection-v2d-d3/`. Cleanup verified database, uploads, processes, ports and private config removal.

## 25. Replay, drift, typecheck, build and lint

A fresh PostgreSQL replay through 0025 and five schema assertions passed. Drizzle reports no drift. Workspace typecheck and build pass. ESLint reports zero errors; two unrelated pre-existing Admin React-hook warnings remain. `git diff --check` is clean.

## 26. Known limitations

Amendment/recovery after physical evidence loss is future work; delivery fails closed and the package stays frozen. PAC, FNC resolution, M6 closure/courrier, M7 and FB-25 remain out of scope. Existing build chunk-size notices are unchanged.

## 27. Local commit

Delivery uses exactly one local commit named `feat(inspection): finalize result package publication`. Its SHA is reported after creation in the delivery response.

# PRELIM-FIX-FINAL-ACCEPTANCE implementation plan

Baseline4c7e20f. Latest user instruction reauthorizes FIX-A/B/C after the documented
two-CHECK migration proposal. Scope: direct existing second-DG inbox action;
prepared→applicant signed→DN final preliminary CR; own applicant signed M3 closure.
No Formal/M5 behavior, orientation on-site shortcut or new business role.

- [x] FIX-A red/green Admin inbox direct action using existing sendProposalToDg,
  existing official-action convention/busy guard, existing caches and secondary dossier link.
- [x] FIX-B red/green SQL constraint tests, two CHECK updates only in0019 with
  matching metadata. Reuse existing three version owners/meeting ID; no new model.
- [x] Backend signed/final lifecycle, physical current evidence, freeze and
  closed guards; final route dispatch preserves orientation semantics/roles.
- [x] M3 readiness requires only the new final preliminary CR completion in
  addition to existing conditions; closed histories not reopened. Batched facts.
- [x] Admin prepared/signed/final evidence and supervisor finalization; no final
  preliminary on-site shortcut. Portal signing until final, then read-only final.
- [x] FIX-C red/green own final signed M3 closure-only file authorization and
  safe applicant {fileUrl} projection; drafts/other dossier/other phases stay denied.
- [x] Targeted real DB/HTTP, concurrency/replay and migration tests then full
  API/Admin/Portal/shared suites, typecheck/build, touched lint/diff checks.
- [x] Independent review;20-point report/cache; one dedicated local commit,
  no push/amend, stop before Formal-V2B3. Manual retest provenance explicit.

Use new task-owned loopback disposable PostgreSQL DBs only. Never apply migration
or repair to development/staging. Keep old preflight analysis as historical record
of the resolved migration boundary. Work continues in existing checkout.

Parallel boundaries: inbox Admin; CR backend/migration; closure access backend.
Coordinator owns lifecycle Admin/Portal integration, shared mappings, verification,
report/cache and commit. Signed/final evidence validation precedes business updates
inside request→phase→meeting→upload locks; no fabricated historical evidence.

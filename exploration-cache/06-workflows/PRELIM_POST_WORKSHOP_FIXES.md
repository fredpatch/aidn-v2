# Preliminary post-workshop corrections — 2026-11-13

Full report:
[`docs/technical/prelim-fix-post-workshop.md`](../../docs/technical/prelim-fix-post-workshop.md).
Baseline946703f. Five corrections only, no migration or FORMAL workflow change.

| Workshop finding | Delivered behavior |
|---|---|
| T008 / FIX01 | M3 opening shown only to supervisor/SU using existing ownership; API403 retained, keyboard covered |
| T059 / FIX02 | Existing Assistante DN default À transmettre queue projects CI-ready second-DG proposal with phase link; disappears after existing command |
| T029 / FIX03 | Publication action disappears on madeAvailableAt; available state/date persists after refresh |
| T078/T082 / FIX04 | Held final preliminary meeting gets versioned DN meeting_report, own applicant consultation/download, never signed return |
| T082 / FIX05 | Authorized staff consult prepared and returned signed closure from closed M3; no applicant closure-file access |

CDC final preliminary CR is a transmission, not applicant signature. Orientation
prepared/signed/final workflow remains unchanged. Readiness does not require the
optional final meeting CR. Closed M3 remains read/download only; report version
rules and file policy unchanged. `canUploadReport` is domain availability, combined
with existing DN role at UI; no new business authority.

Queue uses the existing guarded GET/API, batched artifact availability and default
bucket; no generic inbox/new mutation. Proposal/CI invalidates dnCircuit cache,
as does transmission. Fixed query budget5 without candidates/17 with candidates.
Shared PhaseClosureCard opt-in applies only to M3; default preserves other phases.

Fresh verification API1070/1070,221 suites,zero skips; Admin547/547,Portal203/203;
all touched typechecks/builds, targeted lint/diff pass. Disposable DBs removed.
Earlier manual107/104PASS/1FAIL/1PARTIAL/1NOTTESTED counts are supplied workshop
results, not replayed here. Manual retest remains for mapped findings and **T028
on-site signature**. No push/amend or resumed FORMAL-V2B3.

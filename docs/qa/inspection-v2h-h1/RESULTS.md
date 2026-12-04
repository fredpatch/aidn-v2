# Inspection V2H H1 verification results

Verified on 2026-12-04 on branch `codex/inspection-v2f-f2`, from `7cadcb8` (G2). H1 hardens the existing M7 certificate lifecycle without changing its business order (in preparation, printed, signed, archived, notified, collected). API only: no Admin, Portal, shared or schema change, and no migration (28 migrations, journal check OK).

## What changed

- **One lock path.** Every certificate command (fields, type, generation commit, printed, signed scan, archived, notify, collected) runs in one transaction through `lockCertificateForTransition`: request, then M7 phase, then certificate. The request is read FOR SHARE, except by the collection, which completes the dossier and takes it FOR UPDATE directly.
- **Exact replay.** A command whose target is the current status returns the current state and writes nothing (no audit, no notification, no completion). Any other move answers `INVALID_STATUS_TRANSITION` (409).
- **Generation freeze.** Generation is allowed only in preparation, and is refused from printed onwards (`CERTIFICATE_GENERATION_FROZEN`), before rendering and again under the lock. A signed scan can no longer be replaced by an unsigned PDF. A PDF rendered while the certificate, the organisation identity or the DG name changed is not committed (`CERTIFICATE_CHANGED_DURING_GENERATION`), and its file is removed.
- **Field and type freeze.** Field and type edits are checked under the same lock as the print, so they serialise with it.
- **One invitation.** An invitation writes exactly one `CERTIFICATE_READY` row, inside the transition.
- **Atomic collection.** Certificate collected, M7 closed and dossier completed share one timestamp and three audits in one transaction. Replaying on a coherent completed dossier returns it unchanged. An incoherent collected state answers `CERTIFICATE_COLLECTION_INCONSISTENT` (409) and is never repaired.
- **Applicant projection.** The applicant bundle carries only `status`, `notifiedAt` and `collectedAt` for the certificate. Staff keep the full view, and the certificate is still not downloadable in the Portal.
- **Certificate files.** `certificate_document` is readable by DN (`dn_agent`, `dn_supervisor`) and SU only. Finance keeps the M7 invoice and proof. Download links for certificate documents are revalidated against live roles when used.

## Automated tests

- **New pure tests** (`certificate-transitions.test.ts`): 7 tests covering transitions, replay, refused jumps, the freeze rule, collection coherence, the render snapshot and the applicant projection.
- **File policy** (`file-access.policy.test.ts`): the certificate matrix test was added.
- **New database tests** (`certificate-lifecycle.db.test.ts`), 26 on real PostgreSQL:
  - generation freeze in every later state;
  - signed scan stays current;
  - print, field change and organisation change during rendering;
  - field and type edits against the print, in both orders, with lock barriers;
  - replay and refused jumps;
  - concurrent invitations and collections;
  - collection rolled back at 5 injected failure points;
  - incoherent and historical collected certificates;
  - collection against a dossier rejection, in both orders;
  - the applicant bundle over HTTP;
  - the file matrix and download-link revalidation over HTTP.
- **Proof that the tests catch the defects.** Run against the baseline code, 13 of the first 14 database tests failed. The run then hung on a lock barrier: the old code takes no locks. The barrier now fails fast instead of hanging.
- **Targeted API run** (certificates, payments, files, K7 guards, phase closure, applicant actions, teams, cockpit, F2 M7 gate):
  - 236/236 before the review fixes;
  - **237/237 after them** (one test added).
- **Full API run** after the review fixes: 1399 tests, 1318 passed, 81 failed. The failure set is identical to G1's (SHA-256 `6d3d2f67...57de8d6`): 0 new failures and none fixed. See `full-api-comparison.json`.
- **Admin full suite** (`--maxWorkers=2 --minWorkers=1`): 659/659. Admin code is unchanged; replays now answer 200, and the existing mutations only refresh the data.
- **Portal full suite**: 232/232. Portal code is unchanged, so this is both its baseline and its result after H1.

## Browser acceptance (real sessions, disposable PostgreSQL)

Steps:

1. Run `node docs/qa/inspection-v2h-h1/environment.mjs` and wait for `READY`.
2. Run `H1_DOSSIER=<key> node docs/qa/inspection-v2h-h1/browser-recipe.mjs`.
3. Create `.superpowers/inspection-h1/browser-stop`.

M6 closes through the real FB-24 circuit (team deposit, Reception print, Assistant DG signed return), then M7 runs in Admin (DN), the Finance session and the Portal (applicant).

| Check | Result |
| --- | --- |
| A - normal cycle | PASS. The DN opens M7 and Finance issues the invoice at once. The applicant submits the proof in the Portal, and Finance validates it: one certificate. The DN generates, prints and records the signed scan in Admin. |
| B - regeneration freeze | PASS. Generating after the signed scan gives 409 « Le certificat a été imprimé : son document ne peut plus être régénéré. » The scan stays current, and editing fields after the print gives 409. |
| C - duplicate notify | PASS. Two simultaneous invitations both answer 200, with one `CERTIFICATE_READY` row and one audit. The Portal shows « Prêt au retrait ». |
| D - duplicate collect | PASS. Two simultaneous collections both answer 200. The certificate is collected, M7 closed and the dossier completed, all with the same timestamp. There is one audit each for the collection, the M7 closure and the completion. Admin shows « Dossier terminé le ». The Portal shows « Certificat retiré » with no certificate link. |
| E - Finance file boundary | PASS. Finance reads the invoice and the proof (direct read and download link 200). The certificate scan gives 404 to Finance, the CI, Reception and the applicant, and 200 to the DN. |
| F - applicant projection | PASS. The applicant certificate payload has exactly `status`, `notifiedAt` and `collectedAt`. Staff keep the full view, and a foreign applicant gets 404. |

The final run used dossier D. Three earlier runs, on dossiers A, B and C, stopped on recipe text anchors, not on product errors. All the database checks before each stop had passed.
- A: the Portal shows the applicant action in place of « Facture disponible ».
- B: the closed Admin page no longer shows the lifecycle card text.
- C: the Portal's closed phase reads « Certificat retiré le ».

Each run consumes its dossier. Screenshots: `A-dn-signed.png`, `D-dn-collected.png`, `D-portal-collected.png`. `cleanup.json` records that the database was dropped, 37 uploads and the private configuration were removed, and every process was stopped.

## Review

One independent read-only review found no blocker and no major issue. It confirmed the lock order, the absence of a deadlock with payment rejection, that no mixed terminal state is possible, the generation fix, replay, collection atomicity, the applicant projection and the Finance file tightening. Fixed after the review:

- **Barrier.** The race-test barrier counted every blocked session in the database. It now counts only its own lock chain.
- **Stale-render check.** It now also covers the organisation identity and the DG name.

Noted, unchanged:

- **Request lock strength.** The collection's FOR UPDATE on the request, as specified, also blocks concurrent inserts referencing the request until it commits. FOR NO KEY UPDATE would be enough.
- **Replay on a closed dossier.** On a closed dossier, replaying printed, archived, notify or signed answers `DOSSIER_CLOSED`: the K7 rule takes precedence. Only collection replay returns the completed state.
- **Certificate id.** The existing applicant action id contains the certificate id.

## Known limitations

- **Business order unchanged.** The M7 business order is unchanged and M7 still closes on collection. The closure courrier, approvals and invitation order wait on Q1/Q3 (FB-28/29).
- **No new fields.** There is no signer, stamp, recipient or delivery-method field, and no approval-number uniqueness (Q4, Q5, Q8).
- **Collection lock.** Collection holds a FOR UPDATE lock on the request for the duration of its transaction.

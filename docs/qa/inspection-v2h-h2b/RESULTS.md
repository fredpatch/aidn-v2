# Inspection V2H H2B verification results

Verified on 2026-12-04 on branch `codex/inspection-v2f-f2`, from `efa3cd7` (H2A). H2B adds the M7 closure courrier on the generic FB-11 circuit, the trusted signed return and the invitation gate. API only: no migration (29), no Admin or Portal code. The final presentation is H2C.

## Behaviour

- **Deposit.** `POST /api/phase-closures/phases/:m7`, DN supervisor or SU (existing route).
  - Requires H2A readiness, checked under the locks: dossier and M7 open, payment validated, certificate archived with a valid signed scan, every conditional decided, every required letter finalized with a valid PDF.
  - The deposited file is the DN-signed official courrier and must be a real PDF.
  - A replay with the same asset returns the circuit. A different asset while a circuit is active gets `PHASE_CLOSURE_ALREADY_EXISTS`.
- **Send to DG.** Through the courrier inbox (Reception, Assistant DG, SU): `submitted` to `in_signature_circuit`.
  - An M7 replay writes nothing.
  - Readiness and the deposited courrier's integrity are rechecked.
- **Signed return.** Through the inbox. Readiness and the draft's integrity are rechecked, and the returned file must be a real PDF.
  - The signed file becomes the current `phase_closure_document` and the circuit becomes `signed_returned`.
  - Only `PHASE_CLOSURE_RETURNED` is audited. **M7 stays open**: no `closed_at`, no `PHASE_CLOSED`, no `REQUEST_COMPLETED`, no `closure_document_url`.
  - M3, M4 and M5 still close on their return. Managed M6 still goes through FB-24 only.
- **Locks.** Every M7 closure command locks the dossier (share), then the M7 phase (update), then the circuit, then the asset. Every H1 certificate command and every H2A letter command also takes the M7 phase lock first.
- **Freeze.** While a non-cancelled M7 circuit exists, H2A letter changes are frozen (`M7_DELIVERABLES_FROZEN`).
- **Cancellation.**
  - An unsigned M7 attempt can be cancelled (DN supervisor or SU), audited as `PHASE_CLOSURE_CANCELLED`.
  - M7 stays open and letters not yet finalized become editable again; finalized ones stay frozen.
  - A signed return cannot be cancelled.
- **Trusted closure.** `hasTrustedM7Closure` holds only when all of these hold:
  - a non-cancelled `signed_returned` circuit with a signing date;
  - the request matches;
  - the signed file differs from the draft;
  - it is the M7 phase's current closure document, linked and an intact PDF.

  M7 being closed is never required.
- **Invitation gate.** `notifyApplicant` requires the trusted closure (`M7_CLOSURE_NOT_TRUSTED`, 409). This is the only place that writes `notified`.
- **Handover.** Unchanged from H1: collected, M7 closed and dossier completed in one transaction. The invitation is the gate: a valid invitation is not undone by later file damage.
- **Grandfathering** (structural, read-only):
  - A certificate already `notified` (or `collected`) with no `signed_returned` M7 circuit was invited before H2B. It is reported as `invitationBasis: 'pre_h2'` and handed over normally, with no synthetic courrier or letter.
  - Every invitation since H2B requires a trusted closure, so the set cannot grow.
  - A signed courrier damaged after the invitation reads `closure_anomaly`.
- **Files.**
  - The M7 `phase_closure_document` is readable by DN, SU, and Reception / Assistant DG (courrier roles).
  - The owning applicant can read only the signed return, never the draft.
  - Finance and the Cellule Inspection are refused; there is no M7 stage fallback.
  - `phase_closure_document` download links are revalidated on use.
- **Read models.**
  - The DN view adds `closure`: `state` (`not_ready`, `ready`, `submitted`, `in_signature`, `signed_returned` or `anomaly`), dates, `canInvite` and `invitationBasis`.
  - The applicant bundle adds `closureDocument` (`label`, `returnedAt`, `fileUrl`) once the signed courrier is recorded.
- **Activity labels.**
  - M7: « Courrier de clôture de délivrance déposé / transmis au circuit DG / signé reçu / annulé ».
  - Other phases are unchanged; H2A letter labels are added.

## Automated tests

- **H2B database tests** (`certificates/closure/m7-closure.db.test.ts`): 22 on real PostgreSQL.
  - Readiness codes at deposit, replay and conflict.
  - The full lifecycle, with M7 kept open and the letters frozen.
  - The trusted predicate's negative cases: no circuit, submitted, cancelled, in signature, wrong phase, broken or missing PDF, draft made current, signed equal to draft.
  - The invitation gate, then the handover.
  - An archived certificate of a pre-H2 M7 is still not invited.
  - Grandfathered handover.
  - Damage after deposit blocks send and return.
  - Cancellation.
  - Deposit, send and return roles over HTTP, including the inbox routes.
  - Closure file access and live grants, and the applicant projection.
  - Races, using lock barriers:
    - deposit vs last letter finalized, both orders;
    - send vs letter change;
    - cancel vs signed return, both orders;
    - signed return vs invitation, both orders;
    - triple return (replay and late conflict);
    - double invitation.
  - The review fixes.
- **H1 lifecycle tests.** The concurrent-invitation test now first proves the refusal without a closure, then uses a trusted signed return.
- **Generic closure test.** The « M6 and M7 not supported » expectation now reads: M6 is still not supported; M7 is refused by its H2A readiness.
- **Unit tests.**
  - File policy for the M7 closure courrier, including Finance and CI refusal and M5 unchanged.
  - M7 activity labels, including M3 and M4 unchanged.
- **Targeted run** (H2B, H2A, H1, payments, files, uploads, requests and K7, generic phase closure, courrier inbox, M6 FB-24, oversight, applicant actions, teams):
  - 574/574 before the review fixes;
  - 576/577 after them. The one failure was a fixture of a new test (a single UPDATE tripping the « one current version per owner » index).
  - After fixing that fixture, the H2B file: 22/22.
- **Full API run** after the review fixes: 1461 tests, 1380 passed, 81 failed. The failure set is identical to H2A's (SHA-256 `6d3d2f67...57de8d6`): 0 new and none fixed. See `full-api-comparison.json`.
- **Pre-existing teardown error.** Run alone, the generic `phase-closure` test files hit a teardown foreign-key error (`document_versions_uploaded_by`). It occurs on H2A code too and is part of the 81 known failures; in the targeted and full runs it does not affect H2B.
- **Admin**: 659/659. **Portal**: 232/232. No frontend code changed.

## Browser acceptance (real sessions, disposable PostgreSQL)

Steps:

1. Run `node docs/qa/inspection-v2h-h2b/environment.mjs` and wait for `READY`.
2. Run `node docs/qa/inspection-v2h-h2b/browser-recipe.mjs`.
3. Create `.superpowers/inspection-h2b/browser-stop`.

M6 closes through the real FB-24 circuit. M7 then runs from a DN, a DN supervisor, Finance, Reception, Assistant DG and the applicant. The Portal is used for the payment proof; the courrier inbox for send and return; the delivery page for invitation and handover.

| Check | Result |
| --- | --- |
| A - complete flow | PASS. The courrier is deposited, sent by Reception and returned by Assistant DG through the inbox. After the return, M7 is `open` with no closing date, the dossier is `in_progress`, the certificate `archived`, and there is no `PHASE_CLOSED`. The applicant sees `closureDocument` (download 200) and the 5 returned letters. Invitation and handover from the delivery page close M7 and complete the dossier. |
| B - missing letter | PASS. The deposit is refused with 409 `M7_DELIVERABLE_NOT_FINALIZED`, and no circuit exists. |
| C - invitation gate | PASS. Invitation gets 409 after the deposit and 409 while in signature, then 200 after the signed return. |
| D - cancelled attempt | PASS. Cancellation leaves M7 open, the invitation stays 409, and a new deposit creates a new circuit. |
| E - grandfathered | PASS. A certificate notified before H2 is collected from the delivery page; M7 closes and the dossier completes with 0 circuits and 0 letter rows. |

Screenshot: `A-dn-completed.png`. `cleanup.json` records that the database was dropped, 67 uploads and the private configuration were removed, and the processes were stopped.

## Review

One independent read-only review found no blocker and no major issue. It verified:

- M7 does not close on return, and M3/M4/M5 and M6 do not leak into or out of that path;
- consistent lock order and no deadlock with the H1 collection;
- the trusted predicate;
- no other writer of `notified`;
- no circular import;
- error mapping;
- file rules.

Fixed:

- **(minor) Invitation basis.** `invitationBasis` now follows the trust check (`closure_anomaly`). Covered by a test.
- **(minor) PDF check position.** The courrier PDF check moved inside the transaction, after the dossier-closed check, the phase-state check and the replay check. Precedence (`DOSSIER_CLOSED` first) and replays after later file damage are preserved. Covered by tests.
- **(test gap) Signed equal to draft.** Now tested.

Noted, unchanged:

- **Disk checks on reads.** With no circuit yet, the M7 closure-state read checks the letters and the scan on disk at each read.
- **No M7, no invitation.** A certificate without an M7 phase cannot be invited, as specified.
- **Inbox wording.** The courrier inbox's generic « phase closed » wording on returned circuits is not M7-specific. H2C renders the M7 state.

## Known limitations

- **Screens (H2C).** There is no Admin card for the courrier or letters yet; the browser run deposits and manages letters through the API. There is no Portal section for the returned documents yet.
- **Invitation activity label.** The invitation reuses the generic certificate status event label. A specific « Invitation au retrait » label needs the event's details, which the activity resolver does not read.
- **Signers (Q4).** Still unresolved. The deposited courrier is taken to be the DN-signed one, and the DG signature is the circuit.

# INSPECTION-V2F - FB-24 signed M6 closure courrier: audit and plan

**Type:** audit and planning only. No source change, migration or commit came out of this task.
**Baseline:** `9c36128` (`feat(inspection): add PAC closure readiness guards`), branch `codex/inspection-v2d-d3`.
**Status:** FB-20 to FB-23 GREEN. FB-24 is the subject of this plan. FB-25 is pending.

**Sources inspected:**
- Docs: `docs/technical/inspection-v2a-audit.md` (FB-24 and FB-11 rows, actor matrix), `docs/superpowers/plans/2026-11-26-inspection-v2d-planning.md`, `docs/technical/formal-recon-3.md`, and `docs/technical/prelim-v2b.md`, `prelim-v2c.md`, `prelim-fix-post-workshop.md`, `prelim-final-acceptance.md`.
- Code: `site-inspection/pac/m6-closure.guard.ts`, `pac.readiness.policy.ts`, `pac.readiness.facts.ts`, `phase-closure/phase-closure.service.ts` and `.policy.ts`, the `phase_closure_circuits` schema, `courrier-tasks/courrier-tasks.service.ts` and `.route.ts`, the D3 `recordClosureMeetingSignedReturn`, `files/file-context.ts`, `files/file-access.policy.ts`, `uploads/uploads.types.ts`, `uploads/storage-context.ts`, `uploads/upload-attachment.ts`, `uploads/uploads.service.ts`, `certificates/certificates.service.ts` (`openDeliveryPhase`), `requests/request-activity-labels.ts`, and the Portal phase sections.

## 1. Who signs the FB-24 courrier

The brief assumed the applicant signs the closure courrier outside AIDN. Repository evidence does not support that:

| Evidence | Says |
|---|---|
| V2A audit, FB-24 row | Expected: "M6 readiness + real **signed circuit**/return + atomic close and evidence-qualified unlock" |
| V2A actor matrix | Sending to signature and recording the signed return are done by the "**signature-circuit actors**" (Reception, Assistant DG) |
| FB-11 (rule shared by all phases) | M3 and M4 close this way: the DN deposits a draft, Reception and Assistant DG run the DG signature circuit, and the recorded DG-signed return closes the phase |
| Applicant-signed documents in the codebase | Only meeting reports (CRs), including the D3 closure-meeting CR, which FB-21 already covers. Never a closure courrier |
| M3 applicant access | No courrier is visible before closure. The signed closure courrier is readable only after the phase is closed (`applicantSignedClosure`) |
| Courrier inbox | `phase_closure_circuits` already feeds the Reception/Assistant DG inbox (`phase_closure:<id>` tasks) |

- **Model B (DG circuit, recommended):** the team deposits the courrier, the DG signs it, Reception or Assistant DG record the signed return, M6 closes, and the applicant can read the signed courrier.
- **Model A (brief assumption):** the applicant signs outside AIDN and the team records the return. This would be a clone of D3, and would repeat a signature step that FB-21 already covers.

The rest of this plan describes Model B. Where Model A would differ, it says so. The choice is open question 1 (section 15).

## 2. What already exists

- **E3:**
  - `lockM6ClosureWorkflowReadiness` is the authoritative entry gate.
  - `hasTrustedManagedM6Closure()` returns `false`.
  - Every generic managed-M6 closure mutation is refused with `INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED`.
- **Generic phase closure:**
  - States are `submitted → in_signature_circuit → signed_returned`. There is one active attempt per phase (a partial unique index). Cancellation is M4-only. The phase closes in the same transaction as the signed return.
  - It is unsafe to trust as it stands for FB-24:
    - It has no provenance; every circuit row looks the same.
    - The signed return trashes the draft version, so the draft history is overwritten.
    - The `phase_closure_document` owner is not protected against the generic file APIs.
  - Worth reusing as the state carrier: the DG inbox, the task views and the activity labels already read it.
- **D3 patterns to reuse:**
  - Dedicated protected owner types, so the generic file APIs return `*_BUSINESS_OWNED` refusals.
  - Document versions pinned by id, with live PDF validation.
  - A signed return that pins the exact version of the prepared document.
  - Claim the asset, link it, then relocate the file after commit.

## 3. Lifecycle and actors

```text
readyForClosureWorkflow (E3)
→ final team deposits the official courrier (finalized outside AIDN) → FB-24 attempt + circuit 'submitted'
→ Reception / Assistant DG: printed for signature → 'in_signature_circuit'
→ DG signs on paper
→ Reception / Assistant DG record the signed scan → ONE transaction:
     readiness rechecked, signed document pinned, attempt completed, circuit 'signed_returned', M6 closed
→ M7 becomes eligible (not created)
```

| Action | Actor |
|---|---|
| Deposit the courrier, or cancel an unsigned attempt | Active final dossier-team member |
| Send to the DG circuit; record the DG-signed return | `reception`, `assistant_dg`, `SU` (existing courrier inbox and routes) |
| Read internally | Team, DN |
| Read the signed courrier | Owning applicant, after closure only |
| Open M7 | DN or SU, existing explicit command |

- Uploading the courrier deposits it. It is not a transmission to the applicant.
- No extra in-app approval. No source requires one.
- With Model A, the applicant would see the official courrier after deposit, and the team would record the return.

## 4. State model

The state is derived from existing records; nothing is stored twice.

- `not_ready`
- `ready_for_courrier`
- `awaiting_dg_signature`: the circuit is `submitted` or `in_signature_circuit`; Admin shows the sub-status.
- `closed`
- `anomaly`: M6 is closed, or M7 exists, without trusted provenance. Read-only.

Recording the DG return and completing the closure happen in one transaction, so there is no separate "signed return recorded" state.

## 5. Provenance and schema (requires a migration)

The migration adds:
- Two `document_owner_type` enum values, `inspection_m6_closure_courrier` and `inspection_m6_closure_courrier_signed`. Both are protected and relocatable, and staff-only, except the signed copy after closure.
- One new table:

```text
inspection_m6_closures
  id, phase_id, request_id                  FK (phase_id, request_id) → phases
  result_package_id                         FK
  closure_circuit_id                        FK phase_closure_circuits, UNIQUE
  official_document_version_id NOT NULL    FK document_versions
  signed_document_version_id   NULL        FK document_versions, ≠ official
  started_by_user_id, started_at
  completed_by_user_id, completed_at       both null or both set; set ⇔ signed doc set
  cancelled_by_user_id, cancelled_at, cancel_reason
  UNIQUE (phase_id) WHERE cancelled_at IS NULL
  CHECK NOT (completed AND cancelled)
```

- **Why it cannot be forged:** a row is only ever written by the FB-24 deposit command, in the same transaction that creates the circuit. Legacy and historical circuits never get a row, so they can never become trusted.
- The circuit's `draft_document_url` and `signed_document_url` point to the assets of the new owners. The signed copy never overwrites the official one.

## 6. Files, versions, idempotency, locks, rechecks

- **Files:**
  - The generic attach, relink, trash and restore operations refuse both new owners.
  - File access requires the exact pinned version, current, not trashed, with a linked asset and a physical PDF.
  - Reception and Assistant DG get narrow access to the pinned official courrier only, following the FORMAL-RECON-3 precedent.
  - The applicant can read only the signed copy, and only after closure.
- **Replacement:**
  - There is no in-place replacement. To replace, the team cancels the unsigned attempt with a reason, then deposits a new one (the M4 precedent).
  - Earlier attempts stay readable internally.
  - A signed return is accepted only for the circuit of the active attempt, and the command carries `expectedOfficialDocumentVersionId`.
- **Idempotency:**
  - The upload asset's identity is the key, as in the generic and D3 paths: an asset can be claimed only once.
  - A deposit retried with the same asset returns the same attempt.
  - A return retried with the same asset returns the same completed view.
  - A different asset gets a 409. No client UUID is needed.
- **Lock order:**
  1. request (share), then M6 phase (update), then package, FNCs and PAC submissions: this is `lockM6ClosureWorkflowReadiness`;
  2. then the `inspection_m6_closures` row;
  3. then the circuit;
  4. then the asset.
- **Entry from the inbox:** the inbox enters by closure id, so it reads the phase id without a lock first, as `lockClosureForMutation` already does.
- **Readiness rechecks:**
  - A full readiness recheck, plus "M6 open, no M7", runs at deposit, at the send to the DG circuit, and at the signed return.
  - If readiness breaks after deposit (for example a PAC PDF goes missing), completion is refused and the deposited evidence is kept. The team can cancel and deposit again once the evidence is repaired.
  - Gap: there is no approved recovery path today for a corrupted PAC file.
- **Concurrency:**
  - Two simultaneous returns serialize on the phase lock. The second gets an exact replay, or 409 `INSPECTION_M6_CLOSURE_ALREADY_COMPLETED`.
  - A cancel-and-redeposit racing a return on the old attempt ends with 409 `…_STALE`.

## 7. Atomic M6 closure

One transaction does all of the following:
1. inserts the signed document version;
2. links the asset;
3. sets the circuit to `signed_returned`;
4. sets the record's `completed_at` to the current time;
5. closes the phase, with the same `closed_at` and `closure_document_url` pointing to the signed courrier;
6. writes the audit records.

The file is relocated after commit.

## 8. M7 trusted-closure predicate

`hasTrustedManagedM6Closure(tx, phaseId)` becomes real. It requires all of the following:
- a completed, non-cancelled row;
- the circuit with the same id in `signed_returned`;
- M6 closed, with `closed_at = completed_at`;
- both pinned documents still valid as live PDFs.

`openDeliveryPhase` calls it after `lockManagedM6Phase`.
- It does not recheck PAC readiness: closure is the authoritative moment, and PACs are frozen afterwards.
- M7 stays explicit; it is never created automatically.

## 9. Generic paths, legacy dossiers, historical anomalies

- **Generic paths:**
  - `INSPECTION_M6_GENERIC_CLOSURE_NOT_ALLOWED` stays as it is.
  - For a managed M6, the courrier-task dispatcher routes to the FB-24 functions only when a row exists for that circuit. Otherwise the existing refusal stands.
- **Legacy dossiers:** unchanged.
- **Historical anomalies** (M6 closed or M7 present without a row, or a generic circuit from before E3):
  - They stay read-only. Nothing is repaired automatically and no provenance is fabricated.
  - They show as `anomaly`.
  - An open generic circuit from before E3 blocks a new FB-24 deposit, because only one attempt per phase can be active. Clearing it needs an explicit, audited cancellation (open question 3).

## 10. User interfaces, notifications, audit events

- **Admin**, a new "Courrier de clôture M6" section in the result card:
  - "Circuit de clôture non disponible", with its blockers.
  - "Déposer le courrier de clôture".
  - "Courrier déposé - en attente du circuit DG" or "En signature DG", with "Annuler la tentative".
  - "Courrier signé reçu - Phase M6 clôturée".
- **Courriers inbox:** the DG steps appear there automatically, labelled M6.
- **Portal** (M3/M4 precedent):
  - "Clôture en cours" while an attempt is active.
  - Then "Courrier de clôture signé" (download) and "Phase clôturée".
  - No upload control.
- **Notifications:** phase closure sends none today, in M3 or M4. The applicant sees the state through the dossier view. Not required for FB-24.
- **Audit events:**
  - New: `INSPECTION_M6_CLOSURE_COURRIER_DEPOSITED` and `INSPECTION_M6_CLOSURE_CANCELLED`.
  - Existing, already labelled in the activity timeline: `PHASE_CLOSURE_SENT_TO_DG`, `PHASE_CLOSURE_RETURNED` and `PHASE_CLOSED`.
  - The atomic completion writes `PHASE_CLOSURE_RETURNED` (with the attempt id, document ids and package id) plus `PHASE_CLOSED`. No third event.

## 11. Implementation slices

The brief's three slices collapse to two.

- **F1:**
  - the migration (enum values and table);
  - file owners and access policy;
  - deposit and cancel commands, gated by readiness;
  - internal and anomaly read model;
  - the Admin section;
  - unit and targeted DB tests.
- **F2:**
  - inbox routing;
  - send to the DG circuit;
  - atomic signed return and closure;
  - the real `hasTrustedManagedM6Closure`;
  - the M7 guard;
  - Portal;
  - concurrency and idempotency;
  - final checks.

A separate M7 slice would leave completion untested end to end.

## 12. Automated test plan (unit and targeted tests first)

- **Unit (pure policy):**
  - state derivation;
  - deposit, transition and completion decisions;
  - provenance predicate;
  - anomaly classification.
- **Targeted DB tests:**
  - **Deposit:** zero FNC and multiple FNCs succeed; refused when not ready.
  - **Roles:** non-team members, DN and applicant are refused; the DG roles are allowed on the circuit steps only.
  - **Files:** protected-owner refusals. File grants: the applicant can read only after closure; a foreign applicant is refused.
  - **Idempotency and staleness:**
    - a retry with the same asset replays;
    - a retry with a different asset gets a conflict;
    - a return on the old attempt after cancel and redeposit is refused as stale.
  - **Completion:**
    - two simultaneous returns produce a single closure and a single audit trail;
    - readiness broken after deposit blocks completion.
  - **M7:**
    - refused before closure;
    - allowed after closure;
    - refused when a pinned closure document is broken.
  - **Regression:**
    - generic closure paths are still refused;
    - historical anomaly behavior;
    - a legacy dossier keeps its behavior.
- **Component tests:** the Admin and Portal states.
- **Full API suite:** run once at the end, on the final tree, compared against the recorded baseline failure set `c70d4e05a716b87b68c2e41c95b6ae9a14dfca577d49aaa2a8f0e661483ef480`. No baseline rerun.

## 13. Browser acceptance plan (UI behavior only)

- **A:** zero FNC. Deposit, then the inbox steps, then closure, then M7 is allowed.
- **B:** two accepted PACs. Same flow.
- **C:** a PAC is not ready, so the deposit is unavailable.
- **D:** cancel and redeposit, then a return on the old attempt is refused as stale.

The generic-bypass, broken-evidence and M7-before-closure cases stay as DB tests only.

## 14. Settled from repository evidence (not asked again)

- No extra in-app approval.
- No applicant acknowledgement.
- Earlier official versions stay internal only.
- Notifications are optional.
- M7 opening stays explicit, never automatic.

## 15. Open business questions

1. **Who signs the FB-24 courrier: the DG through the courrier circuit (Model B) or the applicant (Model A)?** This decides the actors, what the applicant sees before closure, and whether the inbox is reused.
2. **Deposit authority:** the final team (the brief) or the DN supervisor (the generic M3/M4 depositor)? Both work with Model B.
3. **Open generic circuits from before E3 on managed dossiers:** allow an explicit, audited cancellation so FB-24 can start, or leave them blocking? None are known to exist; this is about the policy.

**Do not implement, migrate or commit from this document until question 1 is answered.**

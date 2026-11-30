# INSPECTION-V2D-D2 — Result Evidence + Individual FNCs

## Purpose

Extend the D1 managed-inspection package with internal result evidence only: one externally validated supervision report and zero or more independently addressable FNC records, each backed by its own PDF when fully documented. D2 must not complete, freeze, publish, validate, or close the package or M6.

The authoritative functional source is the user-supplied `INSPECTION-V2D-D2 — Result Evidence + Individual FNCs` specification, applied on baseline `5a4dbbe285e2a7cff609639d50d1e64fe958b725`. The approved architectural background is `docs/superpowers/plans/2026-11-26-inspection-v2d-r1-planning.md`.

## Domain model

Migration `0024_inspection_v2d_d2_result_evidence.sql` adds document owner values `inspection_supervision_report` and `inspection_fnc`, plus `inspection_fncs`:

- stable integer identity;
- required result-package foreign key with restricted deletion;
- caller-generated UUID idempotency key unique inside a package;
- optional trimmed reference, maximum 100 characters;
- required trimmed description, maximum 4000 characters;
- optional unique current document-version pointer;
- creator and server creation timestamp.

The supervision report uses owner `inspection_supervision_report` and `ownerId = resultPackage.id`. Each FNC document uses owner `inspection_fnc` and `ownerId = fnc.id`. One document version cannot satisfy two FNCs. No D2 status, decision, PAC, correction action, validation, publication, deletion, or completion field is added.

## Authority and mutable context

Every mutation reuses D1's active final dossier-team membership. Roles, primary inspector assignment, proposal membership, CI validation, DN identity, and SU identity do not independently authorize mutation. Mutation additionally requires an open dossier, open M6, no M7, one coherent managed package tied to a held exact visit/plan/phase, and `completed_at IS NULL`.

The transaction locks the dossier/request, M6, package, membership, affected FNC, and current document evidence in a stable order. `inspection_result_packages.revision` is the sole optimistic concurrency counter. One successful business mutation increments it once; reads, exact retries, and failed commands do not increment it.

## Evidence service and states

A focused `result-evidence` module owns input parsing, fact loading, policy, commands, and response mapping. Its shared loader resolves package/phase/request/plan/visit, membership, current supervision evidence, FNCs and their current physical PDF evidence, revision, and completion receipt.

The internal read model exposes safe file metadata, counts, exact incomplete FNC identities, one of `awaiting_result_evidence`, `result_evidence_in_progress`, or `result_evidence_ready_for_closure_cr`, and server-derived capabilities. Readiness means a valid supervision report and every existing FNC fully documented. Zero FNC satisfies the FNC condition. Readiness never writes `completed_at` and is not completion or publication.

## Commands and replay

- `POST /api/site-inspection/phases/:phaseId/supervision-report` uploads or replaces the package report, pinning package revision and current document version.
- `POST /api/site-inspection/phases/:phaseId/fncs` creates an FNC, with an optional first PDF so an explicitly incomplete FNC remains possible.
- `PATCH /api/site-inspection/fncs/:fncId` corrects normalized reference/description.
- `POST /api/site-inspection/fncs/:fncId/document` uploads or replaces exactly that FNC's PDF.

Exact supervision/FNC-document retries return the current authoritative evidence without a second version or revision. FNC creation replay is recognized by package plus `clientCreationId` and normalized original content before checking the now-advanced package revision. Reusing the key with different metadata or upload is a conflict.

## File security

Both owners participate in upload validation, canonical M6 storage, document versions, context resolution, file delivery, and grants. Result evidence is internal in D2: active final-team members can read it, and existing DN supervisory readers retain read-only access only where the architecture already supports it. Applicants, foreign applicants, Finance, and CI receive no new access. Generic link/relink/trash/restore/version routes reject both owners, including for SU; only the result-evidence services mutate them.

## Admin and applicant projections

After D1 execution, Admin shows `Dossier de résultat d’inspection`, a supervision card, and one independent card per FNC. Actions are driven only by server capabilities and always pin `expectedRevision` plus current document version when applicable. A successful command response becomes the cache authority if refetch fails; a 409 triggers an authoritative refresh and is never silently replayed.

The applicant projection remains an explicit whitelist and omits the entire D2 read model. Portal behavior and source remain unchanged except for a regression test proving there is no partial-result leak.

## Non-goals and invariants

D2 does not implement closure CR, acceptance/rejection/closure of FNCs, PAC, package freeze/completion, applicant publication, M6 closure, M7 opening, or CI pilotage redesign. `completed_at` remains null, M6 remains open, M7 remains absent, and the managed legacy-verdict command remains forbidden after all D2 evidence mutations.

## Verification

Verification covers schema replay/drift, policy and DB/HTTP commands, exact replay and concurrency, two independent FNC/PDF chains, file/grant security, Admin cache/conflict behavior, applicant/Portal non-publication, M6/M7 and legacy-verdict regressions, full API/Admin/Portal suites, workspace typecheck/build/lint/diff checks, and focused real-browser scenarios against a disposable PostgreSQL database only.

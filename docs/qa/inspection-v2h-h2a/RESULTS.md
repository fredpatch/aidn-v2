# Inspection V2H H2A verification results

Verified on 2026-12-04 on branch `codex/inspection-v2f-f2`, from `a0f74f4` (H1). H2A adds the M7 « Approbation documentaire » model, API and read-only closure readiness. It does not add the closure courrier, the invitation gate or any handover change (H2B), nor the Admin and Portal cards.

## What changed

- **Migration `0028_inspection_v2h_h2a_m7_deliverables`** (29 migrations in total):
  - enums `m7_deliverable_type` (8 values) and `m7_deliverable_applicability` (`required`, `not_applicable`);
  - `document_owner_type` gains `m7_document_deliverable`;
  - table `m7_document_deliverables`, unique per M7 phase and type, with a composite foreign key to the M7 phase and dossier.
  - Database checks enforce:
    - the five unconditional letters are always required;
    - a reason exists exactly for a not-applicable decision, which names its author and date;
    - a finalized letter is required and has its document.
- **Rows are created with M7.**
  - New dossiers get them in the M7 opening transaction.
  - An open M7 opened before H2A gets them once, on first DN access or mutation.
  - A closed M7 or a closed dossier never gets rows. There is no backfill.
- **Applicability decisions.**
  - One decision per subject, « intégré au MPM ? ».
  - The Quality Manual decision sets both the acceptance and the approval letter identically.
  - The capability list has its own decision.
  - « Integrated » requires a trimmed reason (1000 characters at most).
  - A subject is frozen once one of its letters is finalized.
- **Upload.**
  - The DN uploads a real, non-empty PDF.
  - Before finalization it can be replaced: the old version stays as trashed history, and an old version cannot come back.
  - Re-sending the same asset is a replay.
- **Finalize.** Validated and returned to the applicant in one step. It requires a required letter with a valid current PDF, on an open dossier and an open M7. After that, replacement, applicability change, generic trash and link/relink are all refused.
- **Who can act.** `dn_agent`, `dn_supervisor` and SU. Finance, the Cellule Inspection, Reception, Assistant DG and applicants are refused (403, or 401 for an applicant on staff routes).
- **What the applicant receives.** `approvalDocuments` on `/api/certificates/by-request`: finalized letters only, with `type`, `label`, `finalizedAt` and `fileUrl`.
- **Letter files.**
  - Only the current version is readable, and only as an intact PDF.
  - DN and SU can read it; the owning applicant can read it once it is returned.
  - There is no M7 stage-role fallback.
  - Download links are revalidated on use.
- **Read-only closure readiness.** Stable blocker codes: `M7_NOT_OPEN`, `M7_PAYMENT_NOT_VALIDATED`, `M7_CERTIFICATE_NOT_ARCHIVED`, `M7_CERTIFICATE_SCAN_INVALID`, `M7_DELIVERABLE_APPLICABILITY_PENDING`, `M7_DELIVERABLE_NOT_FINALIZED`, `M7_DELIVERABLE_FILE_INVALID`.
- **Hook for H2B.** `assertM7DeliverablesMutable` already reads whether an M7 closure circuit exists.

## Automated tests

- **Pure policy tests** (`m7-deliverables.policy.test.ts`): 13.
- **File policy and file context**: the M7 letter matrix, currentness and finalization.
- **Database tests** (`m7-deliverables.db.test.ts`): 23 on real PostgreSQL. They cover:
  - initialization: new M7, existing open M7 (including concurrent first accesses), and closed or completed dossiers;
  - the always-required check;
  - the coupled Quality Manual decision;
  - the capability list;
  - upload, replay and replace;
  - finalization and freeze (including generic trash and relink);
  - readiness and broken files;
  - actors over HTTP;
  - the applicant projection;
  - the file matrix and download-link revalidation;
  - races, using lock barriers: replace vs finalize in both orders, and applicability vs finalize in both orders;
  - the review fixes.
- **K7 matrix.** The three new write routes are registered and refused on rejected, cancelled and completed dossiers.
- **Targeted API run** (H2A, H1 certificates, payments, files, uploads, K7, phase closure, applicant actions, teams, cockpit, M6 gate, oversight):
  - 359/359 before the review fixes;
  - **363/363 after them**.
- **Full API run** after the review fixes: 1437 tests, 1356 passed, 81 failed. The failure set is identical to H1's (SHA-256 `6d3d2f67...57de8d6`): 0 new and none fixed. See `full-api-comparison.json`.
- **Admin**: 659/659. **Portal**: 232/232. No frontend code changed.

## Migration checks

- A fresh database is migrated by every test run (29 migrations).
- `drizzle-kit generate` reports « No schema changes ».
- The migration journal check is OK.

## Review

One independent read-only review found no blocker. Fixed:

- **(major) Certificate scan type.** `markSigned` accepts image scans, but readiness required a PDF. The scan is now checked against its own declared type, with the same owner, address and live-file checks. Covered by a test with a PNG scan, including a corrupted one.
- **(major) Link/relink race.** The SU link/relink conditional update could move a letter claimed in the meantime. It now excludes `m7_document_deliverable`, as it already did for the M6 courrier. Covered by a lock-barrier test.
- **(minor) GET locks.** The DN view of an initialized M7 is now a plain read, and no longer waits on M7 commands. Covered by a test.
- **(minor) File-context owner check.** The lookup now checks that the pinned version belongs to that exact letter row.
- **(nit) Finalize on a closed dossier.** Finalize now applies the closed-dossier rule before its replay. Covered by a test.

Noted, unchanged:

- **Readiness requires `archived` exactly.** This is as specified; H2B gates the invitation.
- **SU and replaced versions.** SU can read replaced versions through the global SU file bypass, as for every other owner.
- **Lock queue order.** The race tests rely on PostgreSQL's first-come lock queue.

## Known limitations

- **No Admin or Portal screens yet.** The API and data are in place.
- **No correction after a letter is returned.** There is no un-finalize.
- **Pre-H2A M7 dossiers already invited.** They are not marked or blocked; H2B owns grandfathering.
- **Who signs the letters (Q4).** Still unresolved. The letters are final PDFs prepared and signed outside AIDN.

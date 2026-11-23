# FORMAL-RECON-4 — DG/DN acceptance corrections

23 November 2026. Baselinef7b15fb8f00cebef5cdbb83b20d1084cf2584a07.
Report: [formal-recon-4](../../docs/technical/formal-recon-4.md).

- Keep one Formal DG circuit (`formal_request_letter` legacy identity). Visible
  label is Demande formelle OMA; primary source is Formulaire
  DN-AIR-R2-3-F-E-010 - Demande d’agrément OMA. Optional letter is distinctly
  labelled Lettre de demande officielle and stays nonblocking.
- `sourceDocuments` projects actual original Form010 and optional letter for
  direct protected viewing/printing in the DG inbox. Source audit/version/asset
  evidence is batched. A DG scan never replaces the printable original; historical
  original letter selection is bounded by the upload audit, not a later scan.
- DG annotated return atomically creates the actual reused DN circuit and a
  separate physical source copy. Existing Assistante DN/SU commands act on
  `formal_request_dn_annotation:<requestId>`; statuses and document owner unchanged.
- Existing DN routes send-to-director/return-annotated are reused. New explicit
  `POST /api/dn-annotation-tasks/:taskId/prepare` creates the missing circuit for
  open historical DG-returned dossiers. GET discovers a virtual task but never
  writes or backfills completion. Closed M4 is inactive/immutable.
- New scheduling requires authentic current DG proof AND actual completed DN
  circuit with physical copied source, distinct returned document and exact
  version/asset audits. Backend `canInviteFormalMeeting` is authoritative.
  Admin shows the DN stage; Portal shows neutral DN processing and receives no
  internal DN file. Existing meetings and later CR/closure/M5 rules are preserved.
- DG return and DN preparation clean up generated copies if the transaction fails,
  including failure at COMMIT. Retry does not duplicate circuits or evidence.
- Migration0021 adds only enum value `formal_request_dn_annotation`, explicitly
  authorized by the user. No new column/table/status/document owner/role or other
  constraint. Enum SQL/snapshot/TypeScript order aligned; no schema drift.
- Full validation: API1131,Admin579,Portal214 =1924 passing tests; workspace
  typecheck/build, targeted ESLint, diff and migration checks pass. Disposable DBs
  only, dropped afterward. No development/staging migration in this task.

Next: apply0021 through the normal test-environment migration process and perform
the focused browser checklist in the report. The existing local demonstration
dossier28 and its untracked seed/PDF artifacts are preserved and excluded from
the dedicated commit. Do not resume FORMAL-V2B3 or push/amend.

# FORMAL-RECON-3 — 23 November 2026

Report: [formal-recon-3](../../docs/technical/formal-recon-3.md).
Baseline51587b6; workshop corrections only, no FORMAL-V2B3.

- Active data model remains eleven fixed document slots, not generic
  DocumentRequirement/DocumentSubmission. `form_dn_air_r2_3_f_e_010` is mandatory;
  official letter optional and preserved. Supporting checklist is nonblocking.
- Existing legacy-named `formal_request_letter` DG circuit is reused once. Its
  source references the actual slot-owned Form010 through explicit audit/version
  provenance; returned DG scan remains independently circuit-owned. File policy
  allows Reception/assistant DG only the exact verified Form010 source asset,
  not other M4 supporting files. Foreign applicant remains404.
- Existing POST `/api/formal-request/requests/:id/documents` uploads Form010.
  `/letter` preserves the optional letter. Existing courier print/return commands
  and formal meeting scheduling require real Form010/source/return evidence.
- Formal report: held authoritative meeting → existing prepared report endpoint
  → existing own-applicant `/api/meetings/:id/signed-report` → supervisor/SU
  `/api/meetings/:id/final-report` `{uploadAssetId}`. Three existing document owners
  use actual meeting ID. Prepared freezes after signature, all freeze after final
  or closed M4. No on-site shortcut added.
- Core readiness requires Form010, verified DG return, authoritative held Formal
  meeting and all three current, linked, nontrashed physical CR documents. No
  100% supporting checklist gate. Generic signed closure closes M4; M5 opening
  retains its existing closed-M4 rule, including historical closed dossiers.
- Open historical submitted Form010 with no source provenance gets
  `gateNeedsResubmission`; applicant explicitly uploads a real replacement through
  the existing document route. Prior versions/letters preserved. No read-time
  adoption, synthetic evidence or backfill. Admin/Portal/cockpit name the correct
  applicant action. Valid submitted/returned gate cannot use the repair exception.
- Migration0020 changes only `meetings_final_cr_coherent` to include Formal held
  +prepared+signed; orientation/preliminary rules unchanged. No table/column/owner
  or other constraint changes. Disposable DB replay only; no environment migration.

Next: review dedicated local commit and execute the report's focused manual
browser retest on a test environment. Do not resume FORMAL-V2B3 or push/amend.

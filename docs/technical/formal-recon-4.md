# FORMAL-RECON-4 — DG/DN circuit acceptance corrections

23 November 2026. Three browser-acceptance corrections, reusing existing
Formal DG and Directeur DN infrastructure. No FORMAL-V2B3 work.

1. **Baseline:** `f7b15fb8f00cebef5cdbb83b20d1084cf2584a07`. Prior untracked
   browser-demo seed/artifacts and dirty reference submodule are outside this
   change and remain preserved. The development demo dossier was not modified.

2. **Sources/cache inspected:** supplied FORMAL-RECON-4 specification and explicit
   enum migration authorization; current-task/manifest, Admin/Portal maps,
   FORMAL-RECON-3 report/workflow notes, B1/B2 safeguards. Actual source:
   courrier task projection/commands/print UI, source evidence/version ownership,
   formal gate/bundle, Directeur DN tasks/routes/copy/return mechanism,
   meeting scheduling, requests cockpit, file context/policy/grants,
   Formal Admin/Portal presentation, shared operational roles, schema/migrations
   and relevant DB/HTTP/UI fixtures/tests.

3. **Previous Formal DG → meeting behavior:** an authentic current Form010 DG
   return unlocked Formal scheduling directly. The DG inbox still used the
   legacy letter identity as its visible label and exposed only one current file.
   The optional original letter could therefore disappear behind Form010 or the
   returned DG scan when printing the packet.

4. **Reused DN circuit:** `dg_circuit_documents` already stores M1 and M3 DN
   origins, with `submitted → in_signature_circuit → pending_review`, a distinct
   physical copy of the returned DG document, and a separately uploaded annotated
   DN return. The existing Assistante DN/SU inbox, send/return commands, statuses,
   protected files and version ownership are extended to the Formal origin.

5. **Labels:** Formal task becomes “Demande formelle OMA”; original mandatory
   source is “Formulaire DN-AIR-R2-3-F-E-010 - Demande d’agrément OMA”. Optional
   source retains “Lettre de demande officielle”. French separators follow the
   existing UI convention. Underlying DG business identity is unchanged.

6. **Reception projection:** `sourceDocuments` lists actual printable originals
   `{kind,label,fileUrl,mimeType}`. Form010 is resolved from its audited current
   slot/source provenance. Both documents open/print directly from the same
   task/detail view; opening a historical original does not confirm a second
   circuit. Originals remain available after the current DG return changes.
   Batch evidence loading has no per-dossier query.

7. **Optional letter:** Form010-only creates no fake letter row. The existing
   letter version/audit identifies its actual source. Historical audits without
   an explicit version ID use the owned original no later than the original
   upload audit and before the Form010 source; a later DG scan is not relabelled
   as the original. Missing optional letter never blocks progression. Other M4
   supporting documents remain nonblocking and retain their existing permissions.

8. **DG circuit changes:** the sole existing `formal_request_letter` DG circuit
   remains. On authentic return, its existing transaction also prepares the real
   Formal DN circuit with its own physical source copy and exact DG version/asset
   provenance. Returned-scan replay reuses that circuit. A failed transaction,
   including failure at COMMIT, removes only its newly generated DN copy and
   leaves the uploaded DG document intact.

9. **Director DN integration:** Formal origin is
   `formal_request_dn_annotation:<requestId>`. Existing
   `/api/dn-annotation-tasks/:taskId/send-to-director` and `/return-annotated`
   commands are reused. An explicit `/prepare` command handles historical
   missing-circuit recovery. All use the existing assistant_dn/SU route guard.
   The inbox shows the Formal source, actual state/evidence, dossier navigation,
   historical preparation action and existing transmission/return actions.

10. **Meeting unlock:** DG return alone is insufficient. Scheduling additionally
    requires the exact current DG proof, a distinct owned/copied DN source,
    a physically present/current/nontrashed DN annotated return, its matching
    returned-version/asset audit and completed DN state. Status-only or stale
    evidence fails. `canInviteFormalMeeting` is computed by the backend. Existing
    appointment negotiation/replanning and authority rules remain unchanged.

11. **Admin:** Formal workspace shows the DG return and a separate DN circuit
    context with protected read/download evidence. It consumes the backend
    invitation capability and names Assistante DN while DN processing is pending.
    Existing DN inbox actions refresh Formal, meetings, requests/phases,
    closure/courrier and DN caches; duplicate clicks are guarded.

12. **Portal:** after DG return and before a meeting exists, a neutral “Traitement
    par la DN” state avoids promising immediate planning. Applicants receive a
    completion flag rather than internal DN circuit files/metadata. Existing
    appointments, prepared/signed/final CR and closed-phase behavior are retained.

13. **Authorization:** Reception/DG roles read the actual Form010 and optional
    letter through existing protected file/grant infrastructure. The optional
    letter already belongs to the same DG circuit; this adds no broad M4 file
    access. Unrelated supporting documents remain denied. New DN assets resolve
    to the existing internal DN stage and remain unavailable to applicants and
    Reception/DG. Foreign upload ownership and unauthorized actors are rejected.

14. **Schema impact:** the existing unique `(entity_type,request_id)` identity
    reserves the M1 and M3 DN rows; reusing either for M4 would overwrite or confuse
    its history. The explicitly authorized enum value provides an independent
    origin within the same reusable DN subsystem. No table, column, status,
    document owner category, other constraint or business role was added.

15. **Migration:** `0021_formal_dn_annotation.sql` contains only
    `ALTER TYPE public.dg_circuit_entity_type ADD VALUE 'formal_request_dn_annotation'`.
    Journal/snapshot and invariant tests verify that scope and matching enum order.
    Existing rows remain compatible. Drizzle drift validation is recorded below.
    The migration was replayed on fresh disposable PostgreSQL only, then dropped;
    it was not applied to development/staging during this correction task.

16. **Historical compatibility:** an open M4 with real DG return but no DN record
    exposes a virtual preparation task; reading creates no circuit or completion.
    Assistante DN/SU explicitly prepares it from the real DG return, then uses
    normal send/annotated-return commands. Closed M4 is inactive and immutable.
    No synthetic completion/backfill. An already-existing authoritative meeting
    retains its CR/closure continuation; the new DN requirement gates new
    scheduling, not a retroactive rewrite of later Formal rules.

17. **Tests:** correct Form010/letter labels, one/two-source printing, original
    preservation after DG return, historical original-versus-DG-scan selection,
    direct/grant file permissions, full DG → DN → meeting lifecycle, explicit
    recovery, read-only discovery, missing/stale/tampered/foreign evidence,
    unauthorized actor, double-click/replay/concurrency, closed M4, generated-copy
    cleanup after deferred COMMIT rejection, schema scope, fixed batch query
    counts, M1/M3 DN workflows, Formal CR/closure/M5 and Portal regressions.

18. **Complete totals:** final observed totals are recorded below. Shared source
    is unchanged; no standalone shared test script is configured. Existing shared
    contracts execute in API tests and shared participates in typecheck/build.

19. **Static/build verification:** full workspace typecheck/build, targeted
    changed/new TS/TSX ESLint, schema drift and Git diff checks are recorded below.
    Existing Vite chunk-size warnings do not affect build success.

20. **Limits:** browser findings originate from the user's acceptance run. This
    implementation does not claim a fresh manual browser replay. The existing
    local demo is preserved; its older guide does not include the new DN step.
    Apply0021 through the normal test-environment migration process before the
    focused browser retest. No dashboard/notification/recevability/M5 redesign.

21. **Focused browser retest:** (a) Form010-only task has the correct source label
    and one printable original; (b) adding the optional letter exposes both real
    originals on that same task, while unrelated supporting files stay denied;
    (c) after DG scan, invitation remains unavailable and the Assistante DN inbox
    shows “Demande formelle - retour DG reçu”; (d) transmit to Directeur DN, upload
    the actual annotated DN return, refresh and verify invitation becomes
    available; (e) replay creates no extra DN circuit; (f) an open historical
    missing DN circuit requires explicit preparation; (g) closed M4 rejects all
    DN mutations; (h) complete Formal CR and signed closure, then verify existing
    M5 opening and Preliminary/DN workflows remain correct.

22. **Delivery:** one dedicated local commit, SHA returned with this report.
    No push or amend. Stop after FORMAL-RECON-4, before FORMAL-V2B3.

## Final verification record

- API: **1131/1131**,226 suites,0failed/skipped/cancelled, full serial test run
  on fresh migrated disposable PostgreSQL. Task database dropped afterward.
- Admin: **579/579**,58 files; Portal: **214/214**,22 files. Both full Vitest
  suites use two workers. Total: **1924 passing tests**.
- `npm run typecheck`: all four workspaces pass.
- `npm run build`: shared/API/Admin/Portal pass; only existing Vite chunk warnings.
- Targeted ESLint: all changed/new task TypeScript/TSX files pass. Prior untracked
  browser-demo seed is not included in this change.
- Git diff check passes. Schema invariant separately passes against a fresh
  migrated disposable database after final enum-order alignment.
- Drizzle generation: no schema changes, nothing to migrate. Initial validation
  detected an enum ordering mismatch; TypeScript was aligned with the append-only
  SQL/snapshot order. No generated replacement migration was retained or applied.
- Fixed query budgets: Formal cockpit41 without a viewer/42 with a viewer;
  DN inbox12 with real historical recovery evidence,24 when CI candidates are
  also projected; DG inbox13. Increasing dossier/candidate count retains those
  fixed budgets. Queries are evidence-group batches, not per-dossier reads.
- Independent review reported two P2 issues (historical original selection and
  generated-copy cleanup at failed COMMIT). Both were reproduced by real DB/file
  tests before their fixes and passed afterward; read-only re-review confirmed
  resolution and found no remaining actionable issue.
- Earlier integration failures came from incomplete source fixtures, conditional
  query-count assumptions, route inventories, a static audit-emitter scan and the
  two reviewed issues. Final green aggregate runs above supersede intermediate
  results. Manual browser acceptance remains a separate next step.

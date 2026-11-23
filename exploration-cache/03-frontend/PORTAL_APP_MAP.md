2026-11-23 FORMAL-RECON-4 update: Reception prints the audited Form010 original and optional letter from one DG task. DG return alone no longer unlocks a new Formal meeting: the reused Director DN circuit must complete with actual annotated evidence. Admin consumes canInviteFormalMeeting; Portal shows neutral DN processing. Historical missing circuits require explicit preparation; closed history/CR/closure/M5 remain unchanged. Authorized0021 adds only the Formal DN origin enum value; disposable verification only. See [DG/DN mapping](../06-workflows/FORMAL_RECON_4_CIRCUIT.md) and docs/technical/formal-recon-4.md. This supersedes earlier DG-return-only scheduling descriptions.

2026-11-23 FORMAL-RECON-3 update: Form010 is the mandatory M4 gate; the official letter is optional. Formal CR now requires DN prepared → owner applicant signed → supervisor/SU final before closure readiness. Generic Phase II signed closure and M5 transition remain. Historical open Form010 without provenance needs explicit real-file resubmission; closed history unchanged. Migration0020 changes one CHECK only. See [workshop mapping](../06-workflows/FORMAL_RECON_3_WORKSHOP.md) and docs/technical/formal-recon-3.md. This supersedes earlier conflicting M4 descriptions.

2026-11-16 FINAL ACCEPTANCE UPDATE (supersedes conflicting 13 November notes): direct second-DG inbox action reuses the existing command; preliminary CR now follows DN prepared → owner applicant signed → supervisor/SU final, with current physical evidence required for open-M3 readiness. Portal offers signing until finalization and protected final signed M3 closure download only to the owner. Two existing SQL CHECKs widened by0019; no new model or FORMAL changes. See docs/technical/prelim-final-acceptance.md for implementation and verification.
# Portal app map

2026-11-13 post-workshop: final `preliminary` meeting report is consultation/
download only, never an applicant signed-return workflow, including stale signed
data. Orientation unchanged; no closure-file permission added. See
[correction mapping](../06-workflows/PRELIM_POST_WORKSHOP_FIXES.md).

M4 audit update (2026-11-11): `FormalPhaseSection.tsx` uses the older fixed-slot
bundle and local progression predicates; it does not have M3's complete external
workflow contract. Closed-M4 meeting capabilities/panels need hardening. See
[FORMAL-V2A](../06-workflows/FORMAL_V2A_AUDIT.md); audit recommendation only.

Source audit: 2026-11-10, PRELIM-V2C. Active source is `apps/portal/src`,
not the reference submodule. See `docs/technical/prelim-v2c.md` for delivery
verification and any remaining limits.

## Routes and dossier composition

`App.tsx` defines routes directly; there is no `lib/routes.ts` in this app.
The authenticated applicant gate also enforces temporary-password replacement.

| Route | Source | Purpose |
| --- | --- | --- |
| `/` | `pages/dashboard/DashboardPage.tsx` | Required actions, next meeting, dossier shortcuts |
| `/dossiers` | `pages/dossiers/DossiersPage.tsx` | Applicant dossier list |
| `/dossiers/:id` | `pages/dossiers/DossierPage.tsx` | Existing dossier detail, including M3 |
| `/demande` | `pages/requests/NewRequestPage.tsx` | Request submission |
| `/reunions` | `pages/meetings/MeetingsPage.tsx` | Applicant meetings registry |
| `/compte` | `pages/account/AccountPage.tsx` | Applicant account |

`DossierPage` finds the dossier in `/api/requests/mine`. Backend phase endpoints
independently enforce applicant ownership. `pages/requests/components/DossierView.tsx`
composes the header, action banner, phase progress, current sections and expandable
closed/interrupted sections. `hooks/useDossierProgress.ts` loads phase bundles.
M3 uses `PreliminaryPhaseSection.tsx`; M4 retains `FormalPhaseSection.tsx`.
`ReadOnlyProvider` carries terminal-dossier and historical-phase restrictions.

## M3 source and reusable UI

- `lib/api/requests.api.ts` and `requests.types.ts`: typed preliminary bundle
  and existing declaration upload command.
- `pages/requests/hooks/usePhaseBundle.ts`: query loading, retry and invalidation.
- `components/request/PhaseSummaryCard.tsx`, `SectionCard.tsx`,
  `MeetingDetails.tsx`, `PhaseLoadError.tsx`: external status and compact cards.
- `components/meetings/MeetingConfirmationPanel.tsx`: existing confirmation and
  alternate-date commands, with backend action permissions.
- `components/meetings/MeetingReportPanel.tsx`: permitted CR documents and signed
  return; final CR and the signed-return boundary are distinct concerns.
- `components/files/FileLink.tsx`, `FileDropzone.tsx`, `lib/uploads.ts`: current
  protected document links and prepared upload assets.
- `components/request/ReadOnlyContext.tsx`: closed dossier/phase context.

M3 stays in the existing dossier. Its compact French sections are orientation,
pre-evaluation declaration, ANAC processing, final preliminary meeting and phase
closure. Do not copy the seven-section Admin workspace into Portal.

## Applicant actions, links and refresh

`hooks/useApplicantActions.ts` consumes the server-ordered
`GET /api/applicant/actions`. Dashboard `ApplicantActionsPanel`, dossier
`ActionBanner`, and phase summaries reuse that external action list.
`lib/actions/selectors.ts` only filters/picks actions; it does not reimplement
internal progression. `lib/actions/copy.ts` supplies French applicant wording.

`actionHref` preserves `/dossiers/:requestId#anchor`:

- `rendez-vous-<meetingId>`: confirmation panel;
- `compte-rendu-<meetingId>`: report panel;
- `declaration`: M3 declaration section.

`lib/useHashScroll.ts` handles a target that mounts after phase data arrives.
Request queries share the `['requests']` prefix, including applicant actions;
meeting queries use `['meetings']`. Mutations refetch those groups instead of
patching workflow state optimistically.

No applicant notification inbox/API module exists in the audited source. The
notifications DB table and existing backend jobs are not a Portal notification
system. Preserve existing dossier/action links; do not add email or a new inbox.

## Contract boundary

Portal reads `GET /api/preliminary-evaluation/by-request/:requestId`, never the
staff `GET /api/preliminary-workflow/requests/:requestId` read model. Actual API
source is `modules/preliminary-evaluation` and `modules/meetings`; there is no
`modules/portal` directory. See `../06-workflows/PRELIM_V2C_PORTAL_WORKFLOW.md`.

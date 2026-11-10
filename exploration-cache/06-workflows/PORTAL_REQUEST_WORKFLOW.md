# Portal request workflow

Active-source audit: 2026-11-10. This map covers applicant navigation and shared
phase behavior. PRELIM-V2C details are in `PRELIM_V2C_PORTAL_WORKFLOW.md`; accepted
Admin orchestration remains documented separately in `PRELIM_V2B_ADMIN_WORKFLOW.md`.

## Navigation and ownership

The applicant follows Dashboard / Mes dossiers -> `/dossiers/:id` -> phase card.
`DossierPage` uses their own request list; API ownership checks are still required
on every bundle and command. `DossierView` places current, historical and interrupted
phases in the existing dossier rather than introducing an independent M3 page.
Closed phases can expand to show their permitted evidence. Terminal dossiers
and historical phases supply read-only context to nested components.

## Phase bundles

`apps/portal/src/pages/requests/hooks/useDossierProgress.ts` coordinates the
existing M3-M7 bundle fetchers. A successful bundle with `phase: null` means the
phase has not opened; an HTTP failure is an error, not an unopened phase.
`usePhaseBundle` keeps prior data during background refetch and exposes retry
for a failed first load. Request/phase/action queries share `queryKeys.requests`.

| Phase | Applicant API | Section |
| --- | --- | --- |
| M3 | `/api/preliminary-evaluation/by-request/:requestId` | `PreliminaryPhaseSection` |
| M4 | `/api/formal-request/by-request/:requestId` | `FormalPhaseSection` |
| M5 | `/api/deep-evaluation/by-request/:requestId` | `DeepEvaluationSection` |
| M6 | `/api/site-inspection/by-request/:requestId` | `SiteInspectionSection` |
| M7 | `/api/certificates/by-request/:requestId` | `CertificatesSection` |

M4-M7 retain their current workflow behavior in PRELIM-V2C. This slice introduces
no Formal, Inspection or Delivery V2 flow and no certificate changes.

## External next action

`GET /api/applicant/actions` supplies applicant-required actions, order and deep
link anchors. `ApplicantActionsPanel` on Dashboard and dossier/phase summaries
consume the same list. Do not replace it with the Admin `nextAction` object.
Existing links use `/dossiers/:requestId#rendez-vous-<id>`,
`#compte-rendu-<id>` and `#declaration` for M3. Actions include confirming a
meeting, returning a permitted signed CR and submitting the declaration.
No action while ANAC processes the dossier is an ordinary external state.

## Writes, documents and closure

Uploads use `lib/uploads.ts` and return `uploadAssetId`; business commands claim
that prepared asset. Protected `FileLink` handles permitted document addresses.
Successful commands invalidate request queries and meeting queries where relevant;
the applicant-action query is refreshed through the request prefix. Complex
phase state is never patched optimistically.

Closure wording follows the exposed `phase.closureInProgress` and phase status.
Do not equate document availability, declaration submission or an internally
ready workflow with official phase closure. Portal does not need internal
readiness flags, blocker codes, staff approvals or circuit evidence.

There is no Portal notification inbox in the audited app. Existing applicant
actions and meeting links remain the navigation mechanism; no notification
architecture or email integration is introduced by this slice.

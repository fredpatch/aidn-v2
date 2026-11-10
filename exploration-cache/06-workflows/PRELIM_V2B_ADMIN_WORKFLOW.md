# PRELIM-V2B — Admin M3 workflow

Inspected: 2026-11-10. Foundations: `docs/technical/team-foundation-1.md`,
`docs/technical/legal-decision-1.md`, `docs/technical/prelim-v2a.md`.
Final delivery and verification belong to `docs/technical/prelim-v2b.md`.

## Server authority

`apps/api/src/modules/preliminary-workflow/` owns artifact loading, workflow
derivation, guards, commands, and the internal view. The primary endpoint is
`GET /api/preliminary-workflow/requests/:requestId`; it reads an artifact snapshot.
There is no frontend persisted progression state.

| Backend workflowStage | Business presentation |
| --- | --- |
| `opening` | Ouverture de la phase |
| `orientation`, `orientation_report` | Réunion d’orientation / compte rendu |
| `pre_evaluation` | Pré-évaluation |
| `first_dg` | Premier circuit DG |
| `director_dn` | Annotation Directeur DN |
| `proposal` | Proposition d’équipe |
| `ci_validation` | Consultation CI |
| `second_dg` | Second circuit DG |
| `legal_decision` | Decision juridique |
| `final_team` | Équipe officielle |
| `preliminary_meeting` | Réunion préliminaire finale |
| `closure` | Clôture de la phase |
| `closed` | Phase clôturée / lecture seule |

`nextAction.key` identifies the expected operation; its label and owner come from
the backend. Controls use the separate server `capabilities` and role authority.
Owner labels include Chef de service, Assistante DN, Réception /
Assistant DG, Postulant, and Assistante DJ. Show the owner without internal IDs.
Use the app's action-owner helper together with server domain capabilities.

## Commands consumed

All paths below are relative to `/api/preliminary-workflow`.

| Command | Authority | Evidence |
| --- | --- | --- |
| `POST /meetings/:meetingId/final-report` | `dn_supervisor`, `SU` | Prepared `uploadAssetId` |
| `POST /requests/:requestId/proposal-document` | `dn_supervisor`, `SU` | Prepared `uploadAssetId` |
| `POST /requests/:requestId/ci-validation` | `dn_supervisor`, `SU` | Current structured proposal and document |
| `POST /requests/:requestId/send-proposal-to-dg` | `assistant_dn`, `SU` | Backend copies CI-validated document; no new file |
| `POST /requests/:requestId/ensure-director-dn-circuit` | `assistant_dn`, `SU` | Historical recovery only when backend permits |

The role list describes HTTP authority, not sufficient availability: backend
capabilities and the current state also govern controls. Existing meeting,
declaration, proposal, officialization, and closure clients retain their commands.
No new CI role or legal upload flow is introduced.

## Seven business sections

1. **Orientation**: show date, location, status and applicant confirmation.
   Prepared CR, signed applicant return, and final CR are separate evidence.
   Final CR is the authoritative internal result. On-site signature may permit
   final upload without either preceding copy. After finalization, existing
   prepared/signed-report mutations are frozen by backend policy.
2. **Pré-évaluation**: show available/submitted lifecycle and authorized form
   publication. Orientation held + final report is enforced by the server.
3. **Circuit DG / Directeur DN**: show first DG return and DN annotation
   separately. DN recovery is a specific historical command, not a repair button.
4. **Proposition & consultation CI**: show proposed members/number, current
   internal document and CI record. Structured edits invalidate a previously
   linked proposal document. Require redeposit when the backend says it is
   invalid. CI confirmation summarizes members, number and current evidence;
   validation freezes all three. There is no undo command.
5. **Second circuit DG & Decision juridique**: Assistante DN sends the validated
   proposal without choosing another file. Legal status/download is read-only
   here; `assistant_dj`/SU upload in the dedicated workspace.
6. **Équipe officielle**: preserve the initial proposal and separately show the
   official team and validated approval number. Supervisor/SU explicitly use
   the LEGAL-DECISION-1 finalization command; proposed defaults remain editable
   to match the Decision. Certificate behavior is outside this slice.
7. **Réunion préliminaire & clôture**: show the final meeting distinctly from
   orientation. The server authorizes scheduling after legal/team/number evidence.
   Confirmation remains with the postulant. Show current attempts prominently;
   previous attempts remain historical. Closure courrier remains separate.

## Readiness and closed dossiers

The contract exposes `readiness: { ready, blockerCode, blockerMessage }`, not
thirteen individual flags. Render its result and French blocker directly.
The thirteen underlying conditions remain backend-owned. Do not recompute
them from document URLs or statuses in React. `no_show` and `file_cancelled`
are not held; a rescheduled attempt is not the current active meeting.

Full readiness allows closure preparation, not automatic closure. Only the
existing signed-return closure courrier workflow closes M3. Closed M3/dossiers
are read/download only: no recovery, proposal/CI mutation, meeting changes or
legal changes. Capabilities express this restriction.

## Refresh and contract extension

Workflow-changing commands refetch/invalidate the workflow query and affected
dossier/phase, team, meeting, legal or document queries through existing query
keys. Avoid optimistic workflow patching. Keep loading, error and command failure
messages in French and retain the previous usable read state where appropriate.

PRELIM-V2B exposed a concrete view-contract gap: the earlier view did not return
readiness and domain capabilities needed by the UI.
The integration extends that view and its evidence projection (member display
data and circuit file addresses), without adding migrations, progression rules,
new backend role permissions, or changing closure semantics. Document availability
uses current linked, non-orphaned, physically present assets; CI capabilities
also respect existing member eligibility. The M3 meeting registry is documentary
and links to the operational workspace; other phases retain their controls.
Consult final source and
`docs/technical/prelim-v2b.md` for the delivered field names and verification.

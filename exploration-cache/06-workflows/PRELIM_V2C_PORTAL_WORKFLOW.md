# PRELIM-V2C — Portal M3 workflow

Session: 2026-11-10. Scope: applicant-facing integration of accepted PRELIM-V2A
orchestration after PRELIM-V2B Admin integration. Implementation verification is
recorded in `docs/technical/prelim-v2c.md`; do not infer successful checks from
this cache map.

## Existing projection audit and correction

The existing endpoint is
`GET /api/preliminary-evaluation/by-request/:requestId`. Its controller enforces
applicant ownership. `preliminary-evaluation.service.ts` already exposed an
orientation meeting, a final preliminary meeting, evaluation/form evidence and
external closure progress. `meeting` is the compatibility alias of `orientation`.
Existing `toBundleMeeting`/`toApplicantMeetingView` whitelist meeting fields and
provide confirmation permissions, alternate proposal, invitation availability,
prepared/signed/final CR evidence and `canSubmitSignedReport`.

Audit found a contract defect: the applicant preliminary bundle also returned
the internal declaration DG `circuit`, including its document address. Removing
that field at the API boundary is necessary; hiding it only in React is insufficient.
Staff retain their existing circuit/workflow response. Portal never consumes
the Admin preliminary-workflow endpoint.

The direct `GET /api/preliminary-evaluation/:phaseId` now verifies applicant
ownership as well: an unrelated applicant receives 404. Staff reads are unchanged.

The corrected applicant contract is an explicit external projection:

| Field | Meaning |
| --- | --- |
| `phase` | External id/status/opened/closed dates and `closureInProgress` |
| `meeting` | Compatibility alias of orientation |
| `orientation` | Current orientation meeting and permitted evidence/actions |
| `preliminaryMeeting` | Distinct current final preliminary meeting |
| `evaluation` | Available template, availability/deadline, submitted declaration evidence |
| `canSubmitDeclaration` | Backend-derived applicant submission availability |
| `meetingHistory.orientation` | Compact historical orientation metadata |
| `meetingHistory.preliminary` | Compact historical final-meeting metadata |

Historical entries carry meeting identity, date, place and status; they do not
carry mutation actions, report documents, internal actors or negotiation notes.
Current meetings remain prominent; replaced/cancelled/missed attempts remain
compact and read-only. Backend submission availability reuses existing policy
and command guards, not a new Portal progression rule.

## Applicant presentation

Five compact French cards stay in the existing `/dossiers/:id` experience:

1. **Réunion d’orientation**: date/time, place, status, confirmation and allowed
   negotiation actions; prepared/signed/final CR are separately named.
2. **Déclaration de pré-évaluation**: available form, supplied deadline,
   capability-controlled prepared-asset submission and submitted evidence.
3. **Traitement par l’ANAC**: neutral external progress after declaration,
   with no actor list, approval chain or estimated completion date.
4. **Réunion préliminaire finale**: distinct meeting, with existing permitted
   confirmation/alternate-date controls and no signed-report return.
5. **Clôture de la phase**: external closure in progress or officially closed.

The summary translates only exposed external state/capabilities into French.
It does not expose internal stages or derive readiness from meeting/form dates.
Cancellation and absence are not completed meetings. On-site orientation
signature may provide a final CR without any applicant signed-return action.

## Action and evidence boundaries

- Confirmation and alternate-date controls each require the corresponding
  backend action; one permission never implies the other.
- Signed return requires explicit `canSubmitSignedReport`; it does not apply to
  the final preliminary meeting or closed M3. Existing Formal M4 remains intact.
- Declaration submission requires explicit `canSubmitDeclaration`; availability
  dates alone are not upload authority.
- Closed M3 and terminal dossiers are read/download only, including nested
  shared panels. Permitted documents remain available.
- Closure follows external status, not internal readiness. No new closure
  document is invented where the existing Portal projection does not supply one.

## Information excluded from applicant JSON and UI

No proposal members/ids/document/approval number, CI actor/date, Director DN
annotation, second DG evidence, legal task/Decision, final internal team,
Admin `nextAction`, readiness blocker, or internal workflow response. The
applicant serialized HTTP projection must be tested with internal evidence
present so that field absence is proven at the transport boundary.

## Shared infrastructure and compatibility

Reuse `PhaseSummaryCard`, `SectionCard`, `MeetingDetails`,
`MeetingConfirmationPanel`, `MeetingReportPanel`, `FileLink`, `FileDropzone`,
`usePhaseBundle`, React Query keys, protected uploads and read-only context.
Mutations refetch requests/actions and meetings as applicable; no optimistic
workflow update. Preserve `#rendez-vous-<id>`, `#compte-rendu-<id>` and
`#declaration` action deep links. Dashboard next actions remain server-supplied
applicant actions. No new notification system, Outlook automation, storage
architecture, CI role or later-phase V2 behavior belongs to this slice.

## Verification handoff

Required delivery checks: full Portal tests, typecheck/build, targeted ESLint,
diff check; because the API projection changes, authenticated HTTP security
regression, full serial API DB suite, API typecheck/build. Exact results are
pending the root implementation run; the technical delivery report owns them.
Browser/mobile replay is a separate check and must not be claimed from jsdom.

# M6-EXT-04D — Finance isolation and API projections

2026-12-29. Feature branch `feat/m6-ext-04a-backend-foundation`, based on
`c6a80b458b25186b0737e80c2b14fe488f87e745` (04C).

## Read model contract

`GET /site-inspection/by-request/:requestId` adds `managementMode` for an
existing M6 phase. The mode is determined exclusively by the persisted
`inspection_external_tracking` relationship. The empty bundle and existing
internal payment, planning, execution and result shapes stay compatible.

An external bundle returns `payment`, `siteVisit` and `inspection` as null.
It omits the internal plan, result and execution blocks. `externalTracking`
contains the confirmed timestamp, closure state (`not_started`, `submitted`,
`in_signature_circuit`, `cancelled`, `closed`, `anomaly`) and trusted official
closure indicator. DN/SU and DG circuit readers receive the authoritative
`confirmationId`, external reference, declared completion date, current
proven closure and cancelled-attempt history. Only users with effective
confirmation authority receive the confirmation actor and note. History
contains lifecycle metadata; document links are exposed for the proven
current circuit. Finance and oversight readers receive monitoring data only.

Staff `capabilities` adds `canConfirmExternalCompletion`,
`canRevokeExternalCompletion`, `canDeposit`, `canSendToDg`,
`canRecordSignedReturn`, `canCancel` and `canOpenM7`. Operational capabilities
are false in the external administrative view. Roles and final dossier-team
membership are re-read. The view shares the mutation authority predicates,
deposit evidence restriction and closure provenance checks. Missing or
inconsistent evidence fails closed. Commands continue to revalidate in their
transactions; a capability does not reserve a transition or a file.

Applicant ownership is checked on the existing route. The applicant receives
only phase monitoring, the safe confirmation timestamp and closure state, and
the trusted signed closure PDF through `closureCourrier`. No internal note,
actor, audit ID, circuit ID, draft, or administrative capability is returned.
The file authorization path rechecks signed external M6 provenance and exact
dossier ownership, including on grant use. Operational residue is excluded
from the external file context, applicant action rows and applicant meeting
lists, meeting details and invitations. Generic external closure reads and
staff file access also re-read the current staff account and roles.

## Operational lists

The correlated external-mode predicate in `external-tracking.ts` is reused in
the Finance queue, pending-payment dashboard counts/actions, current analytical
payment blockers and inspection follow-ups, applicant action
facts, operational meeting queues and internal inspection queues. It also excludes inconsistent external
payment rows. The Demandes cockpit consumes the same batched phase marker and
offers neutral administrative monitoring instead of internal inspection work.
The read-only internal inspection oversight list excludes external phases;
existing CI access to historical internal dossiers is preserved. External
dossier drill-down for an otherwise authorized CI reader is monitoring-only.

There is no per-dossier PDF validation in these list queries. The individual
bundle and file access may perform physical PDF checks, with command-time
checks remaining authoritative. Historical Finance analytical events and audit
data are retained. No migration, data conversion, activation, frontend work or
deployment is part of 04D. Proceed to 05 only after explicit acceptance.

## Verification

The final disposable PostgreSQL API run completed 1,532 tests (1,451 passed,
81 failed, zero skipped or cancelled, 289 suites). Comparison by test file
and test title against 04C found all 81 historical identities unchanged and
no additional failures. The four new 04D cases passed, together with all
14 prior external-completion cases. API-wide ESLint, typecheck and build
passed after the final code changes. Migration journal and Drizzle replay
checks both confirmed 30 SQL files and no schema drift.

# LEGAL-DECISION-1

This foundation adds a proposal-linked official Decision and the first production
command allowed to finalize a dossier team. It extends TEAM-FOUNDATION-1 without
implementing the preceding CI/DG workflow or changing phase readiness.

## Role and workspace

`assistant_dj` is the only added role, labeled **Assistante DJ**, with functional
group **Direction Juridique**. It is present in the PostgreSQL enum and shared
role catalog, so existing user-management selection and API validation use it.
A pure DJ user lands at `/circuit-direction-juridique`; existing overlapping-role
precedence is preserved. Navigation and URL guards expose only the legal space
to that role. It gains no DN, Finance, CI, Reception, DG or Pilotage permission.

The workspace is available to DJ/SU. It lists request reference, organisation,
proposed number, proposed members, transmission date and legal status. Awaiting
tasks offer **Téléverser la Decision**; uploaded tasks show **Decision téléversée**
and authorized view/download controls. Closed dossiers remain read-only. No
opening/transmission action or fabricated source document is offered.

## Domain and task-opening boundary

`legal_decision_tasks` stores request/proposal IDs, `awaiting_decision` or
`decision_uploaded`, opening actor/time, official document address and upload
actor/time, plus creation/update times. Each request has at most one task. A
composite FK to `(proposal.id, proposal.request_id)` prevents cross-dossier
associations; request/proposal deletion cascades to the task. A check constraint
keeps upload status, address, actor and time consistent.

`openLegalDecisionTask({ requestId, proposalId, actorUserId })` is internal only.
It checks the existing open request, open M3, matching proposal, no final team
and no existing task. The future Preliminary V2 caller MUST validate CI and the
second DG return before invoking it. No production HTTP route calls it.

Opening freezes proposal edits. This prevents a mutable proposal from changing
the meaning of the task and its Decision. Task commands never update the
proposal reference, and finalization preserves the original proposal/members
and proposed number.

## API and authorization

| Endpoint | Roles |
| --- | --- |
| `GET /api/legal-decisions` | `assistant_dj`, `SU` |
| `GET /api/legal-decisions/requests/:requestId` | `assistant_dj`, `assistant_dn`, `dn_agent`, `dn_supervisor`, `SU` |
| `POST /api/legal-decisions/:taskId/decision` | `assistant_dj`, `SU` |
| `POST /api/requests/:requestId/team/finalize` | `dn_supervisor`, `SU` |

The upload accepts `{ uploadAssetId }`. The existing upload pipeline derives
address/type/uploader from the server-owned asset, checks ownership and physical
file presence, claims the asset in the transaction, creates its current version
and links owner `legal_decision` to the task. V1 permits one official upload;
duplicates are refused. Upload never creates a final team.

Finalization takes explicit `{ memberIds, approvalNumber }`. It locks request,
M3, proposal and task, verifies the uploaded Decision's matching asset/current
version and physical presence, checks no existing team, and validates the final
members. It atomically creates team/members and both finalization audits.
Concurrent finalization creates exactly one team. Failed writes/audits roll back.

Shared membership validation accepts only active DN agents/supervisors; SU alone
is not assignable. Nonempty, distinct positive IDs and a trimmed number of
1-100 characters are required. There is no numbering-format or global uniqueness
rule. Final members and number may differ from the proposal. The validated
number lives in `dossier_teams.approval_number`, not in the proposal.

## Evidence and files

Legal Decisions are staff-only, including for their own applicant. File grants
and direct access use the existing resolver/policy: DJ, assistant DN, DN agent,
DN supervisor and SU may read; Reception, assistant DG, Finance and CI may not.
Unrelated owner types retain their existing permissions. Documents relocate to
the existing M3 dossier tree under `legal-decisions`, using stable file addresses.
Audit details contain business IDs/values only, never filesystem paths.

The owner is integrated into file-address reference discovery and dev reset
cleanup. Demo cleanup deletes legal document versions and asset records before
task IDs disappear; task/header rows cascade with request cleanup. The existing
whole-database reset needs no special ordering.

## Preliminary integration and audits

The card distinguishes working proposal, pending/available legal Decision, and
**Équipe affectée au dossier / Numéro d’agrément validé**. After upload only
supervisor/SU can open the finalization dialog. It preloads proposal values but
requires an explicit selection/save according to the Decision. Agents remain
read-only. The initial proposal remains visible separately as history.

Four dossier/actor-linked audits use the central French activity catalog:

| Audit | Label |
| --- | --- |
| `LEGAL_DECISION_TASK_OPENED` | Dossier transmis pour Decision juridique |
| `LEGAL_DECISION_UPLOADED` | Decision juridique téléversée |
| `DOSSIER_TEAM_FINALIZED` | Équipe du dossier officialisée |
| `APPROVAL_NUMBER_VALIDATED` | Numéro d’agrément validé |

Finalization audits include proposal/task/request IDs, selected member IDs and
validated number. They share their transaction timestamp.

## Migration and compatibility

Migration `0014_legal_decision_1.sql` adds the role, legal document owner/status,
task table and its indexes/FKs/check. It adds the composite proposal index before
the referencing FK; Drizzle initially generated these two in the wrong order,
which fresh-database replay detected. Snapshot and journal match the schema.

Requests/request types and certificate storage are unchanged. Delivery still
edits and generates from `certificates.approvalReferenceNumber`; its eventual
reconciliation with the validated dossier number remains Delivery V2 work.
Existing TEAM/certificate regression tests are retained.

## Explicit exclusions

- CI validation workflow: none
- second DG circuit implementation: none
- Preliminary V2 orchestration: none
- Assistante DN post-Decision transmission: none
- Portal changes: none
- certificate approval-number migration: none

Cockpit/next-action routing is unchanged. M3 opening/readiness/closure courrier,
meetings, pre-evaluation, existing DG/DN circuits, M4/M5, Finance, Inspection and
Delivery retain their existing workflow behavior.

## Verification and review

- API full suite, serially against migrated disposable local PostgreSQL:
  **976/976**, zero skips (baseline 950; 26 added cases).
- Targeted legal/team/role/file/activity/closed-dossier regression set:
  **188/188** on the final test fixtures.
- Admin full suite: **513/513** (baseline 496; 17 added cases), including the
  real App landing/URL permission checks for the new role.
- Shared/API/admin typechecks and full shared/API/admin/portal build: passed.
- Targeted ESLint and normal repository `git diff --check`: passed.
- Fresh-database migration applied successfully. Committed-state check:
  15 SQL files / 15 journal entries. Replayability generation: 15 before/after,
  no schema drift.
- Portal source remains untouched; Portal tests were not rerun.

DB coverage includes internal opening refusals, cross-request FK rejection,
proposal freeze, one official upload/version/asset link, missing evidence,
explicit final/proposed divergence, current eligibility, repeated/concurrent
finalization, last-audit failure rollback and file visibility. Real HTTP tests
exercise DJ/SU uploads and supervisor/SU finalization through attachment
preparation, in addition to role refusal and no-public-opening tests.

Independent review of schema, transactions, evidence, permissions, file access,
cleanup and Admin integration reported no findings. The first fresh migration
run caught the generated index/FK ordering issue described above; the corrected
SQL and all integrity checks passed. A missing field in a test token was fixed
before final typecheck/build validation. Existing React Router test warnings and
Vite bundle-size advisories remain; no new failing check remains.

Only a task-specific disposable local DB was created/migrated for validation;
no existing development or staging database was migrated/reset. Its files and
database are cleaned after verification. Delivery consists of one local commit,
without amending prior commits or pushing.

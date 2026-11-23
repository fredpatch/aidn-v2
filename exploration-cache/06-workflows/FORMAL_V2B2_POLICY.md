2026-11-23 FORMAL-RECON-3 update: Form010 is the mandatory M4 gate; the official letter is optional. Formal CR now requires DN prepared → owner applicant signed → supervisor/SU final before closure readiness. Generic Phase II signed closure and M5 transition remain. Historical open Form010 without provenance needs explicit real-file resubmission; closed history unchanged. Migration0020 changes one CHECK only. See [workshop mapping](../06-workflows/FORMAL_RECON_3_WORKSHOP.md) and docs/technical/formal-recon-3.md. This supersedes earlier conflicting M4 descriptions.

# FORMAL-V2B2 — meeting authority and closure policy

2026-11-11. Accepted B1 baseline1e0bf59; user explicitly approved the limited
cancellation migration after the preflight stop. Full23-point report:
[`docs/technical/formal-v2b2.md`](../../docs/technical/formal-v2b2.md).

Current M4 core: verified returned formal courrier → one authoritative attempt →
confirmed/negotiated appointment held → closure draft freezes M4 → signed closure
return revalidates core under locks and closes. Missing supporting slots never
block this core sequence. The eleven slots and document/version store remain.

Meeting scheduled is active regardless confirmation. Failed/held outcomes remain
historical; no-show allows explicit replacement, file_cancelled still rejects
dossier. Dates do not determine authority. Ambiguous historical attempts require
staff decision covering exact IDs; old superseded IDs cannot mutate. Pure kernel
is shared with diagnostics, without an application DB singleton in inventory.

New APIs, existing roles only:

- POST `/api/meetings/:id/recover-formal-authority` `{reason}`, DN agent/supervisor/SU.
- POST `/api/phase-closures/:id/cancel` `{reason}`, DN supervisor/SU, unsigned M4 only.
- POST `/api/deep-evaluation/evaluations/:evaluationId/submit` `{uploadAssetId}`,
  own applicant, M4 closed/M5 open, first missing-slot submission.

Cancellation preserves draft/version/date/audit, releases freeze and permits new
attempt ID. Late signed return on cancelled ID refuses. Completed closure cannot
be cancelled. Same operation retries are idempotent. Active reads/queues ignore
cancelled attempts while staff history/file authorization remains intact.

M5 all verdicts require submitted current linked physical evidence. Corrections
remain separate from first upload. SlotURL/date preserve original submission;
Formal read pairs currentURL/date and exposes original fields separately. Locks:
request → M4 → M5 when relevant → artifact → asset/version.

Backend applicant actions omit frozen/closed/stale M4 and keep checklist parallel.
Cockpit core work outranks pieces; loaded in batches: applicant10 SQL, populated
cockpit31/32 with viewer, fixed across dossier counts. No full B3 read endpoint or
new frontend integration. No live data repair, invented evidence or reopened history.

Approved migrations0017 enum commit then0018 cancelled-aware closure index/check,
with matching snapshots. No meeting constraint/table/column. Tested only on new
disposable DBs. Generator reports no schema drift. Deployment requires coordinated
contract/API rollout; no automatic deployment/push in this task.

Verified API1067/1067,221 suites,zero skips; Admin529/529,Portal201/201; all
typechecks/builds, targeted ESLint/diff pass. No browser replay claim. Next B3 only
when separately requested. Old B1/audit notes below other cache paths are history.

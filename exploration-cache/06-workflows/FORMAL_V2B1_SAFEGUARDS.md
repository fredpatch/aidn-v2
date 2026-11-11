# FORMAL-V2B1 — evidence and closed-phase safeguards

> Subsequent [B2 policy](FORMAL_V2B2_POLICY.md) now implements the interacting
> meeting/closure/checklist rules deferred below. This B1 page is its baseline.

2026-11-11. Report and exact verification:
[`docs/technical/formal-v2b1.md`](../../docs/technical/formal-v2b1.md).
Accepted audit: FORMAL-V2A, baseline `b06fddc`.

Verified API1029/1029, 218 suites, zero skips; API typecheck/build, targeted
ESLint and diff check pass. Independent final review found no material issue.
Disposable DBs removed. No frontend source or browser validation in this slice.

- Old formal letter mark-signed / mark-pending-review URLs refuse410 with no
  status/version/audit write. Auth/roles remain; physical courrier print/scan is
  authoritative. Historical analytics actions remain counted as legacy.
- `formal-phase-guard.ts` locks request UPDATE → M4 phase UPDATE, then commands
  lock artifact → asset/version. Shared meeting lock protects negotiation,
  outcome, replan and reports on closed M4 even when the dossier proceeds later.
- M4 closure participates in the same lock order; no freeze or readiness policy
  redesign. Supporting uploads lock phase before linking evidence. Proven already
  committed same-asset deposit replay is preserved; new closed-phase evidence fails.
- `formal-letter-evidence.ts` verifies own current linked physical returned file,
  distinct superseded original, circuit marker and exact documentary return audit.
  New audit has version/asset IDs; provable historical transaction timestamp audit
  is accepted. App/DB clock skew does not invalidate version ordering.
- M4 opening creates phase + canonical eleven slots + audit atomically; no repair
  of existing partial initialization. Canonical tuple/SQL enum values unchanged.
- Numeric legacy owner fallback is removed where provenance cannot be proven.
  Modern versions remain, ambiguous evidence omitted with compatibility recovery
  flag. Files, historical versions and permissions are preserved.
- Diagnostic `scripts/inspect-formal-anomalies.ts` requires explicit DATABASE_URL,
  uses READ ONLY repeatable-read, always rolls back, emits human-review JSON without
  paths. Six issue classes, no repair/audit/backfill. Disposable anomalous fixture
  yields all six findings without changes; no live inventory was run.

Stable refusals: FORMAL_PHASE_NOT_OPEN409, FORMAL_RETURN_EVIDENCE_REQUIRED409,
FORMAL_LETTER_RETURN_WORKFLOW_REQUIRED410, with French wording.

Not delivered: F3 meeting reconciliation, F5 final readiness/freeze, F4 held-only
policy or nonblocking checklist closure (B2); workflow read model and frontend
integration (B3/C/D); generic legacy requirements/submissions. M4 still has eleven
fixed missing/submitted slots. No migration, new endpoint/provenance column,
active-meeting constraint, frontend source change, push or amend.

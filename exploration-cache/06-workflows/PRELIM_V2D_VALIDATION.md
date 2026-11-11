# PRELIM-V2D — Runtime validation

Executed 2026-11-11 after accepted V2A/B/C. Authoritative report:
`docs/technical/prelim-v2d.md`; safe evidence and five screenshots:
`docs/qa/prelim-v2d/`.

Chrome157 + Node24, real API/Admin/Portal, disposable PostgreSQL. Main26steps
through signed closure, normal/on-site orientation, failed meeting history,
proposal invalidation, CI freeze, DG/legal rollback and successful retry,
divergent official team, final meeting replacement, readiness versus closure.
Seven staff role types and applicant authenticated; file/route/action matrix
recorded. Portal390x844 and Admin1366x900 inspected.

Observed corrections only:

- Existing `PRELIMINARY_NOT_OPEN` refusal now maps to409, not500.
- Portal deep links mount and open their closed-phase target, preserve held
  meeting anchors and target historical attempts without adding actions.
- Shared hash handling also supports standalone cards without a router.

No business rule/schema/role/file policy changes. Historical DG first-circuit
applicant visibility is intentionally preserved; DN/CI/secondDG/legal/closure
evidence stays outside applicant permissions/projection as previously defined.

Full checks: Admin529/529, Portal201/201, API994/994, zero skipped; all affected
typechecks/builds, targeted ESLint and diff check pass. Independent review clean.
Task services stopped and both test DBs removed. Functional completion supported
for the requested M3 scope and tested browser; no deployment or email automation.

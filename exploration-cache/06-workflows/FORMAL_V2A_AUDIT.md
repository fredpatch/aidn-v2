# FORMAL-V2A — active M4 audit

> Subsequent delivery: [FORMAL-V2B1 safeguards](FORMAL_V2B1_SAFEGUARDS.md).
> This page preserves the accepted audit baseline; its defects are not all still
> present after B1. B2/B3 rules and UI remain deferred.

2026-11-11. Authoritative thirty-point report:
[`docs/technical/formal-v2a-audit.md`](../../docs/technical/formal-v2a-audit.md).
Audit only; no production changes, migrations or V2B implementation.

Active source: `apps/api/src/modules/formal-request/`, `courrier-tasks/`,
`meetings/`, `phase-closure/`, `deep-evaluation/`, shared schema and applicant
actions; Admin `pages/phases/formal/` / `FormalPhasePage.tsx`; Portal
`pages/requests/components/FormalPhaseSection.tsx`.

Active M4 has eleven fixed missing/submitted slots and a distinct formal courrier.
OMA-FORMAL-1..8 summaries are legacy Mongoose reference history, not active generic
requirements/submissions/review/correction capability. OMA-FORMAL-0 was not located.
M5 provides later document evaluation/corrected uploads; keep this boundary clear.

Current core sequence: closed M3 → open M4 → formal letter → physical DG return
→ formal meeting → generic closure draft/circuit → signed return closes M4
atomically → M5 may open. Supporting pieces do not block DG/scheduling, but old
closure readiness still demands them. Absence currently satisfies the resolved
meeting guard; no distinct recevability document or required CR exists.

Selected Option C is bounded: status-only legacy DG shortcuts, writable closed-M4
meetings, multiple active formal meetings and readiness invalidation before final
closure require command hardening. A read model alone cannot repair these paths.
Reuse physical circuits, negotiation/history, versions and generic closure; no
M3 CI/team/legal workflow or persisted new stage column.

Target separates supporting follow-up from core gates, derives server action and
capabilities, verifies returned evidence, serializes one authoritative meeting,
protects closed phases, and revalidates/fixes closure races. External projection
must use applicant vocabulary and explicit read-only capabilities. Preserve the
staff-only closure-file rule. Old statuses alone never justify fabricated evidence.

The numeric legacy letter-owner fallback is only a heuristic: validate dossier
provenance before projecting another owner chain. Removing the old checklist
closure gate also requires continued missing-file follow-up and guards against
validating M5's seeded but fileless evaluations. Supporting uploads must serialize
with closure; a slot lock alone does not protect phase immutability.

Roadmap: V2B1 evidence/immutability → V2B2 meeting/closure → V2B3 compact contract
→ V2C Admin → V2D Portal → V2E real multi-role validation. Next recommendation:
V2B1 only, separately commissioned. Do not resume old push instructions.

Fresh focused verification: Admin38, Portal33, API114 passed; API zero skips on a
new migrated disposable PostgreSQL DB with parameters and required system user1.
First API attempt exposed the missing system-user fixture; rerun passed. Both
temporary databases removed. No fresh full-suite/build/browser claim.

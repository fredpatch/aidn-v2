2026-11-23 FORMAL-RECON-4 update: Reception prints the audited Form010 original and optional letter from one DG task. DG return alone no longer unlocks a new Formal meeting: the reused Director DN circuit must complete with actual annotated evidence. Admin consumes canInviteFormalMeeting; Portal shows neutral DN processing. Historical missing circuits require explicit preparation; closed history/CR/closure/M5 remain unchanged. Authorized0021 adds only the Formal DN origin enum value; disposable verification only. See [DG/DN mapping](../06-workflows/FORMAL_RECON_4_CIRCUIT.md) and docs/technical/formal-recon-4.md. This supersedes earlier DG-return-only scheduling descriptions.

2026-11-23 FORMAL-RECON-3 update: Form010 is the mandatory M4 gate; the official letter is optional. Formal CR now requires DN prepared → owner applicant signed → supervisor/SU final before closure readiness. Generic Phase II signed closure and M5 transition remain. Historical open Form010 without provenance needs explicit real-file resubmission; closed history unchanged. Migration0020 changes one CHECK only. See [workshop mapping](../06-workflows/FORMAL_RECON_3_WORKSHOP.md) and docs/technical/formal-recon-3.md. This supersedes earlier conflicting M4 descriptions.

2026-11-16 FINAL ACCEPTANCE UPDATE (supersedes conflicting 13 November notes): direct second-DG inbox action reuses the existing command; preliminary CR now follows DN prepared → owner applicant signed → supervisor/SU final, with current physical evidence required for open-M3 readiness. Portal offers signing until finalization and protected final signed M3 closure download only to the owner. Two existing SQL CHECKs widened by0019; no new model or FORMAL changes. See docs/technical/prelim-final-acceptance.md for implementation and verification.
# Admin application map — PRELIM-V2B

2026-11-13 post-workshop: supervisor-only opening affordance; published form
state/date; final preliminary DN report upload/replace; M3 closed prepared/signed
closure links. Assistante DN second-DG tasks appear in existing default queue.
See [correction mapping](../06-workflows/PRELIM_POST_WORKSHOP_FIXES.md).

M4 audit update (2026-11-11): `FormalPhasePage.tsx` and `pages/phases/formal/`
still reconstruct Formal progression locally. Backend-driven M3 claims below
must not be generalized to M4. See
[FORMAL-V2A](../06-workflows/FORMAL_V2A_AUDIT.md); recommendation only, no UI changes.

Source inspection: 2026-11-10. This map describes the active repository, not
`exploration-cache/reference/sicot-monorepo` (the existing reference submodule).

## Entry points

| Surface | Active source |
| --- | --- |
| Routing and role gates | `apps/admin/src/App.tsx` |
| Demandes cockpit / dossier reading pane | `apps/admin/src/pages/requests/` |
| M3 route | `/demandes/:requestId/phase-preliminaire` |
| M3 operational page | `apps/admin/src/pages/phases/PreliminaryPhasePage.tsx` |
| M3 components and hooks | `apps/admin/src/pages/phases/preliminary/` |
| Workflow frame / dossier closed context | `apps/admin/src/pages/phases/components/WorkflowCockpit.tsx`, `DossierReadOnly.tsx` |
| API clients | `apps/admin/src/lib/api/` |
| React Query keys | `apps/admin/src/lib/react-query/queryKeys.ts` |
| Authenticated roles / action-owner helpers | `apps/admin/src/hooks/useAuth.tsx`, `apps/admin/src/lib/next-action-owner.ts::useCanAct`, `packages/shared/src/` |

There is no active `pages/dossiers/PreliminaryPhaseWorkspace.tsx` or
`pages/DossierDetailPage.tsx`. Those paths belong to the legacy reference.

## PRELIM-V2B integration boundaries

- The primary M3 read model is `GET /api/preliminary-workflow/requests/:requestId`.
  The Admin client belongs in `lib/api/preliminary-workflow.*`; existing
  `preliminary.api.ts`/`preliminary.types.ts` also serve older bundle consumers.
- Render the backend `workflowStage`, `nextAction.label`, `nextAction.owner`,
  readiness, and domain capabilities. Frontend stage labels translate enum keys;
  they do not calculate progression from evidence.
- Organize M3 into orientation, pre-evaluation, DG/Directeur DN, proposal/CI,
  second DG/legal, official team, and final meeting/closure. Readiness is a
  compact supporting panel, not a second navigation wizard.
- `MeetingNegotiationCard` retains applicant confirmation and alternate-slot UX.
  Orientation and final preliminary meeting remain distinct meeting records.
- `TeamProposalCard.tsx` contains the existing `ProposalEditor`: reuse its member
  selection and explicit officialization form. Proposed and final members/numbers
  are separate evidence; officialization may differ from the proposal.
- `PhaseClosureCard` renders the separate closure courrier. M3 uses the workflow
  projection directly; M4/M5 retain `usePhaseClosure`. Full readiness never closes
  M3 automatically.
- `lib/uploads.ts::uploadFile` prepares assets. Business commands send only
  `{ uploadAssetId }`; `components/files/FileLink.tsx` resolves secure reads.
- Legal upload remains in the dedicated DJ workspace at
  `/circuit-direction-juridique`. The M3 workspace only reads the Decision and
  offers authorized team officialization.

The operational workspace guides the next action. Documents, meetings, courriers,
and history retain their documentary/registry roles. Do not copy entire registries
into the workspace.

## Cache caveat

Older `quick-ref.md`, `project/architecture.md`, and historical session paragraphs
contain superseded implementation details (including public upload addresses and
old M3 assumptions). Verify against active code, the implementation summaries in
`docs/technical/`, and `../06-workflows/PRELIM_V2B_ADMIN_WORKFLOW.md`.

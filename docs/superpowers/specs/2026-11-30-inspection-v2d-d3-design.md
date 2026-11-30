# INSPECTION-V2D-D3 design

## Outcome

Finish FB-21 by making the signed returned closure-meeting CR the last authoritative result component, completing and freezing the package when all evidence is coherent, and publishing only the integrity-valid result dossier to the owning applicant. M6 stays open and M7 stays unavailable.

## Authority and lifecycle

Only an active final dossier-team member may mutate D2/D3 result evidence. A prepared CR upload transmits it to the applicant; the applicant signs outside AIDN; a team member records a distinct returned PDF, which is the final CR. There is no in-product approval, validation, visa or publish action.

## Completion

One server predicate requires the performed inspection, coherent package, valid supervision report, valid prepared and signed CR, and a valid independent PDF for every existing FNC. Zero FNC is valid. The transaction which supplies the last component writes `completed_at` exactly once, without a second revision increment, then all result mutations are frozen.

## Publication and integrity

Before completion, the owning applicant can read only the current prepared CR. After completion, the safe applicant whitelist contains the supervision report, individual FNCs and their individual PDFs, and the signed final CR. Current audience and evidence integrity are revalidated for native URLs and grants. Missing physical evidence after completion never reopens the package and causes delivery to fail closed.

## Boundaries

No PAC, FNC resolution, M6 closure, closure courrier, M7 opening, CI pilotage redesign, third final PDF, scalar verdict or package approval/publication action is introduced.

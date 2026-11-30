# INSPECTION-V2D-D3 implementation plan

1. Add migration 0025 with the two protected CR owners and two nullable, constrained package pointers; preserve every D2 column and semantic.
2. Extend result facts, policy and the internal read model with one authoritative completeness predicate and exact blockers.
3. Implement prepared/replacement and signed-return commands under package and evidence locks, with exact replay, stale conflicts and one revision per successful mutation.
4. Invoke the same completion decision after every D2/D3 mutation which can provide the last missing component; write `completed_at` and its audit once.
5. Protect native file access, grants and generic file mutation for both owners; publish only current, integrity-valid evidence to the owning applicant.
6. Extend Admin and Portal from server capabilities and safe projections, with no approval/publish controls and explicit zero/multiple/incomplete FNC states.
7. Prove schema, policy, service, concurrency, replay, freeze, projection and browser scenarios on disposable PostgreSQL only; run complete workspace verification and create one local commit.

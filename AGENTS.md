# AGENTS.md — Efficient Execution Rules

## Scope

- Implement only the explicitly requested task.
- Do not begin the next phase automatically.
- Preserve unrelated dirty and untracked files.
- Do not push, merge, deploy, amend, or create commits unless explicitly requested.
- Do not introduce speculative architecture or behavior outside the specification.

## Context efficiency

- Read only files relevant to the current task.
- Batch related searches and file reads instead of inspecting files one by one.
- Do not repeatedly reread unchanged specifications or repository files.
- Maintain one compact task ledger during long implementations.
- After context compaction, recover from that ledger and current git diff; do not reread the entire task unless necessary.
- Do not create a worktree unless the task requests isolation or the current checkout cannot safely be used.
- Before creating a worktree, verify that its location is writable.

## Agents and reviews

- Do not spawn subagents unless the task explicitly requires independent review or there are genuinely independent parallel tasks.
- Give subagents only the specification, relevant files, diff and acceptance criteria they need.
- Do not pass the entire parent conversation to a reviewer.
- Use one reviewer after implementation is stable, not multiple overlapping reviewers.

## Implementation

- Perform a short read-only preflight:
  - confirm branch and baseline;
  - inspect dirty files;
  - locate relevant code and tests;
  - identify contradictions or blockers.
- Then implement autonomously without waiting for approval unless a material product decision or destructive action is required.
- Work task-by-task and keep changes within the approved boundary.
- Use focused tests while developing.
- Treat expected TDD failures as evidence, but do not repeatedly run an unchanged failing command.

## Test execution

- Run targeted tests during implementation.
- Run expensive full suites only after the implementation is stable.
- If a review causes code changes, rerun all suites affected by those changes.
- Do not claim an earlier full-suite result as post-fix verification.
- On Windows, prefer serial execution for suites known to have worker or process limits.
- Do not run multiple heavy suites concurrently unless their stability is already established.
- For browser acceptance, validate fixtures and API prerequisites before launching the browser.

## Failures and retries

- Diagnose a failure before retrying it.
- Do not execute the same failing infrastructure command more than twice unchanged.
- After a repeated sandbox or process failure, use the established alternative or request escalation.
- Do not repeatedly poll long-running commands or reviewers; use one appropriately long wait.
- Distinguish product failures, test-fixture failures and infrastructure failures in the final report.

## Communication

- Provide concise updates only at meaningful milestones or when blocked.
- Do not narrate every command.
- Raise contradictions immediately, with the exact evidence and proposed resolution.
- Continue autonomously when the resolution is already established by the specification.

## Completion

- Inspect the final diff and staged file list.
- Run `git diff --check`.
- Report exact observed test totals.
- Clearly distinguish:
  - fully verified;
  - targeted-only verification;
  - infrastructure-blocked verification;
  - tests completed before versus after the final code change.
- Never report a task as fully verified if a required post-fix suite did not complete.

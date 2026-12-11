---
description: Commit, push, and open a PR; pass "auto" to enable auto-merge
---

Options: $ARGUMENTS

Trim and report any changes not yet covered by the final pass in `.opencode/commands/issue.md`. Commit the changes, run `pnpm pr:check`, push the branch, and open a PR. If the options include `auto`, enable auto-merge. While watching the PR, if it falls behind `main` without conflicts, update it with `gh pr update-branch` and keep watching; report conflicts as blockers.

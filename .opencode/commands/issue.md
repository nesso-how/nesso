---
description: Create an issue from the session, or implement an existing one; pass "review" to review the result
---

Issue: $ARGUMENTS

If no issue number is given, draft an issue from this session's brainstorming, asking questions first if there was none, and create it once approved. Otherwise, implement the issue. Before listing open decisions, weigh the scope against its benefit and propose a simpler alternative when one exists. When new controls need a placement the issue leaves open, show two or three `pnpm snap` mockups and let the user choose before implementing.

Before running checks, trim the implementation: remove or merge code the same behavior does not need, reuse existing code and libraries, and keep only tests that add coverage. When reporting, include `git diff --stat origin/main`, what you removed, and any tests dropped as redundant. If the arguments include `review`, run a review after the checks following `.opencode/commands/review.md`, passing any model named after `review`.

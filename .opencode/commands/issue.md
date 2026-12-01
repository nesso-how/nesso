---
description: Create an issue from the session, or implement an existing one; pass "review" to review the result
---

Issue: $ARGUMENTS

If no issue number is given, draft an issue from this session's brainstorming, asking questions first if there was none, and create it once approved. Otherwise, implement the issue. If the arguments include `review`, once the implementation and its checks are done, run a review following `.opencode/commands/review.md`, passing any model named after `review`.

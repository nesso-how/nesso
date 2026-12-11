---
description: Run an independent review of the current changes; pass a model to review with it
---

Model: $ARGUMENTS

Launch the `review` subagent on the current changes. If a model is given, resolve it to an exact ID with the `models` tool, ask if the match is ambiguous, and pass it as the subagent model; otherwise omit the model. In the prompt, name the issue or PR, and list as facts the decisions, removed features, exclusions, and checks already run in this session that the issue does not record. Share no reasoning or suspected problems, so the review stays independent. Do not edit files until the review returns.

When it returns, verify each finding against the code. Apply without asking each fix that is obvious: a verified finding with one clear fix within its scope that changes no persisted format, compatibility, plugin API, dependency, security property, or user-visible behavior. List the other findings by their numbers, each with a recommendation (fix, skip, or discuss), the fix's estimated lines and complexity, and the harm of leaving it, and wait for the user's decision. After applying fixes, send them back to the same reviewer and repeat until it reports no findings or only findings awaiting the user's decision. In each round, report which fixes were applied without asking.

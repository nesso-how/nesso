# Testing

Most of Nesso's behavior lives in plain modules: the store, its history and validation, the JSON-LD schema, and plugin contracts. Tests exercise them directly in Node, which is fast and precise. Only what Node cannot run, such as windows, IPC, and real rendering, needs the app.

Cover each behavior at the lowest level that can exercise it reliably, and extend a nearby test and its fixtures before adding new ones.

## Levels

- **Unit tests** (`*.test.ts` next to the module, or in a package's `test/` folder) call modules through their API with in-memory data. `pnpm test:unit` runs them all. While iterating, run `pnpm build:packages` once and then `node --test <file>`, since `src/` loads the packages from `dist/`. Package tests import `../src/` and stay self-contained, without app data or fixtures.
- **Integration tests** (`*.integration.test.ts`) use real files, processes, or servers, such as Electron file access or the MCP server. `pnpm test:integration` runs them, and `pnpm test` runs both kinds.
- **E2E scenarios** (`e2e/scenarios.ts`) drive the built desktop app through its real windows. They are slow, so reserve them for UI and platform integration that lower levels cannot reach. `pnpm test:e2e` builds the app and runs every scenario; pass scenario names, `desktop`, or `static-web` to run only those. `node e2e/run.ts` takes the same arguments without building and stops when `dist` is older than the sources.
- **Visual checks** (`pnpm snap`) are not tests: they capture screenshots and accessibility trees for you to inspect after UI changes. See [visual checks](visual-checks.md).

## Property tests

An example test checks one sequence that someone thought of. A property test states a rule that holds for every input, and [`fast-check`](https://fast-check.dev) generates hundreds of inputs to look for one that breaks it. Use properties for invariants over many possible states or orders of operations, such as validation, history, and serialization. Keep example tests for regressions, exact output, and error messages.

The current properties are:

- incremental validation rejects exactly what full validation rejects (`src/store/validation.test.ts`);
- random batches, undo, and redo keep the document valid, leave state and history unchanged when a batch is rejected or has no effect, keep references to unchanged data, and restore it exactly (`src/store/history.test.ts`);
- generated graphs and maps survive a JSON-LD round trip and need no migration (`packages/schema/test/schema.test.ts`).

### Generators

Reuse the existing generators before writing new ones:

- `packages/schema/test/arbitraries.ts` has graphs, maps that are valid for a graph, labels, positions, and the small ID pools they draw from. Small pools make shared references, collisions, and removals of referenced items common.
- `src/store/arbitraries.ts` generates valid workspaces for a graph and operations that refer to concepts, relations, maps, and groups by index. `resolveOperation` uses the state at the start of the batch to turn an index into an ID. A batch can still fail: the list may be empty, or an operation may target a map that exists but isn't pinned. The generators also include deliberately invalid inputs, such as unknown IDs and labels over the length limit.

Build records with the `record` helper in the schema generators, or pass `noNullPrototype: true` to `fc.record`. Otherwise fast-check may create objects without a prototype, which never deep-equal parsed or stored data.

A property that passes may still test little if most inputs are rejected or never reach the interesting case. While writing one, count the outcomes in a temporary copy of the test, and break the code by hand to check that the property fails. Raise `numRuns` only when a known break is caught in some runs but not all.

### Seeds and failures

CI runs every property with the fixed seed set in `packages/schema/test/arbitraries.ts`, so its results are reproducible. Local runs use a random seed each time and explore new inputs.

A failure prints the seed, a path, and a counterexample that fast-check has shrunk to a small input. To replay it, pass both to the property:

```ts
fc.assert(property, { seed: -2023448770, path: '0:259:2:2', endOnFailure: true })
```

After fixing the bug, turn the counterexample into an example test that names the bug, so it keeps running even when later seeds don't find it again.

## Mutation testing

A mutation run changes the code in small ways, such as flipping a condition or removing a call, and reports the changes that no test notices. It shows which behavior the tests don't pin down, and works best on a few files with dense logic. It takes several minutes, so it is an ad hoc check, not part of CI or the repository's dependencies.

Put a config like this outside the repository, adjusting `mutate`, the test command, and the report path:

```json
{
  "mutate": ["src/store/history.ts", "src/store/delta.ts", "src/store/validation.ts"],
  "testRunner": "command",
  "commandRunner": { "command": "CI=1 node --test \"src/store/**/*.test.ts\"" },
  "coverageAnalysis": "off",
  "reporters": ["html", "clear-text"],
  "htmlReporter": { "fileName": "/path/outside/repo/report.html" },
  "ignorePatterns": ["e2e", "docs", "site", "release", "dist-electron", ".snap", ".fallow"]
}
```

Then, after `pnpm build:packages`, run from the repository root:

```sh
pnpm dlx --package @stryker-mutator/core@9 --package typescript@5 stryker run /path/outside/repo/stryker.config.json
```

`CI=1` fixes the property seed, so every mutant faces the same inputs. Don't add `tsc` to the test command, because a mutant that breaks types would count as caught. Stryker needs `typescript@5`, since its tsconfig preprocessor cannot use the repository's TypeScript 7. Delete `.stryker-tmp/` afterwards if it remains.

Read the surviving mutants rather than the score. Many are noise: code covered by tests outside the run, checks that only make a shortcut stricter, performance-only code, and unasserted messages. A survivor that changes behavior points to a missing test.

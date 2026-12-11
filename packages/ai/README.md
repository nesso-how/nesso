# @nesso-how/ai

Framework-independent tool contracts, result types, effect summaries, and shared limits for Nesso's local MCP server. The host owns state and execution, while Electron handles the server and its transport.

## Usage

```ts
import { aiTools } from '@nesso-how/ai'

const input = aiTools.concepts.inputSchema.parse({ query: 'Learning' })
console.log(input)
```

Tool schemas validate input, and the host supplies execution. Assistants cannot reset the document, directly set the selection, or directly activate an existing map.

## Tools

- **Read**: `context` summarizes the workspace, while `concepts`, `relations`, `maps`, `map_groups`, `relation_types`, and `selection` return paginated results. Concept and relation queries default to the active map. Filter `maps` by `groupId`, using `null` for ungrouped maps, or pass a map `id` to read its notes and members.
- **Write**: `edit` stages graph and map changes, including presentation and group management. `history` stages an undo or redo.
- **Documentation**: `read_docs` returns bundled documentation for `nesso`, `guide`, `ai`, `plugin`, `plugin-example`, `schema`, `concept-map`, `knowledge-graph`, or `ui`. It has no filesystem or network access.
- **Plugins**: `aiMcpTools` adds three tools. `plugins` lists installed packages, their provenance, and the latest failure of each local plugin. `propose_plugin` submits the absolute path of a built package directory for approval in the app, and Electron reads only its `package.json` and entry. A proposal can replace an installed local plugin but never an npm or bundled one. `capture_plugin_panel` returns a PNG of a local plugin panel that the user has opened, without asking for approval.

`concept.add` through MCP does not create relations from the selection, so you do not need to clear the selection first. To add a linked concept, include `relation.connect` after `concept.add` in the same batch. `relation.connect` uses the default relation type unless you pass `typeId`, which Nesso resolves from the document's relation types and then the active vocabulary. An unknown type rejects the batch.

Relation reads on the active map include each relation's `bend`. To curve a relation in the active map, use `relation.bend` or pass `bend` to `relation.connect`. The value follows the [plugin API](../plugin/README.md) rules: `0` restores the automatic curve, both endpoints must be in the active map, and self-relations cannot be bent. A bent relation leaves its group or shared bundle segment.

Reads are immediate, while each `edit` or `history` call requires approval in the app and commits on its own. A plugin proposal is separate from document edits. It installs as soon as the user approves it and returns `installed`, `cancelled`, or `failed` with validation or load issues. MCP requests time out after 120 seconds, including the time spent waiting for approval.

If the document context changes during MCP `edit` approval, Nesso verifies that the batch still produces the approved before-and-after changes in the same document. If it cannot, `edit` returns `{"status":"stale"}` and applies nothing. Read the relevant state again and call `edit` again immediately. A new call requires its own approval.

An applied MCP `edit` returns effect counts and `changes`: net changes to the graph, maps, and groups, with IDs and labels. Relation type labels follow the active locale. Notes, presentation, memberships, and pins are counted only. `more` counts entries omitted to fit the 32,000-character limit. Paginated reads show current state only.

## API

- `aiTools`: tool descriptions and Zod input schemas, with `AiToolResults` and `AiEffects` result types.
- `summarizeAiEffects`, `hasAiEffects`: summarize effect counts and detect document changes without accessing host state.
- `AiResult`: the value-or-issues result shared by the MCP bridge and server.

See [src/index.ts](src/index.ts) for all exports.

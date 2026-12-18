# Nesso Plugin SDK

Build Nesso plugins with TypeScript. A plugin can be an **extension** that adds commands and panels to read and edit graphs, a **vocabulary** that defines relation types, or a **theme** that customizes appearance.

## Install

Use Node.js 24. To add the SDK to an existing TypeScript project, run:

```sh
npm install --save-dev @nesso-how/plugin
```

For a new extension, start with the [standalone example](example/README.md#build-your-own), which comes with TypeScript, Vite, and React configuration. Over MCP, its setup instructions are in the `plugin-example` topic of `read_docs`, and you can install plugins locally through MCP without publishing them to npm.

The app, UI package, SDK, and official example share one release version and publish to npm's default `latest` channel, beta versions included. Plugin compatibility is tracked separately by `nesso.apiVersion`, so your plugin does not need to match the app's exact version.

The plugin catalog offers the newest compatible version on `latest` and leaves out other prerelease channels. The [compatibility guide](../../docs/compatibility.md#plugin-api) explains API support and version changes.

## Create a plugin

### With an agent

Use an agent that can create files and run commands on your computer, such as Claude Code or Codex.

1. In the desktop app, open **Settings → AI → MCP server** and connect your client:
   - **Claude Desktop:** choose **Connect** next to **Claude Desktop**, then approve the extension in Claude Desktop.
   - **ChatGPT Desktop or Codex:** choose **Connect** next to **ChatGPT and Codex**, then approve the configuration change in Nesso.
   - **OpenCode V2:** choose **Connect** next to **OpenCode**, then approve the configuration change in Nesso.
   - **Claude Code and other MCP clients:** choose **Start server**, then copy the command from **Other clients** and add it to the client's MCP configuration as a local (stdio) server. In Claude Code, run `claude mcp add nesso -- <command>`.
2. Keep Nesso open. If `plugins`, `propose_plugin`, or `capture_plugin_panel` are missing in the agent, update Nesso.
3. Describe the plugin you want, or use this prompt:

> Build a Nesso plugin that [describe the behavior]. Call `read_docs` for `plugin` and `plugin-example` through Nesso MCP and follow the documented workflow, then propose a local installation for my approval in Nesso.

The agent should work in a separate project, choose a unique package name, and request only the permissions the plugin needs. For a panel, it should also call `read_docs` with `{"topic":"ui"}`. [Examples by use case](#examples-by-use-case) lists relevant implementations. Follow [Build and test](#build-and-test), then [Install or update through MCP](#install-or-update-through-mcp). Nesso reads the finished package as it is and never installs dependencies or runs build scripts.

### By hand

Copy the [standalone example](example/README.md#build-your-own) into a separate project and install its dependencies:

```sh
npm install
```

Choose your own package name and command ID, then edit `src/index.ts`:

```ts
import type { Command, ExtensionContributions, PluginOperation } from '@nesso-how/plugin'

export const create = (): ExtensionContributions => {
  const command: Command = {
    id: 'uppercase-labels',
    run: async ({ document }) => {
      const state = document.getState()

      const operations: readonly PluginOperation[] = state.mapGraph.concepts.map(
        ({ id, label }) => ({
          kind: 'concept.label',
          id,
          value: label.toUpperCase(),
        }),
      )

      await document.applyOperations(operations)
    },
  }

  return { commands: [command] }
}
```

`create()` implements the command that the manifest declares, and Nesso calls `run` when the user invokes it from a map's actions menu. This command uppercases every concept label in the map in one undoable batch, and a shared concept changes in every map that contains it.

### Package metadata and permissions

Keep the example's build configuration and set these fields in `package.json`:

```json
{
  "name": "nesso-plugin-label-tools",
  "version": "1.0.0",
  "keywords": ["nesso-plugin"],
  "nesso": {
    "apiVersion": "10.0",
    "kind": "extension",
    "entry": "dist/index.js",
    "writes": ["concept.label"],
    "capabilities": [],
    "commands": [{ "id": "uppercase-labels", "label": { "en": "Uppercase labels" } }]
  },
  "i18n": {
    "metadata": {
      "name": { "en": "Label tools" },
      "description": { "en": "Uppercase concept labels in a map." },
      "documentation": { "en": "Updates labels in one undoable batch." }
    }
  }
}
```

Declare each command and panel under `commands` or `panels`, with the same ID that `create()` uses, so Nesso can show them without running the plugin. Both lists default to empty, and at least one must contain a declaration. List the operations your extension uses in `writes`. The available capabilities are `files`, `images`, `notifications`, and `storage`, which grant access to the API of the same name, and `panels`, which allows interactive panels. Declare only what you use. The other fields shown under `nesso` and the fields under `i18n.metadata` are required. The `nesso-plugin` keyword lets users find published packages in Settings → Plugins.

`nesso.apiVersion` identifies the plugin API as a `"major.minor"` string. It is separate from the SDK version and from your package's version. Nesso loads a plugin when the major matches its own and the plugin's minor is not newer, so declare the minor that introduced the newest API you use. See the [compatibility guide](../../docs/compatibility.md#plugin-api) for what each kind of change means.

`i18n.metadata.name` is the plugin's name in Settings, while each command and panel declares its own `label` in the manifest, which can differ from the plugin name. Labels and metadata use `{ en: string, it?: string, 'zh-CN'?: string }`, and English is required because it is the fallback.

### Build and test

Run `npm run build` to typecheck and build the example. Use `npm run check` to typecheck without building.

Test calculations, graph edit generation, and storage transformations apart from React and the host APIs. Node.js 24 runs these as pure TypeScript tests with `node --test "src/**/*.test.ts"`, using `node:test` and `node:assert/strict`. The tests need `.ts` imports and cannot load JSX or modules that depend on the DOM. If needed, add `@types/node` and `node` to `types` in your test TypeScript configuration.

An extension package ships one browser ES module. Bundle every dependency except `react`, `react/*`, `react-dom`, and `react-dom/*`, because Nesso supplies React 19 in the sandbox. The example's Vite configuration already does this.

Before you install, validate the built package with `preparePluginPackage`. Save this as `validate.ts` in the project root and run `node validate.ts` after each build:

```ts
import { readFile } from 'node:fs/promises'
import { preparePluginPackage } from '@nesso-how/plugin/package'
import { parsePluginManifest } from '@nesso-how/plugin/runtime'

const manifest = JSON.parse(await readFile('package.json', 'utf8'))
const nesso = parsePluginManifest(manifest.nesso)
const entry = new Uint8Array(await readFile(nesso.entry))
const files = [{ path: nesso.entry, bytes: entry }]

const prepared = await preparePluginPackage({ manifest, files })
console.log(prepared.name, prepared.version, prepared.contentId)
```

The script checks metadata, permission declarations, file sizes, UTF-8, and theme/vocabulary definitions, and a validation failure throws `PluginError` with details in `issues`. It never calls `create()` or runs any plugin code, so it tests no behavior and you still need to test the plugin in Nesso.

### Install or update through MCP

Connect to the [desktop MCP server](#with-an-agent) and call `plugins` to see installed names and local builds. Then call `propose_plugin` with the absolute path of the package root, which holds `package.json` and the built entry:

```json
{ "directory": "/absolute/path/to/nesso-plugin-label-tools" }
```

Pass the package root itself, because `dist`, archives, and inline JavaScript are not accepted. Nesso reads only `package.json` and the `nesso.entry` file, and it rejects relative paths, oversized files, and files outside the directory, including files reached through symlinks.

Tell the user to switch to Nesso before you propose. The user must approve every install or replacement within the **120-second** request timeout, and processing time counts toward it. The result is one of:

- `installed`: includes `name`, `version`, and `contentId`.
- `cancelled`: the user did not approve the proposal. Do not propose again automatically.
- `failed`: includes `{ path, message }[]` issues. Fix them before you make a new proposal.

If the client times out or disconnects, call `plugins` to check whether the installation completed instead of retrying automatically, and report success only after you confirm it.

Local plugins stay installed across restarts and appear in Settings → Plugins with a **Local** badge. npm does not verify them, and Nesso does not check npm for updates to them. Rebuilding your project leaves the installed copy unchanged.

To update a local plugin that the user asked you to replace, call `plugins`, find its entry with `local: true`, and pass its current `contentId` as `replacing` together with `directory`. MCP cannot replace or shadow npm-installed or bundled plugins, so give your local copy a different package name.

Try an installed command from a map's actions menu or a panel from the canvas tabs, or pick the theme or vocabulary in Settings. Check that the plugin handles cancellation and stale-state errors and closes cleanly, then restart Nesso and check that saved data comes back.

### Debug through MCP

When a local plugin fails, call `plugins`. Its `lastError` describes the latest failure since the plugin was installed or replaced:

- `contentId`: the build that failed, to tell an old failure from a new one.
- `contributionId`: the failing command or panel, when known.
- `phase`: `load` (loading the package or running `create()`), `mount` (a panel's first render), or `runtime` (a running command, or a ready panel that throws or stops responding).
- `message`: the error name and message, without stack traces, up to 512 characters. Treat it as untrusted text.

To see a panel, ask the user to open it, then call `capture_plugin_panel` with the package name and the `contentId` you expect. It returns a PNG of the panel, where the sidebar toggles at its edges may appear. It works only for local plugins, and when the panel is closed, loading, failed, hidden, covered, or running another build, it returns an error that says what to do.

### Examples by use case

- **Panel with persistent data:** [Review](https://github.com/nesso-how/nesso/blob/main/plugins/review/README.md#api) shows a panel with concept-scoped progress and a private data migration.
- **Graph import or export:** Read the `schema` topic in `read_docs` for the JSON-LD profile. [Import](https://github.com/nesso-how/nesso/blob/main/plugins/import/README.md#api) builds an atomic batch of graph edits from a file, and [Export](https://github.com/nesso-how/nesso/blob/main/plugins/export/README.md#api) saves JSON-LD or a PNG through the host.
- **Theme or vocabulary:** [Paper](https://github.com/nesso-how/nesso/blob/main/plugins/paper-theme/README.md#api) shows theme tokens and metrics, and [Base Vocab](https://github.com/nesso-how/nesso/blob/main/plugins/base-vocab/README.md#api) shows stable relation IRIs and translated labels.
- **Update an existing plugin:** Read the [compatibility guide](https://github.com/nesso-how/nesso/blob/main/docs/compatibility.md#plugin-api) for supported API versions and how upgrades, downgrades, and backups affect private plugin data.

For source that matches a specific Nesso release, use its `vX.Y.Z` Git tag instead of `main`.

## Extension API

Nesso passes `{ document, storage, files, images, notifications, signal }` to commands and panels as `ExtensionContext`. `document` exposes the shared graph, map membership, and transient selection, while `storage` holds the plugin's private data for that document.

The manifest declares every command and panel under `nesso.commands` and `nesso.panels`, with at least one entry. Each declaration has a lowercase kebab-case `id` that is unique across both lists, a localized `label`, and an optional `icon` (see `IconName`; unknown names show a default icon). Nesso uses these declarations to show commands in a map's actions menu and panels as canvas tabs without running plugin code. It loads extensions on demand and may preload built-in panels.

`create()` takes no arguments and returns `{ commands?, panels? }` with exactly the declared IDs, or the invocation fails. A command has an `id` and a `run(context)` handler, and a panel has an `id` and a React `component`. One package can contribute both, and they share its storage.

Keep graph reads and effects inside `run`. **Await every write, file dialog, and notification** before you return, because the command ends when `run` finishes, and use `signal` to detect cancellation.

### Panels

Declare the `panels` capability, declare the panel under `nesso.panels` in the manifest, and return its component under `panels`. Nesso mounts the component in an isolated central panel and unmounts it when the session ends.

```tsx
import { useSyncExternalStore } from 'react'
import type { ExtensionContext, ExtensionContributions } from '@nesso-how/plugin'

function Browse({ document }: ExtensionContext) {
  const state = useSyncExternalStore(document.subscribe, document.getState)
  return (
    <ul>
      {state.mapGraph.concepts.map(({ id, label }) => (
        <li key={id}>{label}</li>
      ))}
    </ul>
  )
}

export const create = (): ExtensionContributions => ({
  panels: [{ id: 'browse', component: Browse }],
})
```

The matching manifest declaration is `"panels": [{ "id": "browse", "label": { "en": "Browse concepts" } }]`.

#### Context

Components receive `ExtensionContext` directly as props and get the same APIs and permissions as commands, with `targetMapId` and the supplied `mapGraph` referring to the invoked map. Subscribe with `useSyncExternalStore` when you render snapshot data. Because commands run `create()` in a Worker, keep DOM access and effects inside components or `run`, and out of module scope and `create()`. The panel can access its own DOM but cannot reach the host DOM, the native bridge, the network, or persistent storage directly, so use the injected APIs for files and storage.

#### Styling

Nesso supplies React, the `@nesso-how/ui` component stylesheet, and theme CSS variables such as `var(--background)` and `var(--foreground)`. Import your own CSS as usual, and the [standalone example](example/) bundles and injects it. Bundle every dependency other than React and React DOM and inline your assets, because remote or separate assets are not supported. The host does not compile Tailwind classes in plugins.

For translated content, read `locale` from `document.getState()`. Newer versions of Nesso may add locales, so fall back to English for any locale your plugin does not know. `colorScheme` (`light` or `dark`) reports the resolved appearance, and Nesso applies it to the panel's `color-scheme`, so use theme variables in place of fixed colors. Give inputs labels and keep Tab/Shift+Tab navigation working.

#### Lifecycle

Nesso provides the panel title, the close control, and the loading and error screens. Opening a panel or changing the active map starts a new React instance and invalidates the previous context. The session ends when the user closes the panel or changes documents, when the plugin is replaced or removed, or when the runtime fails.

Keep mutable state in the component instance or in `storage`, and clean up subscriptions in React effects. Module-scope state may not survive between sessions, because Nesso may reuse or discard the runtime. Save progress through `storage` as it changes, since cleanup may not finish. Panels have no command execution timeout, but initialization and API requests still have deadlines. Handle expected errors in the UI, because an uncaught error or rejected promise fails the session.

### Read the invoked map

- `document.getState()` synchronously returns the latest readonly local snapshot, which becomes the basis for later writes.
- `await document.refresh()` fetches and reads a fresh snapshot. Call it after deferred work, such as a file dialog, and before you compute edits.
- `document.subscribe(listener)` notifies you when the snapshot changes and returns an unsubscribe function. Read the new state with `getState()`.

The graph snapshot provides:

- `mapGraph`: `{ concepts, relations, relationTypes }` for the invoked map. When the target is a map rather than the graph, concepts carry the map's `position`, `color`, `bold`, `italic`, and `strikethrough`, and relations may carry a map-local `bend`. `color` is either a preset id such as `sand`, shown with `var(--preset-sand)`, or a fixed `#rrggbb` value.
- `selected`: the invoked map's selection as `{ kind, id }` entries, where `kind` is `concept` or `relation`. Ignore kinds your plugin does not know, because newer versions of Nesso may add them.
- `targetMapId`: the invoked map's ID, or `null` for the graph. It stays fixed for each invocation, so commands keep their target while the user navigates, and panels restart with a new invocation when the active map changes.
- `activeVocab`: the current vocabulary, or `null`.
- `workspace`: the `activeMapId` and every map's `id`, `name`, optional `notes`, and `pinned` flag.

`mapGraph` contains the stored relation-type labels. To display them, `@nesso-how/plugin` exports `resolveRelationTypeLabel(type, vocabs, locale)`, which returns a translated display label from the supplied vocabularies and keeps custom labels as they are.

Concept, relation, relation-type, and map IDs are opaque strings. Compare them for equality and never parse or build them: each relation in `mapGraph` carries its own `id` for selection and writes, and `createId()` from `@nesso-how/plugin` generates IDs for new concepts, maps, and relation types. Existing IDs keep their format, so you can store them in private data. Changing a relation's type or endpoints replaces its `id`, so read the updated snapshot before writing to it again.

### Write the graph

Call helpers on `document` and declare their operation kinds in `nesso.writes`:

| Helper                                              | Required `writes` entry |
| --------------------------------------------------- | ----------------------- |
| `setConceptLabel(id, value)`                        | `concept.label`         |
| `setConceptNotes(id, value)`                        | `concept.notes`         |
| `setConceptColor(id, value)`                        | `concept.color`         |
| `setConceptBold(id, value)`                         | `concept.bold`          |
| `setConceptItalic(id, value)`                       | `concept.italic`        |
| `setConceptStrikethrough(id, value)`                | `concept.strikethrough` |
| `setConceptPosition(id, { x, y })`                  | `concept.position`      |
| `setConceptPositions([{ id, position: { x, y } }])` | `concept.positions`     |
| `addConcept(position?)`                             | `concept.add`           |
| `deleteConcept(id)`                                 | `concept.delete`        |
| `connect(source, target)`                           | `relation.connect`      |
| `reconnectRelation(id, source, target)`             | `relation.reconnect`    |
| `setRelationType(id, typeId)`                       | `relation.type`         |
| `createRelationType(id, label)`                     | `relation.type.create`  |
| `removeRelation(id)`                                | `relation.remove`       |
| `setRelationBend(id, value)`                        | `relation.bend`         |
| `setSelection([{ kind, id }])`                      | `selection.set`         |
| `createMap(name, conceptIds)`                       | `map.create`            |
| `setMapNotes(id, value)`                            | `map.notes`             |
| `setMapMembership(mapId, conceptId, included)`      | `map.membership`        |

Position, color, and style helpers edit the invoked map, so they reject the batch when the target is the graph, after the user navigates away, and for concepts outside the map. `deleteConcept` does what the Delete key does where the plugin was invoked: on a map it removes a concept that also belongs to another map only from that map and deletes any other concept from the graph, and in the graph it deletes the concept. Like the presentation helpers, it rejects the batch after the user navigates away and for concepts outside the map. `addConcept` and `createMap` return the new ID, and `createMap` also makes the new map active. The new concept joins the active map at the given position, or below and to the right of the lowest concept on the map if you omit it, and never links to the selection; add relations with `connect`. `connect` uses the vocabulary's default relation type, while `createRelationType` creates a type and assigns it to the given relation. The selection keeps only the concepts and relations visible in the active map. Snapshots may list selection kinds that your plugin doesn't know, while `setSelection` accepts only concepts and relations.

`setRelationBend` follows the same active-map guard, requires both endpoints to belong to the active map, and cannot bend self-relations. Its finite value gives the signed midpoint displacement as a fraction of the length of the segment between the endpoints, and `0` restores the automatic curve. Changing only a relation's predicate keeps its bends, and a batch clears the bends of relations that no longer exist when it ends, such as removed or reconnected ones.

For related edits, use `document.applyOperations(operations)` as in the quickstart, so that either the whole batch succeeds or nothing changes. Separate calls are separate transactions. The batch is rejected if it edits, reconnects, retypes, or removes an unknown concept or relation, or if it reconnects or retypes a relation onto an existing one. It may still remove an item that an earlier operation in the same batch already removed, such as a relation of a removed concept. Raw `concept.add`, `map.create`, and `relation.type.create` operations need an explicit new ID from `createId()`. A `relation.connect` operation can also carry `bend`, which sets the relation's bend in the active map under the same rules as `setRelationBend`, whether the relation is new or already exists.

Every write is checked against the last snapshot you read, or against the initial snapshot if you have not read one. Each successful write advances that baseline, so awaited sequential writes work normally, while incoming updates alone leave it where it is. A conflict rejects with `stale-state`, and you should let that failure propagate so Nesso can ask the user to run the command again. Never retry mutations automatically, and never read a new snapshot just to submit edits you calculated from old data.

The invoked map is **not a write sandbox**, because permitted writes can affect the whole document. Plugins can use only the operations listed above, typed as `PluginOperation`.

### Files, images, notifications, and failures

| API                                                                                                    | Required capability | Result                                                                           |
| ------------------------------------------------------------------------------------------------------ | ------------------- | -------------------------------------------------------------------------------- |
| `files.open({ extensions: ['json'], mimeTypes: ['application/json'] })`                                | `files`             | `{ name, mediaType, text }`, or `null` on cancellation. Extensions omit the dot. |
| `files.save({ name: 'graph.json', mediaType: 'application/json', text })`                              | `files`             | `{ saved: boolean }`. Cancellation returns `false`.                              |
| `files.save({ name: 'graph.png', mediaType: 'image/png', base64 })`                                    | `files`             | `{ saved: boolean }`. The host decodes canonical base64 before saving.           |
| `images.renderCanvas({ format: 'png', scale: 2 })`                                                     | `images`            | `{ mediaType: 'image/png', base64 }` for the invoked canvas.                     |
| `notifications.notify({ tone: 'info', title: { en: 'Done' }, description: { en: 'Labels updated' } })` | `notifications`     | Resolves once shown. Tone is `info` or `warning`. Description is optional.       |

A file save takes exactly one of UTF-8 `text` or canonical `base64` without a data URL prefix, and its decoded size limit is 16 MiB. Opening a file returns UTF-8 text only. When the active file picker supports it, the open dialog starts in the folder last used for the same first extension, so list the primary extension first. Saves and opens go through host-managed dialogs or browser downloads, which grant no unrestricted filesystem access, and plugins have no access to Node, the host DOM, the filesystem directly, the clipboard, or the network.

`images.renderCanvas` captures the canvas the command or panel was invoked from with the current theme and fonts, leaving out the selection and canvas controls. For a map it captures the map, and for the graph (`targetMapId` `null`) it captures every concept as shown on the graph canvas. Scale defaults to `2`, also accepts `4`, and acts as a maximum. A canvas too large for it renders at the highest of `4`, `2`, or `1` that fits within 8192 pixels per side and 16,777,216 pixels in total. Rendering fails for empty canvases, for canvases over that budget at scale `1`, and for PNGs over 16 MiB. To save the result, call `files.save({ name: 'map.png', ...image })` separately, which also requires `files`.

Failures throw `PluginError` with a `code` and `{ path, message }[]` issues. Newer versions of Nesso may add codes, so treat unknown codes like `failed`. Let failures propagate and do not report success, keeping in mind that graph edits can be rolled back but files and notifications cannot.

### Private persistent storage

Declare `storage` to read, write, or delete private data. Each combination of package name, installation source (local or npm), and document gets its own storage, which all versions, commands, and panels of that package share. A local install and an npm install never share data, even under the same name, and plugins cannot pick another package's namespace.

```ts
const records = await storage.list()

await storage.set(
  'progress',
  { attempts: 1, answers: ['good'] },
  { kind: 'concept', id: concept.id },
)
await storage.set('settings', { enabled: true })
const { targetMapId } = document.getState()
if (targetMapId !== null)
  await storage.set('goal', { text: 'Pass the exam' }, { kind: 'map', id: targetMapId })
await storage.delete('progress', { kind: 'concept', id: concept.id })
```

`storage.list()` returns every record as an array, including records tied to deleted concepts or maps. Each record has a `key`, a JSON `value`, and an optional `scope`:

- Without `scope`, the record belongs to the document. Use this for plugin configuration or for data about the graph (`targetMapId === null`).
- With `{ kind: 'concept', id }`, it belongs to that concept, and every map containing the concept shares its data.
- With `{ kind: 'map', id }`, it belongs to that map regardless of the map's name and membership. Use a non-null `targetMapId`.
- Scopes identify records inside one plugin/document namespace without creating separate namespaces or revision baselines. You can use the same key at document scope and for different concepts and maps, even for a concept and a map that share an ID.
- Your plugin owns the payload format and any migrations, and Nesso does not interpret its fields. Give the format its own version, separate from the SDK and package versions.

The [downgrade and backup policy](../../docs/compatibility.md#downgrades-and-backups) also applies to private plugin data.

`storage.set(key, value, scope?)` saves one record and `storage.delete(key, scope?)` removes one, each in a single transaction. Both return `true` if data changed and `false` if nothing changed, for example when you save an identical value or delete a missing record. Failed writes throw.

Setting a scoped record requires the concept or map to exist, while deleting a record also works with references to deleted entities. Use concept and map IDs from snapshots.

Each write checks the storage revision from your last `storage.list()` or successful write, and if you have not listed storage yet, the SDK reads the initial revision for you. If storage changed concurrently, the write rejects with `stale-state`, and the SDK neither retries nor refreshes the revision. List storage again and recompute your changes instead of resubmitting the old data.

Document and storage revisions are independent, so reading one does not refresh the other. Graph edits and storage calls are separate transactions.

Await all storage calls before `run` returns. A successful call means the change is in memory, but it may not be on disk yet. Nesso autosaves and reports save failures in its persistence banner, and the desktop app waits for saving to finish before it closes. Unreadable records need recovery by the user, and Nesso never overwrites them automatically.

#### Data lifecycle

- A document has a persistent identity stored outside the graph JSON-LD, and resetting the document creates a new identity and empty plugin storage. If a saved identity does not match, Nesso reports and protects it and never attaches that data silently to another document.
- Renaming a map or changing its membership leaves scoped records unchanged. Removing a map keeps concept data.
- Deleting a concept or map keeps its records, across restarts and backup restoration too. Document Undo/Redo can bring the entity back during the current app session, and its records then reconnect through the same ID, although private storage changes themselves stay out of graph history. A different entity created with the same name does not pick up the old records.
- Use scopes for concept or map data, logs included, because Nesso does not interpret IDs embedded in keys or payloads. It never deletes orphaned records automatically, so your plugin must clean them up itself.
- Disabling, uninstalling, or replacing a plugin keeps its stored data, and so does a plugin crash.

#### Limits

Storage accepts finite JSON primitives, dense arrays, and plain objects, `null` included, and rejects `undefined`, dates, maps, functions, cyclic data, and custom prototypes. Returned snapshots and stored payloads are independent copies.

| Budget                            | Limit            |
| --------------------------------- | ---------------- |
| Record, encoded as UTF-8 JSON     | 256 KiB          |
| Namespace snapshot                | 8 MiB            |
| Total plugin storage per document | 64 MiB           |
| Records per plugin                | 10,000           |
| Plugin namespaces per document    | 128              |
| Record nesting                    | 24 levels        |
| Record key                        | 1–128 characters |

Keys are logical identifiers with no meaning as file paths. The extension channel's size, deadline, rate, and cancellation limits also apply.

## Vocabularies

Set `nesso.kind` to `"vocab"`, set `entry` to a JSON file inside the package, such as `"dist/definition.json"`, and set both `writes` and `capabilities` to `[]`. The rest of the package metadata has the same structure as for extensions. The entry contains a `VocabDefinition`:

```json
{
  "id": "my-vocab",
  "relationTypes": [
    {
      "id": "urn:my-vocab:depends-on",
      "label": "depends on",
      "translations": { "en": "depends on", "it": "dipende da", "zh-CN": "依赖于" }
    }
  ],
  "defaultTypeId": "urn:my-vocab:depends-on"
}
```

Use stable absolute IRIs for relation types and pick the default from your own list. [Base Vocab](../../plugins/base-vocab/) is a larger example.

`label` is the canonical label saved in the graph, and the optional `translations` field gives display labels for `en`, `it`, and `zh-CN`, each nonempty and at most 30 characters. Write every label so it reads between the two concepts, as in "Coffee _boosts_ Energy", because the app shows relations as short phrases in that order. The app tries the current locale first, then English, then `label`, and leaves document data unchanged. Translations apply only when the type's IRI and canonical label match an installed vocabulary, so custom labels stay as they are. When the vocabulary is missing or disabled, the app shows the stored label.

## Themes

Set `nesso.kind` to `"theme"`, point `entry` to your JSON definition, and leave `writes` and `capabilities` empty. A `ThemeDefinition` contains:

- `id`: a lowercase kebab-case contribution ID.
- `colors`: a `light` and a `dark` palette, each with every required token, using `#RRGGBB` or `#RRGGBBAA`. Start with [Paper's palettes](../../plugins/paper-theme/src/index.ts) or [Kernel's](../../plugins/kernel-theme/src/index.ts).
- `metrics`: `radius-control` and `radius-object` in pixels, and `duration-state` in milliseconds.

Users pick the appearance (system, light, or dark) in a separate setting, and Nesso applies the matching palette. Surfaces (`background`, `canvas`, `sidebar`) must be opaque, light in `light`, and dark in `dark`. Text needs 4.5:1 contrast on each surface and on `primary`. `shadow` colors elevated surfaces such as menus and popovers. Each `preset-*` token sets the background of a concept color preset, and because concept text uses `foreground`, `foreground` needs 4.5:1 contrast on every preset.

Themes cannot add arbitrary CSS or their own fonts, and a theme package ships only its JSON entry. Nesso owns `--font-sans` (Geist) and `--font-mono` (IBM Plex Mono), with system fallbacks for other scripts, so switching themes leaves typography unchanged.

## API reference

Import snapshot, operation, and contribution types from `@nesso-how/plugin`. You do not need `@nesso-how/core` or `@nesso-how/schema` for identity or types.

For the full API and validation rules, see [extension types](src/runtime.ts), [snapshots and operations](src/document.ts), and [theme/vocabulary schemas](src/definitions.ts).

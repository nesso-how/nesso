# @nesso-how/core

Shared application contracts for the host, trusted renderers, and the plugin SDK. This internal workspace package depends on the graph schema and locale types but never on the plugin runtime or the host implementation.

## API

- `GraphSnapshot`, `Selection`, `WorkspaceMap`, `Viewport`, and `WorkspaceState` describe readonly graph and workspace data. Each map owns the presentation of its members.
- `viewportKey(rendererId, mapId)` identifies a viewport in `workspace.viewports` by renderer and map, where a `null` map identifies the graph. `viewport.set` and `setViewport` accept a `mapId` and default to the active map when it is omitted.
- `NessoState`, `Preferences`, and `VocabDefinition` describe application snapshots and configuration.
- `textLimits` sets the maximum length of concept labels, relation labels, and map names. The host enforces them, and editors and MCP tool schemas reuse them.
- `NessoOperation` describes ordered edits submitted through `applyOperations`. Position and style operations edit the active map.
- `NessoStore` is the synchronous API injected into trusted renderers, while the host keeps the concrete store, validation, editing policy, persistence, and history.
- `Notification`, `NotificationAction`, and `Notifications` describe local host notifications, including confirmations that use callbacks, and are separate from channel messages.
- `shortcutActions`, `ShortcutAction`, and `Shortcuts` name the editable keyboard shortcuts stored in `Preferences.shortcuts`, and `canvasTabs` stores the combination of the first canvas tab, whose modifiers also switch to tabs 2 to 9. Key combinations follow the `aria-keyshortcuts` syntax: modifiers in the order Control, Alt, Shift, Meta, then one key, such as `Shift+Meta+Z`. `+` is spelled `Plus` and the space bar `Space`. A symbol key such as `?` already reflects Shift, so its combinations omit Shift. `eventShortcut(event)` reads the combination of a key press, falling back to the physical letter or digit when Option, Shift, or a non-Latin layout changes the character. It returns `undefined` for AltGr key presses, which type characters rather than shortcuts. `isShortcut(value)` validates a combination, and `isActionShortcut(action, value)` validates one stored for an action, so a `canvasTabs` combination ends in `+1`. `canvasTabKeys(shortcuts, mac?)` lists the combinations of canvas tabs 1 to 9. `shortcutDefaults(mac?)` returns each action's default combinations: `keys` are shown to people, and `aliases` are other combinations that also work. `matchesShortcut(event, shortcuts, action, mac?)` matches the custom combination of an action, or its defaults when it has none. See [src/shortcuts.ts](src/shortcuts.ts).
- `createWriteCommands(applyOperations, created)` builds write helpers on the same atomic operation API. The supplied callbacks decide whether completion is synchronous or asynchronous and produce the creation results, while the helper never applies edits or retries failures itself.

The plugin SDK bundles this package and exposes its own asynchronous client, limited by permissions. Plugins share the operation and snapshot types, but that gives them no access to the trusted store API.

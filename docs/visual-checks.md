# Visual checks

Type checks and tests say little about how a change looks: whether a panel overflows on a phone, a label wraps in Italian, or a dark theme loses contrast. `pnpm snap` renders named app states in a hidden window and writes a screenshot, the accessibility tree, and the console log of each, so you and coding agents can inspect a UI change without driving the app by hand.

Run it after you change components, styles, layout, copy, or plugin panels, on the scenes the change affects. It is a development tool, not a test: it never compares pixels, and CI only checks that every scene can still be reached.

## Running

`pnpm snap map notes` builds the app and captures the `map` and `notes` scenes. Without scene names it captures every scene, which takes a few seconds per scene. Run `pnpm snap --help` for the scene list and the options for theme, language, viewport, compact layout, platform, element captures, and extra steps. Pass `--no-build` to reuse the last build while you iterate on options or steps, but rebuild after you change app code.

`--backup <file>` renders an exported backup instead of a scene, which helps you reproduce a layout problem with someone's real data. Captures stay in the ignored `.snap/` folder, but backups can hold private notes, so don't paste their screenshots or trees into public issues without asking.

On desktop, `pnpm snap update-ready update-checking update-error mcp` shows the update banner, a check in progress, a failed check, and the AI settings page with an MCP server fixture. In the `mcp` scene, `--step 'click button "Start server"' --step 'wait button "Stop server"'` shows the running state without starting a server. `pnpm snap mcp-undo` replays two MCP edits and shows their undo notification, and `mcp-undo-settings` shows it above the open Settings dialog.

## Reading the outputs

Each capture replaces `.snap/<scene>[-<variant>]/`, where the variant names the options that differ from the defaults, such as `map-dark-it-compact` or `notes-web`. The command prints the paths and the number of console errors, and fails only when a scene or step target can't be reached.

- `window.png` is the whole window at device scale 1. Look at alignment, overflow, truncation, contrast, and empty states.
- `element.png` is the `--element` capture, useful for small controls that are hard to judge in the full window.
- `tree.txt` lists the accessibility tree, one indented line per node, with role, name, value, and states such as `[selected]` or `[collapsed]`. It includes plugin panel frames. Check that controls have names and expected states, and copy lines such as `tab "Review"` into `--step` or `--element`.
- `console.txt` collects errors and warnings from every frame and the main process. Errors don't fail the command, so read them, and treat any new one as a bug.

When a step fails, the files still show the state where the capture stopped, which usually tells you why the target was missing.

## Adding a scene

Add a scene to `e2e/snap/scenes.ts` when no existing scene shows the state your change affects. A scene starts from the seeded store and changes it only through `fixture` operations, so its data stays valid as formats evolve. The host serializes the result as it would save it, and the app loads the records at startup, from the fixture storage bridge on desktop or from IndexedDB on the web. Use `records` only to override raw records, as error scenes do. Desktop scenes can also set `updater` for update states or `settings` for MCP responses from the preload bridge. Web scenes can set `path` to open a deep link.

Then return the `steps` that reach the state, with roles and names as `tree.txt` shows them. Build names from the localized `labels` the scene receives, adding the ones you need, so the scene works in every language. The compact layout opens on Explore and navigates differently, so `steps` also receives whether the layout is compact; set `compact: false` when the state doesn't exist on phones. Use `platforms` for desktop-only states, such as installed plugins. Prefer a few states that cover many components over one scene per component.

## Exploring the web version

For interactive exploration of the web version, open `pnpm dev` in a browser, such as the harness browser when your agent has one, and switch to snap to record the result. The desktop app has no remote debugging port; use `pnpm desktop:dev` and its DevTools instead.

## Landing screenshot

On macOS, `pnpm site:screenshot` opens the desktop app on a throwaway profile with the demo graph from `site/nesso-understanding.jsonld` and the same map, selection, and window size as `site/public/nesso-understanding.png`, then prints how to capture and convert it. Refresh the screenshot when a change alters what it shows.

## Limits

- Fonts and rendering differ across operating systems, so compare screenshots only from the same machine. On Linux, captures run in `xvfb-run`.
- Desktop captures replace the main process with fixture handlers. They do not download updates, contact MCP clients, install plugins, or open system file dialogs. The `plugin-panel` scene loads the official example plugin.
- Captures wait for fonts and finite animations, excluding the toast countdown. They do not wait for timers or network requests that a step starts. Add a `wait` step for content that appears later.
- Canvases are images, so `tree.txt` shows map elements only through their accessible names.

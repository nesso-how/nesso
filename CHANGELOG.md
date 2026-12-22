# Changelog

## 1.0.0-beta.51 — 2026-12-20

### Fixes

- **sync:** Fit long device names and clarify copy actions (#573)
- **sync:** Preserve sync state across backup restores (#574)
- **inspector:** Allow deleting multiple concepts (#576)
- **backup:** Keep large documents restorable during upgrades (#577)
- **sync:** Drop superseded note drafts (#579)
- **ui:** Show compact toasts above dialogs (#581)

## 1.0.0-beta.50 — 2026-12-19

### Documentation

- **agents:** Note minor plugin API bumps in the PR body (#567)

### Features

- **compact:** Improve phone readability and layout (#566)
- **sync:** Add desktop folder transport (#564)
- **sync:** Add sync settings and pause on disconnect (#569)

## 1.0.0-beta.49 — 2026-12-18

### Breaking Changes

- **plugins:** Declare extension contributions in manifests (#557)
  Plugin API 10.0 requires extension commands and panels
  to be declared in `nesso.commands` and `nesso.panels`. Factories return
  matching IDs and handlers or components. Installed 9.x plugins and their
  private data are retained, but the plugins cannot load until updated.

### Documentation

- **readme:** Reframe safe plugins as a diagnostic (#560)

### Features

- **sync:** Add deterministic merge engine (#544)
- **store:** Keep device view state out of the workspace (#549)
- **plugins:** Install npm plugins on the web (#550)
- **store:** Request persistent storage on the web (#552)
- **graph:** Hide maps from the graph filter (#559)

### Fixes

- **sync:** Let restored notes outrank concurrent edits (#553)

### Performance

- **plugins:** Load panels without blocking startup (#558)

## 1.0.0-beta.48 — 2026-12-17

### Fixes

- **mcp:** Bridge macos clients through a native relay (#548)

## 1.0.0-beta.47 — 2026-12-17

### Features

- **web:** Add deep links and browser history (#542)
- **opencode:** Package the Nesso desktop plugin (#545)
- **canvas:** Keep viewport stable when canvas resizes (#546)

### Fixes

- **deploy:** Enable cloudflare worker previews (#541)

## 1.0.0-beta.46 — 2026-12-16

### Features

- **ai:** Show edit details in MCP notifications (#538)

### Performance

- **site:** Stabilize landing page loading and cache web assets (#534)

## 1.0.0-beta.45 — 2026-12-15

### Fixes

- **graph:** Fit the viewport during layout and honor filters (#532)

## 1.0.0-beta.44 — 2026-12-15

### Features

- **graph:** Group concepts by map (#531)

## 1.0.0-beta.43 — 2026-12-14

### Breaking Changes

- **mcp:** Serve mcp over a local socket (#523)
  The MCP server no longer accepts HTTP connections or
  access tokens. After updating, press Connect again for each assistant in
  Settings → AI, or replace a manual HTTP entry with the command shown
  under Other clients.
- **graph:** Filter and explore the graph from the inspector (#527)
  filter and explore the graph from the inspector (#527)

### Documentation

- **dev:** Clarify local architecture checks (#524)

### Features

- **search:** Find map notes and share ranking with mcp (#525)
- **mcp:** Connect opencode in one click (#526)

## 1.0.0-beta.42 — 2026-12-12

### Features

- **mcp:** Connect LM Studio in one click (#520)

### Fixes

- **knowledge-graph:** Start new concept groups outside the layout (#515)
- **concept-map:** Skip creation on double-click that clears selection (#516)
- **concept-map:** Show relation groups formed by mcp edits at once (#517)
- **concept-map:** Move focus off hidden connection targets (#518)

## 1.0.0-beta.41 — 2026-12-11

### Breaking Changes

- **plugin:** Ship plugin API 9.0 (#495)
  plugins must declare `nesso.apiVersion` as `"9.0"`,
  `nesso.kind` as `"extension"` and the `panels` capability instead of
  `ui`. `create()` returns `{ commands, panels }` instead of an array of
  actions. `ActionContext`, `ActionState`, `ActionContribution` and
  `ActionIconName` become `ExtensionContext`, `ExtensionState`,
  `Command`/`Panel`/`ExtensionContributions` and `IconName`.
  `NessoOperation` becomes `PluginOperation`. `GraphSnapshot` and
  `WorkspaceMap` are replaced by `MapGraphSnapshot`, `MapSnapshot`,
  `ConceptSnapshot`, `RelationSnapshot` and `RelationTypeSnapshot`.
  Badges, `state.contextId`, `state.revision`,
  `state.conceptPlacementOffset`, `state.history` and `context.mapId` are
  removed, and `notifications.notify` resolves to undefined. The MCP
  plugins result reports `lastError.contributionId` instead of `actionId`.
  `removeConcept` and the `concept.remove` write are removed in favor of
  `deleteConcept` and `concept.delete`, which follow the Delete key on the
  invoked map. New concepts from plugins no longer link to the selected
  concept, and without a position they go below and to the right of the
  lowest concept on the map instead of next to the selected one, and
  `setSelection` takes a `SelectionUpdate` limited to concepts and
  relations.
- **ai:** Remove built-in AI chat (#501)
  the Inspector chat and its provider connections (API
  keys, local models and ChatGPT sign-in) are removed. At startup Nesso
  deletes the saved connections and the conversation, but it doesn't
  revoke access remotely: if you signed in with ChatGPT, disconnect Nesso
  in your ChatGPT settings. Connect an assistant through Settings → AI
  instead. Backups, restore journals and the data-location configuration
  move to version 2 and preferences to version 8, which earlier app
  versions can't read.

### Documentation

- Clarify how to split implementation commits (#492)
- **agents:** Update auto-merge PRs that fall behind main (#500)
- **agents:** Drop trim step from pr command (#502)
- Refresh the site and guides for current features (#514)

### Features

- **ai:** Let MCP read and set relation bends (#506)
- **ai:** Apply visible MCP edits behind an undo toast (#508)
- **concept-map:** Connect concepts to and from relation groups (#511)

### Fixes

- **e2e:** Stabilize notes selection and map actions focus (#489)
- **settings:** Align app and plugin update buttons (#491)
- **plugins:** Keep startup usable when bundled actions fail (#493)
- **store:** Reject duplicate map ids in edit batches (#499)
- **snap:** Avoid waiting on hidden frame paints (#507)
- **e2e:** Wait for all keyboard group relations (#513)

## 1.0.0-beta.40 — 2026-12-10

### Features

- **mcp:** Connect claude desktop and codex in one click (#486)

### Fixes

- **theme:** Keep the splash on the saved appearance (#485)

## 1.0.0-beta.39 — 2026-12-09

### Fixes

- **theme:** Keep native ui on the system appearance (#483)

## 1.0.0-beta.38 — 2026-12-09

### Breaking Changes

- **concept-map:** Remove rearrange command (#465)
  the rearrange button, L shortcut and context menu item
  are removed. Preferences move to format v6, which drops any saved
  `mapRearrange` shortcut.
- **shortcuts:** Merge canvas tab shortcuts into one row (#474)
  preferences store one `canvasTabs` shortcut instead of
  `canvasTab1`–`canvasTab9`; format v6 migrates saved values.

### Documentation

- **release:** Note npm registry delay when verifying (#464)

### Features

- **updates:** Add check for updates and redesign about (#473)
- **scripts:** Add --help to pnpm issue (#479)
- Manage plugins from the workspace tab bar (#472)
- **plugins:** Open plugin details from workspace tabs (#480)

### Fixes

- **files:** Remember the last open folder per format (#468)
- **scripts:** Skip branch name check for fork branches (#477)
- **ui:** Keep notes selection valid after external changes (#481)
- **theme:** Open the desktop window in the saved appearance (#482)

## 1.0.0-beta.37 — 2026-12-04

### Documentation

- **site:** Drop notes plugin and update privacy and examples (#460)
- **site:** Refresh landing screenshot without notes tab (#461)

### Features

- Make keyboard shortcuts editable in Settings (#459)

### Fixes

- **i18n:** Polish simplified chinese translations (#463)

## 1.0.0-beta.36 — 2026-12-01

### Breaking Changes

- **plugins:** Debug local plugin panels through MCP (#454)
  MCP `plugins` items report `lastError` as an object
  with `contentId`, optional `actionId`, `phase` and `message` instead of
  a string.
- **map:** Edit map notes in the inspector (#456)
  plugin API 8 adds `notes` to map snapshots and the
  `map.notes` write; plugins must declare `apiVersion: 8`. The bundled
  Notes plugin is removed and its map notes move into the document.

### Documentation

- Explain how nesso is built with ai (#444)
- **architecture:** Explain when to use a plugin (#452)
- **agents:** Run full e2e suite before opening a PR (#457)

### Features

- **review:** Reveal connections in place and fade between concepts (#446)
- **ai:** Set relation type when connecting through edits (#449)
- **ai:** Report applied changes in MCP edit results (#451)
- **site:** Add privacy page and wrangler config (#453)
- **ui:** Preserve formatting when copying and pasting notes (#455)

### Fixes

- **e2e:** Wait for the sidebar to settle before map drag (#445)

## 1.0.0-beta.35 — 2026-11-30

### Breaking Changes

- **review:** Adopt FSRS-7 and rebuild FSRS-6 progress (#441)
  Review progress records stay at version 2 but are saved
  with the `FSRS-7` model, which adds `stabilityFast` to cards and allows
  fractional `scheduledDays`. Earlier Review versions cannot read them.

### Features

- **concept-map:** Bundle relations sharing an anchor and type (#439)
- **dev:** Add headless UI captures with pnpm snap (#442)

### Fixes

- **mcp:** Preserve approvals across unrelated edits (#438)

## 1.0.0-beta.34 — 2026-11-30

### Breaking Changes

- **app:** Redesign the phone demo and concept inspector (#432)
  preferences move to format v5, which drops the retired `inspector.connections`, `inspector.maps` and `inspector.nodes` section ids. Plugin `preferences.section` operations accept only `sidebar`, `sidebar.pinned-maps`, `sidebar.maps` and `inspector`.

## 1.0.0-beta.33 — 2026-11-28

### Fixes

- **concept-map:** Share frames between groups with the same members (#425)
- **inspector:** Focus the concept when switching maps (#427)

## 1.0.0-beta.32 — 2026-11-27

### Documentation

- **agents:** Add self-improvement rules (#403)
- Reorganize project docs and add guide topic (#415)
- Allow cleanup when merged changes match (#419)

### Features

- **mcp:** Guide agents building plugins (#400)
- **desktop:** Write errors to local log files (#406)
- **perf:** Add graph-size benchmarks and app profiling (#412)

### Fixes

- **sidebar:** Show groups on pinned maps (#399)
- **desktop:** Keep dev data out of the installed profile (#401)

### Performance

- **graph:** Settle the first graph open across frames (#417)
- **store:** Validate only what a batch changes (#418)
- **store:** Scale single-item edits with the active map (#423)

## 1.0.0-beta.31 — 2026-11-26

### Features

- **ui:** Add a formatting toolbar to markdown notes (#398)

## 1.0.0-beta.30 — 2026-11-24

### Features

- **graph:** Show or hide map groups in the overview (#390)
- **mcp:** Show server status in the desktop sidebar (#391)
- **graph:** Show or hide maps in the overview (#395)
- **notes:** Find text in the current note (#396)

### Fixes

- **e2e:** Wait for the safe-mode viewport save (#394)

## 1.0.0-beta.29 — 2026-11-23

### Breaking Changes

- **maps:** Reorder and move maps with drag and drop (#389)
  document record 9 stores pin order in `pinnedMapIds`
  and drops `WorkspaceMap.pinned`. Version 8 records migrate with pins in
  their existing map order; older hosts cannot read version 9.

### Features

- **plugins:** Group installed packages by type

## 1.0.0-beta.28 — 2026-11-21

### Breaking Changes

- **maps:** Group saved maps (#387)
  document record 8 stores map groups and collapse state.
  Version 7 records migrate with no groups; older hosts cannot read
  version 8.

## 1.0.0-beta.27 — 2026-11-20

### Breaking Changes

- **ai:** Require explicit links for new concepts (#386)
  MCP concept creation no longer links to the current selection. Include an explicit relation.connect in the same edit batch to create a link.

### Fixes

- **concept-map:** Make relation grouping deterministic (#385)

## 1.0.0-beta.26 — 2026-11-19

### Features

- **desktop:** Show what's new after upgrades (#384)

## 1.0.0-beta.25 — 2026-11-19

### Breaking Changes

- Rename views to maps and the overview to graph (#382)
  plugin API 7 renames view operations to `map.*`, the
  `view.create`/`view.membership` permissions to `map.create`/
  `map.membership`, `viewGraph` to `mapGraph`, `viewId`/`targetViewId` to
  `mapId`/`targetMapId`, `images.renderView` to `images.renderCanvas`, and
  the plugin storage scope kind `view` to `map`. API 6 plugins must update
  their manifest and rebuild against the current SDK. JSON-LD profile 4
  renames the `View` term and type to `Map`, keeping the same IRI. Document
  record 7 renames `activeViewId`/`savedViews` to `activeMapId`/`maps`,
  preferences 4 renames the view section IDs, and plugin storage 4 renames
  view scopes. Older supported data migrates on read; older hosts cannot
  read the new formats.

### Fixes

- **mcp:** Serve requests without sessions (#381)

## 1.0.0-beta.24 — 2026-11-18

### Breaking Changes

- **concept-map:** Bend relations with a draggable handle (#361)
  plugin API 6 adds view-local relation bends to
  snapshots, the declared `relation.bend` write, and `setRelationBend`.
  API 5 plugins must update their manifest and rebuild against the current
  SDK; bend writes target only the active saved view. JSON-LD profile 3
  and document record 6 preserve per-view bends and migrate older
  supported data without manual curves. Older hosts cannot read the new
  formats.

### Documentation

- **agents:** Clean up branch and worktree after merge (#372)

### Fixes

- **theme:** Apply color scheme before splash (#371)
- **views:** Delete only concepts exclusive to the deleted view (#373)

## 1.0.0-beta.23 — 2026-11-17

### Features

- **concept-map:** Spread relation endpoints along node sides (#367)
- **review:** Add rating undo and streamline practice controls (#368)

### Fixes

- **ai:** Localize relation type labels in reads (#365)
- **electron:** Keep native window chrome on the system appearance (#366)
- **knowledge-graph:** Support pinch-to-zoom on touch screens (#369)
- **labels:** Show character limit feedback (#370)

## 1.0.0-beta.22 — 2026-11-16

### Breaking Changes

- **concept-map:** Add concept strikethrough (#353)
  plugin API 5 adds concept.strikethrough and
  setConceptStrikethrough; API 4 plugins must update their manifest and
  rebuild against the current SDK.
- **themes:** Support dark themes (#354)
  themes must provide `colors.light` and `colors.dark`
  palettes, each with the new `shadow` token. Plugin API 5 also exposes
  the resolved `colorScheme` to plugins. Theme plugins must update their
  definitions and rebuild against the current SDK.
- **themes:** Adapt preset concept colors to the theme (#357)
  adapt preset concept colors to the theme (#357)

### Features

- **concept-map:** Create linked concepts on empty canvas drops (#352)

### Fixes

- **concept-map:** Frame the initial map only once the canvas has a size (#347)
- **ai:** Expose saved-view presentation edits (#351)
- **e2e:** Wait for initial framing before image export (#356)
- **e2e:** Await saved framing before corrupt records reload (#358)

## 1.0.0-beta.21 — 2026-11-13

### Features

- **notes:** Add inline code formatting (#342)

### Fixes

- **updates:** Check for updates after startup completes (#343)

## 1.0.0-beta.20 — 2026-11-13

### Fixes

- **plugins:** Report loading timeout context (#341)

## 1.0.0-beta.19 — 2026-11-13

### Fixes

- **ci:** Match linux update checks to package type (#340)

## 1.0.0-beta.18 — 2026-11-13

### Fixes

- **overview:** Improve label scaling, framing and rendering (#335)
- **overview:** Place imported concepts beside their neighbors (#339)
- **updates:** Recover from failed and stalled updates (#337)

## 1.0.0-beta.17 — 2026-11-13

### Documentation

- **site:** Refresh page titles and descriptions for search

### Features

- **site:** Declare site name for search and social previews

### Fixes

- **plugins:** Retain incompatible plugin records without blocking (#332)
- **notes:** Keep concept undo local while editing (#333)
- **ai:** Version persisted connection records (#329)
- **plugins:** Version installed plugin records (#330)
- **storage:** Version data location configuration (#331)
- **import:** Preserve graph-only files without creating views (#334)

## 1.0.0-beta.16 — 2026-11-12

### Breaking Changes

- **views:** Move concept presentation into saved views (#316)
  move concept presentation into saved views (#316)

### Features

- **views:** Bring existing concepts into a view (#317)
- **views:** Add an overview renderer for the whole graph (#319)

### Fixes

- **review:** Localize relation labels (#325)

## 1.0.0-beta.15 — 2026-11-11

### Documentation

- **agents:** Fetch and start from origin/main before work
- **site:** Explain plugin isolation in the plugins section
- **readme:** Add faq on data, sync, ai and plugins

### Features

- **chat:** Add copy, retry and response stats (#305)
- **plugins:** Render declared access as chips and capability rows (#307)
- **graph:** Reconnect grouped relations from their anchor (#309)
- **desktop:** Add persistent interface zoom (#311)

## 1.0.0-beta.14 — 2026-11-10

### Features

- **review:** Render notes as markdown and polish ratings (#295)

## 1.0.0-beta.13 — 2026-11-10

### Features

- **import:** Create and activate a view on json import (#292)

### Fixes

- **import:** Update harness for view.create access (#293)

## 1.0.0-beta.12 — 2026-11-10

### Features

- **review:** Cue relation types in recall prompts (#285)
- **chat:** Render markdown tables (#287)
- **chat:** Highlight code blocks (#288)
- **release:** Unify app and plugin publishing (#289)
- **notes:** Restore scroll position per view on reopen (#290)
- **notes:** Add task lists and refine markdown spacing (#291)

## 1.0.0-beta.11 — 2026-11-09

### Fixes

- **ai:** Link batch-added concepts to the turn's initial selection (#281)
- **concept-map:** Downscale oversized png exports (#282)

## 1.0.0-beta.10 — 2026-11-09

### Fixes

- **concept-map:** Let grouped concepts anchor other groups (#280)

## 1.0.0-beta.9 — 2026-11-09

### Features

- **backup:** Add automatic backups with custom folders (#279)

### Fixes

- **plugins:** List skipped plugins clearly in the startup warning (#276)
- **plugins:** Recover unresponsive panels (#277)

## 1.0.0-beta.8 — 2026-11-08

### Fixes

- **site:** Drop screenshot frame and serve webp (#274)

## 1.0.0-beta.7 — 2026-11-06

### Documentation

- **readme:** Refresh screenshot with relation groups (#273)

### Features

- **intro:** Keep example graph optional and show real tabs (#271)

## 1.0.0-beta.6 — 2026-11-06

### Documentation

- **plugins:** Add agent workflow and landing prompt (#268)

### Features

- **concept-map:** Add automatic relation groups (#269)
- **plugins:** Separate private storage by provenance (#263)
- **ai:** Let mcp agents propose local plugins (#266)

### Fixes

- **splash:** Prevent font swaps during startup (#262)
- **site:** Clarify italian editing description (#264)

## 1.0.0-beta.5 — 2026-11-05

### Features

- **mobile:** Add responsive demo showcase (#256)

### Fixes

- **site:** Use fixed dark brand mark in header and footer (#261)

### Performance

- **plugins:** Reuse panel shell across plugin switches (#258)
- **plugins:** Preload and retain built-in panel modules (#260)

## 1.0.0-beta.4 — 2026-11-04

### Documentation

- **readme:** Refresh screenshot for current ui

### Features

- **intro:** Guide users through relations, views and review (#254)
- **site:** Redesign landing around learning and connected knowledge (#255)

## 1.0.0-beta.3 — 2026-11-04

### Features

- **kernel:** Refresh theme tokens and shared node metrics (#253)

## 1.0.0-beta.2 — 2026-11-04

### Documentation

- **readme:** Refresh app screenshot (#235)

### Features

- **concept-map:** Reconnect shared relation endpoints together (#237)
- **plugins:** Allow toggling bundled actions (#248)
- **plugins:** Show ui actions as canvas tabs (#249)
- **export:** Add permission-checked PNG view export (#251)

### Fixes

- Address project review findings (#236)
- Harden host recovery, plugin errors, and electron fuses (#238)
- Harden batch, chat and review data safety (#242)
- **desktop:** Handle tab shortcuts inside plugin panels (#250)

### Performance

- Remove per-frame work from hot interaction paths (#241)
- **plugins:** Speed up panel loading and tab switching (#243)
- **plugins:** Reuse panel frames across view changes (#244)
- **plugins:** Cache badges and remove panel fade (#246)

## 1.0.0-beta.1 — 2026-11-02

### Features

- **site:** Add umami analytics with download events (#228)
- **ui:** Expose view actions and refine canvas controls (#231)
- **search:** Add global search dialog (#232)
- **plugins:** Add action badges with review count (#233)

### Fixes

- **site:** Hide graph on mobile to avoid squashed render (#226)
- **canvas:** Prevent native text selection during shift box-select (#227)
- **updates:** Delay quitAndInstall so restart feedback is visible (#234)

## 1.0.0-alpha.34 — 2026-11-01

### Features

- **mcp:** Persist server intent and autostart (#223)
- **backup:** Add manual backup and restore (#224)

### Fixes

- **vocab:** Localize vocabulary relation labels (#222)
- **desktop:** Integrate native application menus (#225)

## 1.0.0-alpha.33 — 2026-10-31

### Features

- **i18n:** Rename general graph to overview (#217)
- **notes:** Add markdown editing with lists and links (#220)

### Fixes

- **review:** Constrain panel height and balance padding (#218)
- **i18n:** Use overview for general graph labels

## 1.0.0-alpha.32 — 2026-10-30

### Features

- **theme:** Add mist cool light theme (#215)
- **review:** Add FSRS spaced repetition plugin (#216)

## 1.0.0-alpha.31 — 2026-10-30

No user-facing changes.

## 1.0.0-alpha.30 — 2026-10-30

### Features

- **plugin:** Add isolated central UI panels (#212)

## 1.0.0-alpha.29 — 2026-10-29

No user-facing changes.

## 1.0.0-alpha.28 — 2026-10-29

### Documentation

- **readme:** Add learning graph screenshot
- **readme:** Add border to screenshot

### Features

- **updates:** Replace reminders with an update bar (#210)

### Fixes

- **desktop:** Restore windows on their saved monitor (#209)

## 1.0.0-alpha.27 — 2026-10-28

### Documentation

- Refresh product descriptions across app and site

## 1.0.0-alpha.26 — 2026-10-28

### Documentation

- **site:** Remove ai from descriptions and demo label

### Features

- **inspector:** Add invert direction button for relations
- **canvas:** Fade selected edge handles to reveal arrow

## 1.0.0-alpha.25 — 2026-10-27

### Features

- **graph:** Add bold and italic shortcuts for nodes
- **ai:** Add bundled docs and chat activity (#202)
- **plugin:** Streamline authoring and example releases (#204)

### Fixes

- **plugin:** Build example from local SDK artifact

## 1.0.0-alpha.24 — 2026-10-26

### Documentation

- **readme:** Clarify desktop-only plugin installation

### Features

- **graph:** Add bold and italic node emphasis (#201)

## 1.0.0-alpha.23 — 2026-10-26

### Fixes

- **test:** Link release fixture dependencies directly on windows

## 1.0.0-alpha.22 — 2026-10-26

### Breaking Changes

- **plugin:** Rename npm scope from @nesso to @nesso-how
  rename npm scope from @nesso to @nesso-how

### Documentation

- **agents:** Drop readmes from supported behavior sources

### Features

- **plugins:** Add npm discovery and lifecycle management (#200)
- **plugin:** Add optional action icons to view actions
- **vocab:** Extend base vocabulary to ten relation types
- **plugins:** Add paper theme and clarify desktop-only features

### Fixes

- **desktop:** Remember window size and position
- **startup:** Cover plugin loading with the splash
- **desktop:** Refresh maximized state after resizing
- **plugins:** Retain updated state across batch targets
- **plugin:** Add repository metadata for npm provenance

## 1.0.0-alpha.21 — 2026-10-21

### Fixes

- **build:** Quote workspace filter for windows

## 1.0.0-alpha.20 — 2026-10-21

### Features

- **splash:** Show on every launch except refresh

### Fixes

- **desktop:** Compile workspace errors and verify packaged startup

## 1.0.0-alpha.19 — 2026-10-21

### Breaking Changes

- **plugins:** Ship themes and vocabs as data
  ship themes and vocabs as data
- **plugins:** Remove the reads declaration
  remove the reads declaration
- **plugins:** Narrow action writes to content ops
  narrow action writes to content ops
- **plugins:** Drop styles field and view.activate write
  drop styles field and view.activate write

### Documentation

- **agents:** Add pragmatic design guidance

### Features

- **plugins:** Isolate execution and add desktop npm acquisition (#198)
- **inspector:** Add view-wide concept color input
- **graph:** Add canvas shortcuts and shortcuts reference
- **splash:** Add first-run logo splash before intro (#199)

### Fixes

- **canvas:** Drop group selection outline

## 1.0.0-alpha.18 — 2026-10-15

### Features

- **inspector:** Auto-grow concept description textarea

## 1.0.0-alpha.17 — 2026-10-15

### Features

- **concept:** Add color picker with multi-select and seed colors

## 1.0.0-alpha.16 — 2026-10-14

### Features

- **app:** Delete shared concepts with view
- **plugin:** Route full-view delete to view dialog
- **concept-map:** Link creation to selection and confirm full delete
- **plugin:** Cap concept label length in renderer
- **app:** Pass concept label limit to renderer
- **concept-map:** Edit concept labels inline

## 1.0.0-alpha.15 — 2026-10-13

### Documentation

- **ai:** Require paid plan for chatgpt sign-in

### Features

- **intro:** Preview the real inspector without writes
- **concept-map:** Reveal the rest of the graph as context
- **chat:** Apply AI edits directly with undo and summaries

### Fixes

- **app:** Keep unsaved-changes handling during the intro
- **i18n:** Capitalize the preview label in English
- **concept-map:** Block concept creation when interactions are locked
- **export:** Notify only after save picker confirms download
- **concept-map:** Ease out graph framing in intro

## 1.0.0-alpha.14 — 2026-10-12

### Features

- **i18n:** Add simplified chinese and localized seeds
- **site:** Add localized pages and language detection
- **intro:** Add guided introduction and About page
- **concepts:** Add optional descriptions
- **seed:** Add concept descriptions in en, it, zh

### Fixes

- **graph:** Preserve parallel relations through import and restore
- **site:** Reduce flicker when switching languages
- **site:** Inline styles to prevent unstyled graph flashes
- **i18n:** Correct Italian and Chinese translations
- **i18n:** Polish italian and chinese copy
- **assets:** Adapt favicon to browser color scheme
- **app:** Capitalize tab title

## 1.0.0-alpha.13 — 2026-10-12

### Features

- **i18n:** Add simplified chinese and localized seeds (#195)
- **concept-map:** Add copy, cut and paste actions

## 1.0.0-alpha.12 — 2026-10-12

### Documentation

- **readme:** Trim header badges and use app icon

### Features

- **inspector:** Remember active tab and default to details
- **data:** Move local data directory without restart

### Fixes

- **inspector:** Persist inspector open state

## 1.0.0-alpha.11 — 2026-10-11

### Features

- **persistence:** Use indexeddb on web and files on desktop

## 1.0.0-alpha.10 — 2026-10-10

### Fixes

- **release:** Exclude build tooling from universal mac app

## 1.0.0-alpha.9 — 2026-10-10

### Documentation

- **readme:** Clarify desktop app and web demo

### Features

- **release:** Generate changelog and shared release notes
- **downloads:** Detect platform and build universal mac app
- **site:** Add llms documentation index

Release notes are generated from Conventional Commits by `pnpm release`.

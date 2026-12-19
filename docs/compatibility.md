# Compatibility and migrations

Nesso's data formats don't all change with each app release, so their versions are separate from the app version and the plugin API. Support for older data works in one direction only, which means an older app might not read newer data or run newer plugins.

## Data

New releases keep the migration steps they need to read valid data in supported older formats, and startup and backup restoration use the same steps for the app's persisted records. If a record has an unknown version or is malformed, Nesso reports it instead of silently overwriting it.

When startup upgrades a persisted record, it first saves a backup of the originals and then writes the new version. If that backup fails, the upgrade is not saved. The backup leaves out only unreadable records that the user has confirmed replacing. Reading or converting a file in memory needs no backup because it leaves the source unchanged.

Migrations preserve saved information and its meaning. The only exception is older data removed by a documented retention policy, as in [Review's progress records](../plugins/review/README.md#api).

Plugins own their private data formats and migrations. When the host migrates storage records, it keeps plugin payloads intact without interpreting their fields or upgrading the plugin's code. The only reader is the document migration that copies map notes from the retired bundled Notes plugin into the document, which leaves those records in place.

## Plugin API

A plugin declares `apiVersion` as a `"major.minor"` string, and one version covers extensions, themes, and vocabularies. Nesso loads a plugin when its major matches the host's and its minor is not newer. It has no adapters or feature negotiation, and earlier majors have no promised support period. If a plugin targets an unsupported version, Nesso doesn't load it but keeps its installed record and private data.

An `apiVersion` describes the complete contract, including behavior and permissions. Additions, such as optional snapshot fields, operations, capabilities, methods, contribution types, or values in an open list, bump the minor, so existing plugins keep working on newer hosts. Any change that can break an existing plugin bumps the major. Release notes explain incompatible changes and any plugin updates they require. An API update does not grant extra permissions or migrate private plugin data.

The contract covers the public exports of `@nesso-how/plugin`, the manifest, the host behavior and permissions that plugins can observe through them, wherever the host implements them, and the implicit contracts below. A change to any of them bumps `pluginApiVersion` in [the runtime](../packages/plugin/src/runtime.ts) in the same pull request. The host owns the runtime and its message protocol, so changes that plugins cannot observe through the SDK need no bump.

Plugins must tolerate values they don't know in open lists: selection kinds, error codes, and locales. Contracts that aren't in the declarations follow the same version:

| Contract                   | Addition | Removal or change                                                        |
| -------------------------- | -------- | ------------------------------------------------------------------------ |
| React supplied by the host | None     | A React major is an API major. React minors and patches are not changes. |
| Theme tokens               | Minor    | Major, because `@nesso-how/ui` bundled into older panels reads them      |
| Locales                    | Minor    | Major                                                                    |
| Icons                      | Minor    | Visual only, because unknown names show a default icon                   |

Concept, relation, relation-type, and map IDs are opaque to plugins, and existing IDs never change format because plugins store them in private data. New kinds of entities may use new formats.

## Downgrades and backups

Neither the app nor plugins convert newer data back to an older format automatically, so returning to an older version requires the originals or a backup from before the upgrade that the older version can read. That snapshot leaves out any changes made after it was saved. For plugins, a matching `apiVersion` does not guarantee that an older plugin can read private data written by a newer one.

An app backup contains the document and its workspace, preferences, and private plugin data, but it leaves out other files in the data folder and installed plugin packages. Restoring a backup therefore brings back saved data without restoring the whole installation or earlier plugin code.

Installed packages and data-location configuration are device-local records. Before upgrading one of them, Nesso saves a copy of the original next to it, in the desktop profile or the web package store, and these copies aren't part of app backups or data-folder transfers. See the [data folder layout](architecture.md#from-memory-to-disk) and the format index below.

## Data formats

A format gets its own version when its meaning must be preserved and it can outlive the code that wrote it or pass between components that update independently. That version changes whenever the format's structure or meaning requires an explicit conversion. Structures that always change together can share a version, while disposable state such as window geometry can stay unversioned if falling back to defaults is an acceptable recovery.

Each module validates and converts the formats it uses, and the table below links to that code. "No migrations yet" means the format is versioned but has no conversion steps. "Not versioned" means the format has no version field. Keep retired formats in the index, marked as retired, so their file or record names are never reused for a different format. When retiring a record, also migrate every format that still references it, such as backups and transfer or restore journals, and clean up copies those journals may have left in inactive folders.

| Format or contract                                        | Current schema                                                                                                                   | Migrations                                                                      |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| JSON-LD profile (export, import, clipboard, stored graph) | [Profile](../packages/schema/README.md#json-ld-profile) and [parser](../packages/schema/src/jsonld.ts)                           | [Schema migrations](../packages/schema/src/migrations.ts)                       |
| Document record                                           | [Envelope](../src/store/migrations.ts), [graph](../packages/schema/src/types.ts), [workspace and view](../src/store/settings.ts) | [Store migrations](../src/store/migrations.ts)                                  |
| Preferences record                                        | [Envelope](../src/store/migrations.ts) and [settings](../src/store/settings.ts)                                                  | [Store migrations](../src/store/migrations.ts)                                  |
| Conversation record (retired)                             | None. [Startup cleanup](../electron/persistence/chat-cleanup.ts) deletes `conversation.json`                                     | Not applicable                                                                  |
| Plugin data envelope                                      | [Storage schema](../src/store/plugin-storage.ts)                                                                                 | [Store migrations](../src/store/migrations.ts)                                  |
| Sync operation payload                                    | [Operation schema](../packages/sync/src/formats.ts)                                                                              | No migrations yet                                                               |
| Sync snapshot payload                                     | [Snapshot schema](../packages/sync/src/formats.ts)                                                                               | No migrations yet                                                               |
| Sync folder (root, device records, log segments)          | [Folder schemas](../shared/sync.ts)                                                                                              | No migrations yet. Devices pause on a newer version                             |
| Local sync record (`sync.json`)                           | [Record schema](../shared/sync.ts)                                                                                               | No migrations yet                                                               |
| Backup envelope                                           | [Backup schema](../shared/backup.ts)                                                                                             | [Store migrations](../src/store/migrations.ts), which also migrate its records  |
| Plugin API, theme and vocabulary definitions              | [Manifest and runtime schemas](../packages/plugin/src/runtime.ts)                                                                | Not applicable. Plugins from another major or a newer minor are rejected        |
| Review private data                                       | [Progress schema](../plugins/review/src/progress.ts)                                                                             | [Review migrations](../plugins/review/src/migrations.ts)                        |
| Backup folder configuration                               | [Configuration schema](../electron/persistence/automatic-backups.ts)                                                             | No migrations yet                                                               |
| Record replacement journal                                | [Journal schema](../electron/persistence/record-replacement.ts)                                                                  | [Journal migrations](../electron/persistence/migrations.ts)                     |
| Window zoom                                               | [Zoom schema](../electron/shell/zoom.ts)                                                                                         | No migrations yet                                                               |
| Startup appearance                                        | [Appearance schema](../electron/shell/appearance.ts)                                                                             | No migrations yet                                                               |
| AI connections and credentials (retired)                  | None. [Startup cleanup](../electron/persistence/chat-cleanup.ts) deletes `ai-connections.enc`                                    | Not applicable                                                                  |
| Data location and transfer journal                        | [Configuration schema](../electron/persistence/data-location/index.ts)                                                           | [Data location migrations](../electron/persistence/data-location/migrations.ts) |
| Installed plugin envelope                                 | [Record reader](../shared/plugin-installation/storage.ts) and [package verification](../packages/plugin/src/package.ts)          | [Installed plugin migrations](../shared/plugin-installation/migrations.ts)      |
| Web package store (IndexedDB `nesso-plugins`)             | Installed plugin envelopes in the [web records](../src/plugins/bridge.ts)                                                        | No migrations yet                                                               |
| Desktop log entries                                       | [Log entry schema](../shared/logs.ts)                                                                                            | No migrations yet                                                               |
| Window geometry                                           | [Window state schema](../electron/shell/window-state.ts)                                                                         | Not versioned                                                                   |
| Latest launched desktop version                           | [Version reader](../electron/shell/release-launch.ts)                                                                            | Not versioned                                                                   |

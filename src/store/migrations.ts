import { z } from 'zod'
import {
  iriSchema,
  migratePresetColor,
  newIri,
  parseGraph,
  serializeGraph,
} from '@nesso-how/schema'
import { checkMessageSize, pluginStorageLimits } from '@nesso-how/plugin/runtime'
import { viewportKey } from '@nesso-how/core'
import { defaultCanvasTabOrder, fail, parseSettings, preferencesSchema } from './settings.ts'
import { findPluginStorage, parsePluginStorage } from './plugin-storage.ts'
import { backupSchema, backupVersion, type Backup } from '../../shared/backup.ts'
import { persistenceSections } from '../../shared/persistence.ts'

const documentV1 = z.strictObject({
  version: z.literal(1),
  graph: z.unknown(),
  workspace: z.unknown(),
})
const documentV2 = z.strictObject({
  version: z.literal(2),
  documentId: iriSchema,
  graph: z.unknown(),
  workspace: z.unknown(),
})
const documentV3 = documentV2.extend({ version: z.literal(3) })
const documentV4 = documentV2.extend({ version: z.literal(4) })
const documentV5 = documentV2.extend({ version: z.literal(5) })
const documentV6 = documentV2.extend({ version: z.literal(6) })
const documentV7 = documentV2.extend({ version: z.literal(7) })
const documentV8 = documentV2.extend({ version: z.literal(8) })
const documentV9 = documentV2.extend({ version: z.literal(9) })
const documentV10 = documentV2.extend({ version: z.literal(10) })
const documentV11 = documentV2.extend({ version: z.literal(11) })
const documentV12 = documentV2.extend({ version: z.literal(12), view: z.unknown() })
export const documentVersion = 13
const documentV13 = documentV12.extend({ version: z.literal(documentVersion) })
const workspaceV2 = z.looseObject({
  savedViews: z.array(z.looseObject({ conceptIds: z.array(z.string()) })),
})
const workspaceV3 = z.looseObject({
  activeViewId: z.string().nullable(),
  viewports: z.record(z.string(), z.unknown()),
})
const workspaceV4 = z.looseObject({
  savedViews: z.array(z.looseObject({ members: z.array(z.unknown()) })),
})
const workspaceV6 = z.looseObject({ activeViewId: z.unknown(), savedViews: z.unknown() })
const workspaceV7 = z.strictObject({
  activeMapId: z.unknown(),
  maps: z.unknown(),
  viewports: z.unknown(),
})
const workspaceV8 = z.looseObject({
  maps: z.array(z.looseObject({ id: z.unknown(), pinned: z.boolean() })),
  pinnedMapIds: z.never().optional(),
})
const workspaceV9 = z.looseObject({ maps: z.array(z.looseObject({ id: z.string() })) })
const workspaceV11 = z.strictObject({
  activeMapId: z.unknown(),
  maps: z.unknown(),
  pinnedMapIds: z.unknown(),
  mapGroups: z.unknown(),
  collapsedMapGroupIds: z.unknown().optional(),
  graphFilterTerms: z.unknown().optional(),
  collapsedFilterGroupIds: z.unknown().optional(),
  viewports: z.unknown(),
})
const retiredNote = z.strictObject({ version: z.literal(1), text: z.string() })
const legacySections = new Map([
  ['sidebar.pinned-views', 'sidebar.pinned-maps'],
  ['sidebar.views', 'sidebar.maps'],
  ['inspector.views', 'inspector.maps'],
])
const preferencesV7Fields = preferencesSchema.extend({
  inspectorTab: z.enum(['details', 'chat']).optional(),
})
const preferencesV6Fields = preferencesV7Fields
  .omit({ disabledBundledExtensions: true })
  .extend({ disabledBundledActionPlugins: preferencesSchema.shape.disabledBundledExtensions })
const legacyPreferences = preferencesV6Fields.extend({
  collapsedSections: z.array(z.string()).optional(),
})
const versionSchema = z.object({ version: z.number().int().positive() })
const preferencesV1 = z.strictObject({
  version: z.literal(1),
  preferences: legacyPreferences.omit({ disabledBundledActionPlugins: true, canvasTabOrder: true }),
})
const preferencesV2 = z.strictObject({
  version: z.literal(2),
  preferences: legacyPreferences.omit({ canvasTabOrder: true }),
})
const preferencesV3 = z.strictObject({ version: z.literal(3), preferences: legacyPreferences })
const preferencesV4 = z.strictObject({ version: z.literal(4), preferences: legacyPreferences })
const retiredSections = new Set(['inspector.nodes', 'inspector.connections', 'inspector.maps'])
const preferencesV5 = z.strictObject({
  version: z.literal(5),
  preferences: preferencesV6Fields.extend({
    shortcuts: z.record(z.string(), z.string()).optional(),
  }),
})
const preferencesV6 = z.strictObject({ version: z.literal(6), preferences: preferencesV6Fields })
const preferencesV7 = z.strictObject({ version: z.literal(7), preferences: preferencesV7Fields })
export const preferencesVersion = 8
const preferencesV8 = z.strictObject({
  version: z.literal(preferencesVersion),
  preferences: preferencesSchema,
})

const legacyCanvasTab = /^canvasTab[1-9]$/

function migrateCanvasTabShortcuts(shortcuts: Readonly<Record<string, string>>) {
  const canvasTabs = [1, 2, 3, 4, 5, 6, 7, 8, 9]
    .map((digit) => shortcuts[`canvasTab${digit}`])
    .find((value, index) => value?.endsWith(`+${index + 1}`))
  return {
    ...Object.fromEntries(
      Object.entries(shortcuts).filter(([action]) => !legacyCanvasTab.test(action)),
    ),
    ...(canvasTabs && { canvasTabs: `${canvasTabs.slice(0, -1)}1` }),
  }
}

export function migratePreferences(value: unknown): z.infer<typeof preferencesV8> {
  const { version } = parseSettings(versionSchema, value)
  switch (version) {
    case 1:
      return migratePreferences({ ...parseSettings(preferencesV1, value), version: 2 })
    case 2: {
      const saved = parseSettings(preferencesV2, value)
      return migratePreferences({
        version: 3,
        preferences: { ...saved.preferences, canvasTabOrder: [...defaultCanvasTabOrder] },
      })
    }
    case 3: {
      const { preferences } = parseSettings(preferencesV3, value)
      const { collapsedSections, ...rest } = preferences
      return migratePreferences({
        version: 4,
        preferences:
          collapsedSections === undefined
            ? rest
            : {
                ...rest,
                collapsedSections: collapsedSections.map((id) => legacySections.get(id) ?? id),
              },
      })
    }
    case 4: {
      const { preferences } = parseSettings(preferencesV4, value)
      const { collapsedSections, ...rest } = preferences
      return migratePreferences({
        version: 5,
        preferences:
          collapsedSections === undefined
            ? rest
            : {
                ...rest,
                collapsedSections: collapsedSections.filter((id) => !retiredSections.has(id)),
              },
      })
    }
    case 5: {
      const { preferences } = parseSettings(preferencesV5, value)
      const { mapRearrange: _mapRearrange, ...shortcuts } = preferences.shortcuts ?? {}
      return migratePreferences({
        version: 6,
        preferences: preferences.shortcuts
          ? { ...preferences, shortcuts: migrateCanvasTabShortcuts(shortcuts) }
          : preferences,
      })
    }
    case 6: {
      const { preferences } = parseSettings(preferencesV6, value)
      const { disabledBundledActionPlugins, ...rest } = preferences
      return migratePreferences({
        version: 7,
        preferences:
          disabledBundledActionPlugins === undefined
            ? rest
            : { ...rest, disabledBundledExtensions: disabledBundledActionPlugins },
      })
    }
    case 7: {
      const { inspectorTab: _inspectorTab, ...preferences } = parseSettings(
        preferencesV7,
        value,
      ).preferences
      return migratePreferences({ version: 8, preferences })
    }
    case preferencesVersion:
      return parseSettings(preferencesV8, value)
    default:
      return fail('version', 'Unsupported preferences version')
  }
}

const pluginStorageV1 = z.strictObject({
  version: z.literal(1),
  documentId: iriSchema,
  plugins: z.array(
    z.strictObject({
      pluginId: z.string(),
      revision: z.unknown(),
      records: z.array(
        z.strictObject({
          key: z.string(),
          conceptId: z.string().max(2048).optional(),
          value: z.unknown(),
        }),
      ),
    }),
  ),
})

const pluginStorageV2 = z.strictObject({
  version: z.literal(2),
  documentId: iriSchema,
  plugins: z.array(
    z.strictObject({ pluginId: z.string(), revision: z.unknown(), records: z.unknown() }),
  ),
})

const pluginStorageV3 = z.strictObject({
  version: z.literal(3),
  documentId: iriSchema,
  plugins: z.array(
    z.looseObject({
      records: z.array(z.looseObject({ scope: z.looseObject({ kind: z.unknown() }).optional() })),
    }),
  ),
})

export function migratePluginStorage(value: unknown): unknown {
  checkMessageSize(value, pluginStorageLimits.total)
  const { version } = parseSettings(versionSchema, value)
  switch (version) {
    case 1: {
      const saved = parseSettings(pluginStorageV1, value)
      return migratePluginStorage({
        ...saved,
        version: 2,
        plugins: saved.plugins.map((entry) => ({
          ...entry,
          records: entry.records.map(({ conceptId, ...record }) =>
            conceptId === undefined
              ? record
              : { ...record, scope: { kind: 'concept', id: conceptId } },
          ),
        })),
      })
    }
    case 2: {
      const saved = parseSettings(pluginStorageV2, value)
      return migratePluginStorage({
        ...saved,
        version: 3,
        plugins: saved.plugins.map(({ pluginId, ...entry }) => ({
          pluginId,
          local: false,
          ...entry,
        })),
      })
    }
    case 3: {
      const saved = parseSettings(pluginStorageV3, value)
      return {
        ...saved,
        version: 4,
        plugins: saved.plugins.map((entry) => ({
          ...entry,
          records: entry.records.map((record) =>
            record.scope?.kind === 'view'
              ? { ...record, scope: { ...record.scope, kind: 'map' } }
              : record,
          ),
        })),
      }
    }
    case 4:
      return value
    default:
      return fail('version', 'Unsupported plugin storage version')
  }
}

const backupV1 = backupSchema.extend({
  version: z.literal(1),
  records: z.record(z.enum([...persistenceSections, 'conversation']), z.unknown()),
})

export function migrateBackup(value: unknown): Backup {
  const { version } = parseSettings(versionSchema, value)
  switch (version) {
    case 1: {
      const { records, ...backup } = parseSettings(backupV1, value)
      const { conversation: _conversation, ...kept } = records
      return migrateBackup({ ...backup, version: 2, records: kept })
    }
    case backupVersion:
      return parseSettings(backupSchema, value)
    default:
      return fail('version', 'Unsupported backup version')
  }
}

function retiredNotesPluginMapNotes(
  readPluginStorage: () => unknown,
  documentId: string,
): Map<string, string> {
  let storage: ReturnType<typeof parsePluginStorage> | undefined
  try {
    const value = readPluginStorage()
    storage = value === undefined ? undefined : parsePluginStorage(migratePluginStorage(value))
  } catch {
    return fail('workspace.maps', 'Map notes cannot be restored from unreadable plugin storage')
  }
  if (storage?.documentId !== documentId) return new Map()
  const records = findPluginStorage(storage.plugins, '@nesso-how/notes', false)?.records ?? []
  return new Map(
    records.flatMap(({ key, scope, value }) => {
      const text = retiredNote.safeParse(value).data?.text
      return key === 'notes' && scope?.kind === 'map' && text ? [[scope.id, text] as const] : []
    }),
  )
}

export function migrateDocument(
  value: unknown,
  readPluginStorage: () => unknown,
): z.infer<typeof documentV13> {
  const { version } = parseSettings(versionSchema, value)
  const next = (migrated: unknown) => migrateDocument(migrated, readPluginStorage)
  switch (version) {
    case 1: {
      const saved = parseSettings(documentV1, value)
      return next({ ...saved, version: 2, documentId: newIri() })
    }
    case 2: {
      const saved = parseSettings(documentV2, value)
      if (saved.graph === null) return next({ ...saved, version: 3 })
      const { graph, maps: views } = parseGraph(saved.graph)
      const workspace = parseSettings(workspaceV2, saved.workspace)
      const presentation = new Map(views[0]?.members.map((member) => [member.id, member]))
      const members = (ids: readonly string[]) =>
        ids.map((id) => presentation.get(id) ?? { id, position: { x: 0, y: 0 } })
      const listed = new Set(workspace.savedViews.flatMap(({ conceptIds }) => conceptIds))
      const unsorted = graph.concepts.flatMap(({ id }) => (listed.has(id) ? [] : [id]))
      return next({
        ...saved,
        version: 3,
        graph: serializeGraph(graph),
        workspace: {
          ...workspace,
          savedViews: [
            ...workspace.savedViews.map(({ conceptIds, ...view }) => ({
              ...view,
              members: members(conceptIds),
            })),
            ...(unsorted.length
              ? [{ id: newIri(), name: 'Unsorted', members: members(unsorted), pinned: false }]
              : []),
          ],
        },
      })
    }
    case 3: {
      const saved = parseSettings(documentV3, value)
      const workspace =
        saved.workspace === null ? null : parseSettings(workspaceV3, saved.workspace, 'workspace')
      return next({
        ...saved,
        version: 4,
        workspace: workspace && {
          ...workspace,
          viewports: Object.fromEntries(
            Object.entries(workspace.viewports).map(([rendererId, viewport]) => [
              viewportKey(rendererId, workspace.activeViewId),
              viewport,
            ]),
          ),
        },
      })
    }
    case 4: {
      const saved = parseSettings(documentV4, value)
      const workspace =
        saved.workspace === null ? null : parseSettings(workspaceV4, saved.workspace)
      return next({
        ...saved,
        version: 5,
        workspace: workspace && {
          ...workspace,
          savedViews: workspace.savedViews.map((view) => ({
            ...view,
            members: view.members.map(migratePresetColor),
          })),
        },
      })
    }
    case 5:
      return next({ ...parseSettings(documentV5, value), version: 6 })
    case 6: {
      const saved = parseSettings(documentV6, value)
      if (saved.workspace === null) return next({ ...saved, version: 7 })
      const { activeViewId, savedViews, ...workspace } = parseSettings(
        workspaceV6,
        saved.workspace,
        'workspace',
      )
      return next({
        ...saved,
        version: 7,
        workspace: { activeMapId: activeViewId, maps: savedViews, ...workspace },
      })
    }
    case 7: {
      const saved = parseSettings(documentV7, value)
      const workspace =
        saved.workspace === null ? null : parseSettings(workspaceV7, saved.workspace, 'workspace')
      return next({
        ...saved,
        version: 8,
        workspace: workspace && { ...workspace, mapGroups: [] },
      })
    }
    case 8: {
      const saved = parseSettings(documentV8, value)
      const workspace =
        saved.workspace === null ? null : parseSettings(workspaceV8, saved.workspace, 'workspace')
      return next({
        ...saved,
        version: 9,
        workspace: workspace && {
          ...workspace,
          maps: workspace.maps.map(({ pinned: _pinned, ...map }) => map),
          pinnedMapIds: workspace.maps.flatMap(({ id, pinned }) => (pinned ? [id] : [])),
        },
      })
    }
    case 9: {
      const saved = parseSettings(documentV9, value)
      if (saved.workspace === null) return next({ ...saved, version: 10 })
      const workspace = parseSettings(workspaceV9, saved.workspace, 'workspace')
      const notes = retiredNotesPluginMapNotes(readPluginStorage, saved.documentId)
      return next({
        ...saved,
        version: 10,
        workspace: {
          ...workspace,
          maps: workspace.maps.map((map) =>
            notes.has(map.id) ? { ...map, notes: notes.get(map.id) } : map,
          ),
        },
      })
    }
    case 10:
      return next({ ...parseSettings(documentV10, value), version: 11 })
    case 11: {
      const saved = parseSettings(documentV11, value)
      if (saved.workspace === null) return next({ ...saved, version: 12, view: null })
      const { maps, pinnedMapIds, mapGroups, ...view } = parseSettings(
        workspaceV11,
        saved.workspace,
        'workspace',
      )
      return next({ ...saved, version: 12, workspace: { maps, pinnedMapIds, mapGroups }, view })
    }
    case 12:
      return next({ ...parseSettings(documentV12, value), version: 13 })
    case documentVersion:
      return parseSettings(documentV13, value)
    default:
      return fail('version', 'Unsupported storage version')
  }
}

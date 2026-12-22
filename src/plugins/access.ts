import type { PluginAccess } from '../../shared/plugins.ts'
import type { translate } from '../i18n/index.ts'

const writes = {
  'concept.label': 'pluginAccessLabel',
  'concept.notes': 'pluginAccessNotes',
  'concept.color': 'pluginAccessColor',
  'concept.bold': 'pluginAccessEmphasis',
  'concept.italic': 'pluginAccessEmphasis',
  'concept.strikethrough': 'pluginAccessEmphasis',
  'concept.position': 'pluginAccessPosition',
  'concept.positions': 'pluginAccessPositions',
  'concept.add': 'pluginAccessAdd',
  'concept.delete': 'pluginAccessRemove',
  'relation.connect': 'pluginAccessConnect',
  'relation.reconnect': 'pluginAccessReconnect',
  'relation.bend': 'pluginAccessBend',
  'relation.type': 'pluginAccessType',
  'relation.type.create': 'pluginAccessCreateType',
  'relation.remove': 'pluginAccessRemoveRelation',
  'selection.set': 'pluginAccessSelection',
  'map.create': 'pluginAccessCreateMap',
  'map.notes': 'pluginAccessMapNotes',
  'map.membership': 'pluginAccessMembership',
} as const
const capabilities = {
  files: 'pluginAccessFiles',
  images: 'pluginAccessImages',
  notifications: 'pluginAccessNotify',
  storage: 'pluginAccessStorage',
  panels: 'pluginAccessPanels',
} as const

export const pluginAccessGroups = (
  access: PluginAccess,
  t: ReturnType<typeof translate>,
): {
  writes: string[]
  capabilities: { id: PluginAccess['capabilities'][number]; label: string }[]
} => ({
  writes: [...new Set(access.writes.map((value) => t(writes[value])))],
  capabilities: [...new Set(access.capabilities)].map((id) => ({
    id,
    label: t(capabilities[id]),
  })),
})

import type { UpdateBridge, UpdateState } from './updates.js'
import type { AiBridge } from './ai/bridge.js'
import type { AiChatEvent } from '@nesso-how/ai'
import type { McpBridge, McpEvent, McpState } from './mcp/bridge.js'
import type { PersistenceBridge } from '../shared/persistence.js'
import type { DataLocationBridge, DataLocationState } from '../shared/data-location.js'
import type { FileBridge } from '../shared/files.js'
import type { PluginBridge } from '../shared/plugins.js'
import type { NotesLinkBridge } from '../shared/link-policy.js'
import type { BackupBridge } from '../shared/backup.js'
import type { MenuBridge, MenuCommand } from '../shared/menu.js'
import type { WhatsNewBridge } from '../shared/whats-new.js'
import type { LogBridge } from '../shared/logs.js'
import type { AppearanceBridge } from '../shared/appearance.js'

const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron')
const beforeSave = (request: string, reply: string, save: () => Promise<boolean>) => {
  const prepare = async () => {
    const saved = await Promise.resolve()
      .then(save)
      .catch(() => false)
    ipcRenderer.send(reply, saved)
  }
  ipcRenderer.on(request, prepare)
  return () => {
    ipcRenderer.removeListener(request, prepare)
  }
}
const confirmSave =
  (confirming: string, save: () => Promise<boolean>, confirm: () => Promise<boolean>) =>
  async () => {
    if (
      await Promise.resolve()
        .then(save)
        .catch(() => false)
    )
      return true
    ipcRenderer.send(confirming)
    return confirm()
  }

const updater: UpdateBridge = {
  subscribe: (listener) => {
    const receive = (_event: unknown, state: UpdateState) => listener(state)
    ipcRenderer.on('update:state', receive)
    ipcRenderer.send('update:subscribe')
    return () => {
      ipcRenderer.removeListener('update:state', receive)
    }
  },
  check: () => ipcRenderer.invoke('update:check'),
  restart: () => ipcRenderer.send('update:restart'),
  startupComplete: () => ipcRenderer.send('update:startup-complete'),
  beforeInstall: (save, confirm) =>
    beforeSave('update:prepare', 'update:install', confirmSave('update:confirming', save, confirm)),
}
contextBridge.exposeInMainWorld('nessoUpdater', updater)
let releaseStartup: ReturnType<WhatsNewBridge['startup']> | undefined
const whatsNew: WhatsNewBridge = {
  startup: () => (releaseStartup ??= ipcRenderer.invoke('whats-new:startup')),
}
contextBridge.exposeInMainWorld('nessoWhatsNew', whatsNew)
const logs: LogBridge = {
  error: (log) => ipcRenderer.send('logs:error', log),
}
contextBridge.exposeInMainWorld('nessoLog', logs)
const appearance: AppearanceBridge = {
  set: (value) => ipcRenderer.send('appearance:set', value),
}
contextBridge.exposeInMainWorld('nessoAppearance', appearance)
let storageSession: Promise<number> | undefined
const session = () => (storageSession ??= ipcRenderer.invoke('storage:session'))
const persistence: PersistenceBridge = {
  read: async (section) => ipcRenderer.invoke('storage:read', section, await session()),
  write: async (section, value) =>
    ipcRenderer.invoke('storage:write', section, value, await session()),
  backup: async () => ipcRenderer.invoke('storage:backup', await session()),
  snapshot: async () => ipcRenderer.invoke('storage:snapshot', await session()),
  beforeClose: (save, confirm) => {
    const stop = beforeSave(
      'storage:prepare',
      'storage:closed',
      confirmSave('storage:confirming', save, confirm),
    )
    ipcRenderer.send('storage:ready')
    return stop
  },
}
contextBridge.exposeInMainWorld('nessoPersistence', persistence)
const dataLocation: DataLocationBridge = {
  getState: () => ipcRenderer.invoke('data-location:state'),
  choose: () => ipcRenderer.invoke('data-location:choose'),
  validate: (directory) => ipcRenderer.invoke('data-location:validate', directory),
  move: (directory) => ipcRenderer.invoke('data-location:move', directory),
  open: () => ipcRenderer.invoke('data-location:open'),
  retryCleanup: () => ipcRenderer.invoke('data-location:cleanup'),
  subscribe: (listener) => {
    const receive = (_event: unknown, state: DataLocationState) => listener(state)
    ipcRenderer.on('data-location:state', receive)
    return () => {
      ipcRenderer.removeListener('data-location:state', receive)
    }
  },
  beforeMove: (save) => {
    const prepare = async (_event: unknown, id: string) => {
      const saved = await Promise.resolve()
        .then(save)
        .catch(() => false)
      ipcRenderer.send('data-location:prepared', id, saved)
    }
    ipcRenderer.on('data-location:prepare', prepare)
    return () => {
      ipcRenderer.removeListener('data-location:prepare', prepare)
    }
  },
}
contextBridge.exposeInMainWorld('nessoDataLocation', dataLocation)
const backups: BackupBridge = {
  automaticState: () => ipcRenderer.invoke('backup:automatic-state'),
  chooseDirectory: () => ipcRenderer.invoke('backup:directory'),
  useDefaultDirectory: () => ipcRenderer.invoke('backup:default-directory'),
  openDirectory: () => ipcRenderer.invoke('backup:open-directory'),
  create: () => ipcRenderer.invoke('backup:create'),
  choose: () => ipcRenderer.invoke('backup:choose'),
  restore: (id) => ipcRenderer.invoke('backup:restore', id),
  cancel: () => ipcRenderer.send('backup:cancel'),
}
contextBridge.exposeInMainWorld('nessoBackups', backups)
const files: FileBridge = {
  open: (id, options) => ipcRenderer.invoke('files:open', id, options),
  save: (id, options) => ipcRenderer.invoke('files:save', id, options),
  cancel: (id) => ipcRenderer.send('files:cancel', id),
}
contextBridge.exposeInMainWorld('nessoFiles', files)
const notesLinks: NotesLinkBridge = {
  open: (url) => ipcRenderer.invoke('notes-link:open', url),
}
contextBridge.exposeInMainWorld('nessoNotesLinks', notesLinks)
const menu: MenuBridge = {
  subscribe: (listener) => {
    const receive = (_event: unknown, command: MenuCommand) => listener(command)
    ipcRenderer.on('menu:command', receive)
    return () => {
      ipcRenderer.removeListener('menu:command', receive)
    }
  },
  subscribeTabs: (listener) => {
    const receive = (_event: unknown, index: number) => listener(index)
    ipcRenderer.on('menu:tab', receive)
    return () => {
      ipcRenderer.removeListener('menu:tab', receive)
    }
  },
  setState: (state) => ipcRenderer.send('menu:state', state),
  edit: (command) => ipcRenderer.send('menu:edit', command),
}
contextBridge.exposeInMainWorld('nessoMenu', menu)
let pluginSubscribers = 0
const plugins: PluginBridge = {
  list: () => ipcRenderer.invoke('plugins:list'),
  search: (query, offset) => ipcRenderer.invoke('plugins:search', query, offset),
  latest: (name) => ipcRenderer.invoke('plugins:latest', name),
  propose: (id, input, locale, replacing) =>
    ipcRenderer.invoke('plugins:propose', id, input, locale, replacing),
  installNpm: (id, input, locale, replacing) =>
    ipcRenderer.invoke('plugins:npm', id, input, locale, replacing),
  settle: (id, contentId, valid, issues) =>
    ipcRenderer.invoke('plugins:settle', id, contentId, valid, issues),
  cancel: (id) => ipcRenderer.send('plugins:cancel', id),
  terminate: (url) => ipcRenderer.send('plugins:terminate', url),
  approve: (challenge, allow) => ipcRenderer.invoke('plugins:approve', challenge, allow),
  remove: (contentId) => ipcRenderer.invoke('plugins:remove', contentId),
  setEnabled: (contentId, enabled) => ipcRenderer.invoke('plugins:enabled', contentId, enabled),
  subscribe: (listener, runtime = false) => {
    const receive = (_event: unknown, event: Parameters<typeof listener>[0]) => listener(event)
    let active = true
    ipcRenderer.on('plugins:event', receive)
    if (runtime && ++pluginSubscribers === 1) ipcRenderer.send('plugins:ready')
    return () => {
      if (!active) return
      active = false
      ipcRenderer.removeListener('plugins:event', receive)
      if (runtime && --pluginSubscribers === 0) ipcRenderer.send('plugins:disconnect')
    }
  },
}
contextBridge.exposeInMainWorld('nessoPlugins', plugins)
const ai: AiBridge = {
  list: () => ipcRenderer.invoke('ai:list'),
  save: (input) => ipcRenderer.invoke('ai:save', input),
  remove: (id) => ipcRenderer.invoke('ai:remove', id),
  activate: (id) => ipcRenderer.invoke('ai:activate', id),
  verify: (input) => ipcRenderer.invoke('ai:verify', input),
  models: (input) => ipcRenderer.invoke('ai:models', input),
  signIn: (id) => ipcRenderer.invoke('ai:sign-in', id),
  cancelSignIn: () => ipcRenderer.send('ai:cancel-sign-in'),
  signOut: (id) => ipcRenderer.invoke('ai:signOut', id),
  manageUsage: () => ipcRenderer.invoke('ai:manage-usage'),
  chat: (input) => ipcRenderer.invoke('ai:chat', input),
  stop: (id) => ipcRenderer.send('ai:stop', id),
  reply: (input) => ipcRenderer.send('ai:reply', input),
  subscribeChat: (listener) => {
    const receive = (_event: unknown, event: AiChatEvent) => listener(event)
    ipcRenderer.on('ai:chat-event', receive)
    return () => {
      ipcRenderer.removeListener('ai:chat-event', receive)
    }
  },
}
contextBridge.exposeInMainWorld('nessoAi', ai)
const mcp: McpBridge = {
  getState: () => ipcRenderer.invoke('mcp:state'),
  setEnabled: (enabled) => ipcRenderer.invoke('mcp:enabled', enabled),
  copyUrl: () => ipcRenderer.invoke('mcp:copy-url'),
  copyToken: () => ipcRenderer.invoke('mcp:copy-token'),
  regenerateAccess: () => ipcRenderer.invoke('mcp:regenerate'),
  connect: (client) => ipcRenderer.invoke('mcp:connect', client),
  subscribeState: (listener) => {
    const receive = (_event: unknown, state: McpState) => listener(state)
    ipcRenderer.on('mcp:state', receive)
    return () => {
      ipcRenderer.removeListener('mcp:state', receive)
    }
  },
  subscribeTools: (listener) => {
    const receive = (_event: unknown, event: McpEvent) => listener(event)
    ipcRenderer.on('mcp:tool', receive)
    ipcRenderer.send('mcp:ready')
    return () => {
      ipcRenderer.removeListener('mcp:tool', receive)
    }
  },
  disconnect: () => ipcRenderer.send('mcp:disconnect'),
  reply: (id, result) => ipcRenderer.send('mcp:reply', id, result),
}
contextBridge.exposeInMainWorld('nessoMcp', mcp)

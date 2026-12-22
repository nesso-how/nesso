import type { DesktopBridges } from './bridges.js'
import type { UpdateState } from './updates.js'
import type { McpEvent, McpState } from './mcp/bridge.js'
import type { DataLocationState } from '../shared/data-location.js'
import type { MenuCommand } from '../shared/menu.js'

const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron')
const expose = <Name extends keyof DesktopBridges>(name: Name, bridge: DesktopBridges[Name]) =>
  contextBridge.exposeInMainWorld(name, bridge)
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

expose('nessoUpdater', {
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
})
let releaseStartup: ReturnType<DesktopBridges['nessoWhatsNew']['startup']> | undefined
expose('nessoWhatsNew', {
  startup: () => (releaseStartup ??= ipcRenderer.invoke('whats-new:startup')),
})
expose('nessoLog', {
  error: (log) => ipcRenderer.send('logs:error', log),
})
expose('nessoAppearance', {
  set: (value) => ipcRenderer.send('appearance:set', value),
})
let storageSession: Promise<number> | undefined
const session = () => (storageSession ??= ipcRenderer.invoke('storage:session'))
expose('nessoPersistence', {
  read: async (section) => ipcRenderer.invoke('storage:read', section, await session()),
  write: async (section, value) =>
    ipcRenderer.invoke('storage:write', section, value, await session()),
  backup: async (omittable) => ipcRenderer.invoke('storage:backup', omittable, await session()),
  beforeClose: (save, confirm) => {
    const stop = beforeSave(
      'storage:prepare',
      'storage:closed',
      confirmSave('storage:confirming', save, confirm),
    )
    ipcRenderer.send('storage:ready')
    return stop
  },
})
expose('nessoSync', {
  load: async () => ipcRenderer.invoke('sync:load', await session()),
  save: async (record) => ipcRenderer.invoke('sync:save', await session(), record),
  choose: async () => ipcRenderer.invoke('sync:choose', await session()),
  open: async () => ipcRenderer.invoke('sync:open', await session()),
  scan: async (folder, cursors) =>
    ipcRenderer.invoke('sync:scan', await session(), folder, cursors),
  readSnapshot: async (folder, device, sequence) =>
    ipcRenderer.invoke('sync:read-snapshot', await session(), folder, device, sequence),
  publish: async (publication) => ipcRenderer.invoke('sync:publish', await session(), publication),
  backup: async (records) => ipcRenderer.invoke('sync:backup', await session(), records),
  subscribe: (listener) => {
    const receive = () => listener()
    ipcRenderer.on('sync:changed', receive)
    return () => {
      ipcRenderer.removeListener('sync:changed', receive)
    }
  },
})
expose('nessoDataLocation', {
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
})
expose('nessoBackups', {
  automaticState: () => ipcRenderer.invoke('backup:automatic-state'),
  chooseDirectory: () => ipcRenderer.invoke('backup:directory'),
  useDefaultDirectory: () => ipcRenderer.invoke('backup:default-directory'),
  openDirectory: () => ipcRenderer.invoke('backup:open-directory'),
  create: () => ipcRenderer.invoke('backup:create'),
  choose: () => ipcRenderer.invoke('backup:choose'),
  restore: (id) => ipcRenderer.invoke('backup:restore', id),
  cancel: () => ipcRenderer.send('backup:cancel'),
})
expose('nessoFiles', {
  open: (id, options) => ipcRenderer.invoke('files:open', id, options),
  save: (id, options) => ipcRenderer.invoke('files:save', id, options),
  cancel: (id) => ipcRenderer.send('files:cancel', id),
})
expose('nessoNotesLinks', {
  open: (url) => ipcRenderer.invoke('notes-link:open', url),
})
expose('nessoMenu', {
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
})
let pluginSubscribers = 0
expose('nessoPlugins', {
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
})
expose('nessoMcp', {
  getState: () => ipcRenderer.invoke('mcp:state'),
  setEnabled: (enabled) => ipcRenderer.invoke('mcp:enabled', enabled),
  copyCommand: () => ipcRenderer.invoke('mcp:copy-command'),
  connect: (client, configFile) => ipcRenderer.invoke('mcp:connect', client, configFile),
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
})

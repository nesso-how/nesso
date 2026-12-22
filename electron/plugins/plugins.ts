import { app, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import path from 'node:path'
import prerelease from 'semver/functions/prerelease.js'
import type { TrustedRequest } from '../ipc.ts'
import { onDocumentNavigation } from '../shell/navigation.ts'
import { createPluginStorage } from './storage/index.ts'
import { acquireNpmPlugin } from '../../shared/plugin-installation/npm.ts'
import {
  createPluginService,
  pluginFailure as failure,
  type PluginClient,
} from '../../shared/plugin-installation/service.ts'

export function connectPlugins(
  trusted: TrustedRequest,
  acquire: typeof acquireNpmPlugin = acquireNpmPlugin,
) {
  const service = createPluginService({
    storage: createPluginStorage(path.join(app.getPath('userData'), 'plugins')),
    acquire,
    beta: prerelease(app.getVersion())?.[0] === 'beta',
    safeMode: process.argv.includes('--safe-plugins'),
  })
  const clients = new Map<number, { client: PluginClient; disconnect: () => void }>()
  const client = (event: IpcMainEvent | IpcMainInvokeEvent) =>
    trusted(event) ? clients.get(event.sender.id)?.client : undefined
  ipcMain.on('plugins:ready', (event) => {
    const { sender } = event
    if (!trusted(event) || clients.has(sender.id)) return
    const connected: PluginClient = {
      send: (message) => {
        if (!sender.isDestroyed()) sender.send('plugins:event', message)
      },
      active: () => !sender.isDestroyed() && trusted(event),
    }
    const disconnect = () => {
      clients.delete(sender.id)
      sender.removeListener('destroyed', disconnect)
      stopNavigation()
      service.cancel(connected)
    }
    clients.set(sender.id, { client: connected, disconnect })
    sender.once('destroyed', disconnect)
    const stopNavigation = onDocumentNavigation(sender, disconnect)
  })
  ipcMain.on('plugins:disconnect', (event) => {
    if (trusted(event)) clients.get(event.sender.id)?.disconnect()
  })
  ipcMain.handle('plugins:list', (event) => (trusted(event) ? service.list() : failure()))
  const lookups = new Map<number, AbortController>()
  for (const operation of ['search', 'latest'] as const)
    ipcMain.handle(`plugins:${operation}`, async (event, input: unknown, offset: unknown) => {
      if (!trusted(event)) return failure()
      const { sender } = event
      lookups.get(sender.id)?.abort()
      const controller = new AbortController()
      lookups.set(sender.id, controller)
      const cancel = () => controller.abort()
      sender.once('destroyed', cancel)
      const stopNavigation = onDocumentNavigation(sender, cancel)
      try {
        const result =
          operation === 'search'
            ? await service.search(input, offset, controller.signal)
            : await service.latest(input, controller.signal)
        return controller.signal.aborted || !trusted(event) ? failure() : result
      } finally {
        if (lookups.get(sender.id) === controller) lookups.delete(sender.id)
        sender.removeListener('destroyed', cancel)
        stopNavigation()
      }
    })
  for (const source of ['development', 'npm'] as const)
    ipcMain.handle(
      source === 'npm' ? 'plugins:npm' : 'plugins:propose',
      (event, id: unknown, input: unknown, locale: unknown, replacing: unknown) => {
        const connected = client(event)
        return connected
          ? service.install(connected, source, id, input, locale, replacing)
          : failure()
      },
    )
  ipcMain.handle('plugins:approve', (event, challenge: unknown, allow: unknown) => {
    const connected = client(event)
    return connected ? service.approve(connected, challenge, allow) : failure()
  })
  ipcMain.on('plugins:cancel', (event, id: unknown) => {
    const connected = client(event)
    if (connected && id !== undefined) service.cancel(connected, id)
  })
  ipcMain.handle(
    'plugins:settle',
    (event, id: unknown, contentId: unknown, valid: unknown, issues: unknown) => {
      const connected = client(event)
      return connected ? service.settle(connected, id, contentId, valid, issues) : failure()
    },
  )
  ipcMain.handle('plugins:remove', (event, contentId: unknown) =>
    trusted(event) ? service.remove(contentId) : failure(),
  )
  ipcMain.handle('plugins:enabled', (event, contentId: unknown, enabled: unknown) =>
    trusted(event) ? service.setEnabled(contentId, enabled) : failure(),
  )
}

import { app, clipboard, ipcMain, shell, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { AiResult } from '@nesso-how/ai'
import { ElectronError } from '../errors.ts'
import { logError } from '../logs.ts'
import { startMcpServer } from './server.ts'
import type { McpClient, McpEvent, McpState } from './bridge.ts'
import { mcpAddress } from './address.ts'
import {
  claudeExtension,
  codexConfigFile,
  commandLine,
  connectCodex,
  connectOpencode,
  lmStudioLink,
  opencodeConfigFile,
} from './clients.ts'
import type { TrustedRequest } from '../ipc.ts'
import { onDocumentNavigation } from '../shell/navigation.ts'
import type { DataLocation } from '../persistence/data-location/index.ts'

const replySchema = z.union([
  z.strictObject({ value: z.json() }),
  z.strictObject({
    issues: z.array(z.strictObject({ path: z.string(), message: z.string() })).min(1),
  }),
])

const boundsSchema = z.strictObject({
  x: z.number().nonnegative(),
  y: z.number().nonnegative(),
  width: z.number().positive(),
  height: z.number().positive(),
})
const captureFailed = (message: string): AiResult<never> => ({
  issues: [{ path: 'panel', message }],
})

const capturePanel = async (owner: WebContents, value: unknown): Promise<AiResult<unknown>> => {
  const bounds = boundsSchema.safeParse(value)
  if (!bounds.success || owner.isDestroyed())
    return { issues: [{ path: 'mcp', message: 'Invalid host response' }] }
  const zoom = owner.getZoomFactor()
  const x = Math.ceil(bounds.data.x * zoom)
  const y = Math.ceil(bounds.data.y * zoom)
  const width = Math.floor((bounds.data.x + bounds.data.width) * zoom) - x
  const height = Math.floor((bounds.data.y + bounds.data.height) * zoom) - y
  if (width < 1 || height < 1)
    return captureFailed('The panel is not visible. Ask the user to show it in Nesso')
  try {
    const image = await owner.capturePage({ x, y, width, height })
    if (image.isEmpty())
      return captureFailed('Could not capture the panel. Ask the user to bring Nesso to the front')
    return { value: { data: image.toPNG().toString('base64') } }
  } catch {
    return captureFailed('Could not capture the panel')
  }
}

// Launch Services registers the app executable as a running Nesso, so on macOS the bridge is
// the standalone relay.c build, which cannot block updates or capture Dock launches. It sits
// in Helpers/bin, deeper than the app executable, because @electron/osx-sign signs deeper
// files first and signing the app executable seals the bundle.
const mcpCommand = (address: string) => {
  if (!app.isPackaged) return { command: process.execPath, args: [app.getAppPath(), 'mcp'] }
  if (process.platform === 'darwin') {
    const contents = path.dirname(path.dirname(process.execPath))
    return { command: path.join(contents, 'Helpers', 'bin', 'nesso-mcp'), args: [address] }
  }
  return { command: process.env.APPIMAGE || process.execPath, args: ['mcp'] }
}

export function connectMcp(trusted: TrustedRequest, location: DataLocation) {
  const userData = app.getPath('userData')
  const address = mcpAddress(userData)
  const command = mcpCommand(address)
  const extensions = path.join(userData, 'mcp-extensions')
  const claudeFile = path.join(extensions, 'Nesso.mcpb')
  const cleanup = Promise.all(
    [extensions, path.join(userData, 'mcp-access.enc')].map((legacy) =>
      rm(legacy, { recursive: true, force: true }).catch(logError),
    ),
  )
  let host: WebContents | undefined
  let stopNavigation = () => {}
  let server: Awaited<ReturnType<typeof startMcpServer>> | undefined
  let changing = false
  let pending: { id: string; finish: (result: AiResult<unknown>) => void } | undefined
  const current = (): McpState => ({
    command: commandLine(command),
    running: !!server,
    changing,
    configFiles: { codex: codexConfigFile(), opencode: opencodeConfigFile() },
  })
  const publish = () => {
    if (host && !host.isDestroyed()) host.send('mcp:state', current())
  }
  const stop = async () => {
    const previous = server
    server = undefined
    pending?.finish({ issues: [{ path: 'mcp', message: 'MCP request cancelled' }] })
    publish()
    await previous?.close()
  }
  const start = async (owner: WebContents) => {
    const next = await startMcpServer(
      (name, input, signal) =>
        new Promise<AiResult<unknown>>((resolve) => {
          if (location.state().moving) {
            resolve({ issues: [{ path: 'dataLocation', message: 'storageBusy' }] })
            return
          }
          if (signal.aborted || host !== owner || owner.isDestroyed()) {
            resolve({ issues: [{ path: 'mcp', message: 'The document is unavailable' }] })
            return
          }
          if (pending) {
            resolve({ issues: [{ path: 'mcp', message: 'Another MCP request is running' }] })
            return
          }
          const id = randomUUID()
          const finish = (result: AiResult<unknown>) => {
            if (pending?.id !== id) return
            pending = undefined
            signal.removeEventListener('abort', cancel)
            if (!owner.isDestroyed())
              owner.send('mcp:tool', { type: 'cancel', id } satisfies McpEvent)
            resolve(result)
          }
          const cancel = () =>
            finish({ issues: [{ path: 'mcp', message: 'MCP request cancelled or timed out' }] })
          pending = { id, finish }
          signal.addEventListener('abort', cancel, { once: true })
          owner.send('mcp:tool', { type: 'tool', id, name, input } satisfies McpEvent)
        }).then((result) =>
          name === 'capture_plugin_panel' && 'value' in result && !signal.aborted
            ? capturePanel(owner, result.value)
            : result,
        ),
      app.getVersion(),
      address,
    )
    if (host !== owner || owner.isDestroyed()) {
      await next.close()
      throw new ElectronError([{ path: 'mcp', message: 'The document is unavailable' }])
    }
    server = next
    publish()
  }
  const copyText = (text: string): AiResult<true> => {
    try {
      clipboard.writeText(text)
      return { value: true }
    } catch {
      return { issues: [{ path: 'mcp', message: 'Could not copy from Nesso' }] }
    }
  }
  const disconnected = () => {
    void stop()
    host?.removeListener('destroyed', disconnected)
    stopNavigation()
    host = undefined
  }
  ipcMain.on('mcp:ready', (event) => {
    if (!trusted(event) || host) return
    host = event.sender
    host.once('destroyed', disconnected)
    stopNavigation = onDocumentNavigation(host, disconnected)
  })
  ipcMain.on('mcp:disconnect', (event) => {
    if (trusted(event) && host === event.sender) disconnected()
  })
  ipcMain.on('mcp:reply', (event, id: unknown, value: unknown) => {
    if (!trusted(event) || host !== event.sender || !pending || pending.id !== id) return
    const parsed = replySchema.safeParse(value)
    pending.finish(
      parsed.success
        ? parsed.data
        : { issues: [{ path: 'mcp', message: 'Invalid host response' }] },
    )
  })
  ipcMain.handle('mcp:state', (event): AiResult<McpState> =>
    trusted(event)
      ? { value: current() }
      : { issues: [{ path: 'mcp', message: 'Untrusted request' }] },
  )
  ipcMain.handle('mcp:copy-command', (event): AiResult<true> =>
    trusted(event)
      ? copyText(current().command)
      : { issues: [{ path: 'mcp', message: 'Untrusted request' }] },
  )
  const clients: Record<McpClient, (configFile: unknown) => Promise<string | undefined>> = {
    claude: async () => {
      await cleanup
      const icon = await readFile(path.join(app.getAppPath(), 'dist', 'icon-512.png')).catch(
        () => undefined,
      )
      await mkdir(extensions, { recursive: true, mode: 0o700 })
      await writeFile(claudeFile, claudeExtension(address, app.getVersion(), icon), {
        mode: 0o600,
      })
      return (await shell.openPath(claudeFile)) ? 'mcpClaudeOpenFailure' : undefined
    },
    codex: async () => ((await connectCodex(command)) ? undefined : 'mcpCodexUnsafe'),
    lmstudio: () =>
      shell.openExternal(lmStudioLink(command)).then(
        () => undefined,
        () => 'mcpLmStudioOpenFailure',
      ),
    opencode: async (confirmedFile) => {
      const file = opencodeConfigFile()
      if (confirmedFile !== file) {
        publish()
        return 'mcpConnectFailure'
      }
      return (await connectOpencode(file, command)) ? undefined : 'mcpOpencodeUnsafe'
    },
  }
  ipcMain.handle(
    'mcp:connect',
    async (event, client: unknown, configFile: unknown): Promise<AiResult<true>> => {
      if (!trusted(event) || typeof client !== 'string' || !Object.hasOwn(clients, client))
        return { issues: [{ path: 'mcp', message: 'Invalid request' }] }
      try {
        const issue = await clients[client as McpClient](configFile)
        return issue ? { issues: [{ path: 'mcp', message: issue }] } : { value: true }
      } catch {
        return { issues: [{ path: 'mcp', message: 'mcpConnectFailure' }] }
      }
    },
  )
  ipcMain.handle('mcp:enabled', async (event, enabled: unknown): Promise<AiResult<McpState>> => {
    if (!trusted(event) || typeof enabled !== 'boolean')
      return { issues: [{ path: 'mcp', message: 'Invalid request' }] }
    if (changing)
      return { issues: [{ path: 'mcp', message: 'MCP server is starting or stopping' }] }
    changing = true
    publish()
    try {
      if (!enabled) await stop()
      else if (!server) {
        if (!host || host !== event.sender)
          throw new ElectronError([{ path: 'mcp', message: 'The document is not ready' }])
        await start(host)
      }
    } catch (error) {
      changing = false
      publish()
      return {
        issues:
          error instanceof ElectronError
            ? error.issues
            : [{ path: 'mcp', message: 'MCP server operation failed' }],
      }
    }
    changing = false
    publish()
    return { value: current() }
  })
  app.on('before-quit', () => {
    if (!location.state().moving) void stop()
  })
  return { busy: () => !!pending }
}

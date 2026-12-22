import { BrowserWindow, ipcMain, protocol, session } from 'electron'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import assert from 'node:assert/strict'
import { serveAppAsset } from '../electron/shell/asset-protocol.ts'
import { desktopHostCsp } from '../shared/plugin-policy.ts'
import { createTrustedRequest } from '../electron/ipc.ts'
import { connectReleaseLaunch } from '../electron/shell/release-launch.ts'
import appPackage from '../package.json' with { type: 'json' }

export type Platform = 'desktop' | 'static-web'

const blankHost =
  '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="frame-src \'self\'; object-src \'none\'"></head><body></body></html>'
const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

export function registerAppScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'nesso', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ])
}

export async function openAppWindow(platform: Platform, profile: string, blank = false) {
  const root = path.resolve(import.meta.dirname, '../dist')
  const isBlank = (pathname: string) => (blank && pathname === '/') || pathname === '/blank.html'
  protocol.handle('nesso', (request) =>
    isBlank(new URL(request.url).pathname)
      ? new Response(blankHost, {
          headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': desktopHostCsp },
        })
      : serveAppAsset(root, request),
  )
  const attempted: string[] = []
  session.defaultSession.webRequest.onBeforeRequest((request, callback) => {
    if (request.url.includes('plugin-probe')) attempted.push(request.url)
    callback({})
  })
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://localhost')
      if (isBlank(url.pathname)) {
        response.writeHead(200, { 'Content-Type': 'text/html' }).end(blankHost)
        return
      }
      const file = path.resolve(
        root,
        url.pathname === '/' ? 'index.html' : `.${decodeURIComponent(url.pathname)}`,
      )
      if (!file.startsWith(`${root}${path.sep}`)) {
        response.writeHead(403).end()
        return
      }
      const contents = await readFile(file)
      response
        .writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' })
        .end(contents)
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code === 'ENOENT' &&
        request.headers['sec-fetch-mode'] === 'navigate'
      ) {
        response
          .writeHead(200, { 'Content-Type': 'text/html' })
          .end(await readFile(path.join(root, 'index.html')))
      } else response.writeHead(404).end()
    }
  })
  let url = 'nesso://app/'
  if (platform === 'static-web') {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    url = `http://127.0.0.1:${address.port}/`
  }
  if (platform === 'desktop' && !blank)
    connectReleaseLaunch(ipcMain, createTrustedRequest(url), profile, appPackage.version)
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      backgroundThrottling: false,
      ...(platform === 'desktop'
        ? { preload: path.resolve('dist-electron/electron/preload.cjs') }
        : {}),
    },
  })
  window.webContents.on('will-navigate', (event) => {
    if (platform === 'static-web' ? !event.url.startsWith(url) : event.url !== url)
      event.preventDefault()
  })
  if (process.platform === 'linux') window.show()
  return {
    window,
    url,
    attempted,
    close: () => {
      window.destroy()
      server.close()
    },
  }
}

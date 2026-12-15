import assert from 'node:assert/strict'
import test from 'node:test'
import type { Session, WebContents } from 'electron'
import { connectPermissions } from './permissions.ts'

const rendererUrl = 'nesso://app/'

test('only the app page in its own window gets the clipboard and file system permissions', () => {
  const contents = (url: string) => ({ mainFrame: { url } }) as unknown as WebContents
  const app = contents(rendererUrl)
  const navigated = contents('https://example.com/')
  const detached = contents(rendererUrl)
  let check!: (...input: unknown[]) => boolean
  let request!: (...input: unknown[]) => void
  connectPermissions(
    {
      setPermissionCheckHandler: (handler) => {
        check = handler as typeof check
      },
      setPermissionRequestHandler: (handler) => {
        request = handler as typeof request
      },
    } as Pick<Session, 'setPermissionCheckHandler' | 'setPermissionRequestHandler'>,
    rendererUrl,
    () => [{ webContents: app }, { webContents: navigated }],
  )
  const main = { isMainFrame: true, requestingUrl: rendererUrl }
  for (const [permission, from, details, allowed] of [
    ['clipboard-read', app, main, true],
    ['clipboard-sanitized-write', app, main, true],
    ['fileSystem', app, main, true],
    ['media', app, main, false],
    ['notifications', app, main, false],
    ['clipboard-read', app, { ...main, isMainFrame: false }, false],
    ['clipboard-read', app, { ...main, requestingUrl: 'https://example.com/' }, false],
    ['clipboard-read', app, { isMainFrame: true }, false],
    ['clipboard-read', navigated, main, false],
    ['clipboard-read', detached, main, false],
    ['clipboard-read', null, main, false],
  ] as const) {
    const label = `${permission} ${JSON.stringify(details)}`
    assert.equal(check(from, permission, rendererUrl, details), allowed, label)
    let granted: boolean | undefined
    request(from, permission, (value: boolean) => (granted = value), details)
    assert.equal(granted, allowed, label)
  }
})

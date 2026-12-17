import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { Header } from 'tar'
import { pluginApiVersion } from '@nesso-how/plugin/runtime'
import theme from '../../packages/plugin/test/theme.json' with { type: 'json' }
import { waitFor, type CheckContext } from '../helpers.ts'

const name = 'test-web-theme'
const other = 'test-web-extra'
const publish = (name: string, label: string) => {
  const manifest = {
    name,
    version: '1.0.0',
    keywords: ['nesso-plugin'],
    nesso: {
      apiVersion: pluginApiVersion,
      kind: 'theme',
      entry: 'theme.json',
      writes: [],
      capabilities: [],
    },
    i18n: {
      metadata: {
        name: { en: label },
        description: { en: 'Installed from npm in the browser' },
        documentation: { en: 'Web installation check' },
      },
    },
  }
  const tarball = gzipSync(
    Buffer.concat([
      ...Object.entries({
        'package/package.json': JSON.stringify(manifest),
        'package/theme.json': JSON.stringify({ ...theme, id: name }),
      }).flatMap(([path, text]) => {
        const bytes = Buffer.from(text)
        const header = new Header({ path, type: 'File', size: bytes.length, mode: 0o644 })
        header.encode()
        return [header.block!, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512)]
      }),
      Buffer.alloc(1024),
    ]),
  )
  const url = `https://registry.npmjs.org/${name}/-/${name}-1.0.0.tgz`
  const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`
  return { tarball, url, metadata: { ...manifest, dist: { tarball: url, integrity } } }
}
const packages = new Map([
  [name, publish(name, 'Web theme')],
  [other, publish(other, 'Web extra')],
])
const tarballUrl = packages.get(name)!.url

/** The web app installs, persists across reloads, and removes an npm package without Electron. */
export async function verifyWebInstallation({ window, url }: CheckContext) {
  const { webContents } = window
  const requests: string[] = []
  webContents.session.protocol.handle('https', (request) => {
    const target = new URL(request.url)
    assert.equal(target.origin, 'https://registry.npmjs.org')
    requests.push(target.pathname)
    const headers = { 'access-control-allow-origin': '*' }
    if (target.pathname === '/-/v1/search')
      return Response.json(
        {
          total: packages.size,
          objects: [...packages.keys()].map((name) => ({
            package: { name, keywords: ['nesso-plugin'] },
          })),
        },
        { headers },
      )
    for (const [name, { tarball, url, metadata }] of packages) {
      if (target.href === url) return new Response(tarball, { headers })
      if (target.pathname === `/${name}/latest` || target.pathname === `/${name}/1.0.0`)
        return Response.json(metadata, { headers })
    }
    return new Response(null, { status: 404, headers })
  })
  const evaluate = <T>(script: string) => webContents.executeJavaScript(script) as Promise<T>
  const ready = (script: string) => waitFor(() => evaluate<boolean>(script), Boolean)
  const at = (path: string, view = 'true') =>
    ready(`location.pathname === ${JSON.stringify(path)} && (${view})`)
  const find = '/settings/plugin-find'
  const click = (scope: string, label: string) =>
    evaluate<void>(`(() => {
      const button = [...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find(button => button.getClientRects().length && button.textContent.trim().startsWith(${JSON.stringify(label)}));
      if (!button) throw new Error('Missing button: ' + ${JSON.stringify(label)});
      button.click();
    })()`)
  const records = () =>
    evaluate<string[]>(`new Promise((resolve, reject) => {
      const opened = indexedDB.open('nesso-plugins', 1);
      opened.onerror = () => reject(opened.error);
      opened.onsuccess = () => {
        const read = opened.result.transaction('records').objectStore('records').getAll();
        read.onsuccess = () => { opened.result.close(); resolve(read.result.map(text => JSON.parse(text)).map(record => record.version + ':' + record.package.name + ':' + record.enabled)) };
      };
    })`)
  const installed = `[...document.querySelectorAll('.plugin-row')].some(row => row.getClientRects().length && row.textContent.includes('Web theme'))`
  const plugins = async () => {
    await window.loadURL(new URL('/settings/plugins', url).href)
    await ready(`!document.querySelector('.splash') && !!document.querySelector('.settings-popup')`)
  }

  await plugins()
  await click('.plugin-tabs', 'Find on npm')
  await at(find, `!!document.querySelector('#plugin-search')`)
  await evaluate<void>(
    `(() => { const input = document.querySelector('#plugin-search'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'web'); input.dispatchEvent(new Event('input', {bubbles:true})); input.form.requestSubmit(); })()`,
  )
  await ready(installed)
  await click('.plugin-row', 'Web theme')
  const detail = `/settings/plugins/${name}`
  await at(detail)
  await evaluate('history.back()')
  await at(find, installed)
  await evaluate('history.forward()')
  const installable = `!!document.querySelector('.plugin-detail-footer')`
  await at(detail, installable)
  // History keeps every opened catalog result, not only the latest one.
  await click('.plugin-settings', 'Find on npm')
  await at(find, installed.replace('Web theme', 'Web extra'))
  await click('.plugin-row', 'Web extra')
  await at(`/settings/plugins/${other}`, installable)
  await evaluate('history.back()')
  await at(find, installed)
  await evaluate('history.back()')
  await at(detail, installable)
  // The restored result returns to the tab it was opened from.
  await click('.plugin-settings', 'Find on npm')
  await at(find, installed)
  await click('.plugin-tabs', 'Installed')
  await click('.plugin-row', 'Review')
  await at('/settings/plugins/@nesso-how/review')
  for (const path of ['/settings/plugins', find, detail]) {
    await evaluate('history.back()')
    await at(path)
  }
  await ready(installable)
  await click('.plugin-settings', 'Find on npm')
  await at(find, installed)
  await evaluate('history.back()')
  await at(detail, installable)
  await click('.plugin-detail-footer', 'Install')
  await ready(`!!document.querySelector('.plugin-approval[data-open]')`)
  await click('.plugin-approval[data-open]', 'Install')
  await waitFor(records, (items) => items.length === 1)
  assert.deepEqual(await records(), [`1:${name}:true`])
  assert.ok(requests.includes(new URL(tarballUrl).pathname))

  await plugins()
  await ready(installed)
  await click('.plugin-row', 'Web theme')
  await click('.plugin-detail-footer', 'Remove plugin')
  await click('[role="dialog"][data-open]:not(.settings-popup)', 'Remove plugin')
  await waitFor(records, (items) => items.length === 0)
  await plugins()
  assert.equal(await evaluate<boolean>(installed), false)
  await click('.plugin-tabs', 'Find on npm')
  await at(find)
  await evaluate(`document.querySelector('.settings-popup button[aria-label="Close"]').click()`)
  await ready(
    `!document.querySelector('.settings-popup') && !location.pathname.startsWith('/settings')`,
  )
}

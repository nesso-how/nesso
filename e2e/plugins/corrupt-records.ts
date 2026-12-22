import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { app } from 'electron'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { connectPlugins } from '../../electron/plugins/plugins.ts'
import { createPluginStorage } from '../../electron/plugins/storage/index.ts'
import { appUrl, createTrustedRequest } from '../../electron/ipc.ts'
import { preparePluginPackage } from '@nesso-how/plugin/package'
import theme from '../../packages/plugin/test/theme.json' with { type: 'json' }
import { openFixtureWorkspace, waitFor, type CheckContext } from '../helpers.ts'
import { pluginApiVersion } from '@nesso-how/plugin/runtime'

export async function verifyCorruptRecords({ window, url }: CheckContext) {
  const directory = path.join(app.getPath('userData'), 'plugins')
  const storage = createPluginStorage(directory)
  for (const kind of ['extension', 'theme', 'vocab'] as const) {
    const entry = kind === 'extension' ? 'index.js' : 'definition.json'
    const content =
      kind === 'extension'
        ? 'export const create=()=>({commands:[{id:"restored-command",run(){}}]})'
        : JSON.stringify(
            kind === 'theme'
              ? { ...theme, id: 'restored-theme' }
              : {
                  id: 'restored-vocab',
                  relationTypes: [{ id: 'urn:nesso:restored', label: 'Restored' }],
                  defaultTypeId: 'urn:nesso:restored',
                },
          )
    await storage.install(
      await preparePluginPackage({
        manifest: {
          name: `test-restored-${kind}`,
          version: '1.0.0',
          nesso: {
            apiVersion: pluginApiVersion,
            kind,
            entry,
            writes: [],
            capabilities: [],
            ...(kind === 'extension'
              ? { commands: [{ id: 'restored-command', label: { en: 'Restored command' } }] }
              : {}),
          },
          i18n: {
            metadata: {
              name: { en: `Restored ${kind}` },
              description: { en: 'Restoration check' },
              documentation: { en: 'Restoration check' },
            },
          },
        },
        files: [{ path: entry, bytes: new TextEncoder().encode(content) }],
      }),
      () => true,
    )
  }
  const records = new Map(
    await Promise.all(
      (await readdir(directory)).map(
        async (name) => [name, await readFile(path.join(directory, name))] as const,
      ),
    ),
  )
  connectPlugins(createTrustedRequest(appUrl(false)))
  const { saved, evaluate } = await openFixtureWorkspace({ window, url })
  const document = structuredClone(
    await waitFor(
      async () => saved.get('document') as { view: { viewports: Record<string, unknown> } },
      (record) => Object.keys(record?.view.viewports ?? {}).length > 0,
    ),
  )
  const corrupt = `${createHash('sha256').update('test-unreadable').digest('hex')}.json`
  const outdated = JSON.stringify({ name: 'test-unreadable', nesso: { apiVersion: 2 } })
  await writeFile(path.join(directory, corrupt), outdated)
  const reloaded = once(window.webContents, 'did-finish-load')
  window.reload()
  await reloaded
  await waitFor(() => evaluate<boolean>(`!!document.querySelector('#canvas .react-flow')`), Boolean)
  await waitFor(
    () =>
      evaluate<string>(
        `[...document.querySelectorAll('[data-slot="toast"][data-tone="warning"]')].map(toast => toast.textContent).join(' ')`,
      ),
    (text) =>
      text.includes('Nesso skipped them') &&
      text.includes('reinstall unreadable ones from Find on npm') &&
      text.includes('test-unreadable') &&
      !text.includes(corrupt),
  )
  await evaluate(`document.querySelector('[data-settings-trigger]').click()`)
  await evaluate(
    `[...document.querySelectorAll('.settings-sidebar button')].find(button => button.textContent.trim() === 'Plugins').click()`,
  )
  const rows = await evaluate<string[]>(
    `[...document.querySelectorAll('.plugin-row')].filter(row => row.getClientRects().length).map(row => row.innerText)`,
  )
  assert.equal(rows.length, 10)
  for (const kind of ['extension', 'theme', 'vocab'])
    assert.ok(
      rows.some((text) => text.includes(`test-restored-${kind}`) && text.includes('Enabled')),
    )
  assert.equal(
    await evaluate<boolean>(
      `window.nessoPlugins.remove(${JSON.stringify((await storage.list()).packages[0].contentId)}).then(result => 'issues' in result)`,
    ),
    true,
  )
  await evaluate(
    `[...document.querySelectorAll('.plugin-row button')].find(button => button.textContent.includes('test-restored-extension')).click()`,
  )
  await evaluate(
    `[...document.querySelectorAll('.plugin-detail-footer button')].find(button => button.textContent === 'Disable').click()`,
  )
  await evaluate(
    `[...document.querySelectorAll('[role="dialog"][data-open]:not(.settings-popup) button')].find(button => button.textContent === 'Disable').click()`,
  )
  await waitFor(
    () =>
      evaluate<boolean>(
        `[...document.querySelectorAll('[data-slot="toast"]')].some(toast => toast.querySelector('.toast-title')?.textContent === 'Could not disable plugin' && toast.querySelector('.toast-description')?.textContent === 'Restored extension could not be disabled. Try again.')`,
      ),
    Boolean,
  )
  await evaluate(
    `[...document.querySelectorAll('.plugin-detail-footer button')].find(button => button.textContent === 'Remove plugin').click()`,
  )
  await evaluate(
    `[...document.querySelectorAll('[role="dialog"][data-open]:not(.settings-popup) button')].find(button => button.textContent === 'Remove plugin').click()`,
  )
  await waitFor(
    () =>
      evaluate<boolean>(
        `[...document.querySelectorAll('[data-slot="toast"]')].some(toast => toast.querySelector('.toast-title')?.textContent === 'Could not remove plugin' && toast.querySelector('.toast-description')?.textContent === 'Could not remove Restored extension from this device. Try again.')`,
      ),
    Boolean,
  )
  assert.deepEqual(saved.get('document'), document)
  assert.equal(await readFile(path.join(directory, corrupt), 'utf8'), outdated)
  for (const [name, bytes] of records)
    assert.deepEqual(await readFile(path.join(directory, name)), bytes)
  console.log(
    'corrupt-records/desktop: valid actions, themes, and vocabularies restore with a visible warning and unchanged records/document',
  )
}

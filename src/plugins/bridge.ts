import { NessoError } from '@nesso-how/errors'
import prerelease from 'semver/functions/prerelease.js'
import metadata from '../../package.json' with { type: 'json' }
import type { PluginBridge } from '../../shared/plugins.ts'
import {
  createPluginService,
  pluginFailure,
  type PluginClient,
} from '../../shared/plugin-installation/service.ts'
import {
  createRecordStorage,
  type PluginRecords,
} from '../../shared/plugin-installation/storage.ts'

const request = <T>(run: (store: IDBObjectStore) => IDBRequest<T>, mode: IDBTransactionMode) =>
  open().then(
    (database) =>
      new Promise<T>((resolve, reject) => {
        const transaction = database.transaction('records', mode)
        const pending = run(transaction.objectStore('records'))
        transaction.oncomplete = () => resolve(pending.result)
        transaction.onabort = () => reject(transaction.error)
      }),
  )
let database: Promise<IDBDatabase> | undefined
const open = () =>
  (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open('nesso-plugins', 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('records')
    opening.onerror = () => {
      database = undefined
      reject(opening.error)
    }
    opening.onsuccess = () => resolve(opening.result)
  }))

/** Installed package records in the `nesso-plugins` IndexedDB database, shared by all tabs. */
const records: PluginRecords = {
  keys: async () => (await request((store) => store.getAllKeys(), 'readonly')).map(String),
  read: async (key) => {
    const value: unknown = await request((store) => store.get(key), 'readonly')
    if (typeof value !== 'string')
      throw new NessoError([{ path: key, message: 'Expected a text record' }])
    return new TextEncoder().encode(value)
  },
  write: async (key, text, current) => {
    if (!current()) return false
    await request((store) => store.put(text, key), 'readwrite')
    return true
  },
  backup: async (key, original) => {
    await request((store) => store.put(new TextDecoder().decode(original), key), 'readwrite')
  },
  remove: async (key) => {
    await request((store) => store.delete(key), 'readwrite')
  },
  lock: (mode, run) => navigator.locks.request('nesso-plugins', { mode }, run),
}

function createWebPluginBridge(): PluginBridge {
  const service = createPluginService({
    storage: createRecordStorage(records),
    beta: prerelease(metadata.version)?.[0] === 'beta',
  })
  const listeners = new Set<Parameters<PluginBridge['subscribe']>[0]>()
  let runtimes = 0
  const client: PluginClient = {
    send: (event) => {
      for (const listener of listeners) listener(event)
    },
    active: () => runtimes > 0,
  }
  // A page restored from the back/forward cache must not resume an interrupted installation,
  // and installs requested while the page is hidden are cancelled.
  let hidden = false
  window.addEventListener('pagehide', () => {
    hidden = true
    service.cancel(client)
  })
  window.addEventListener('pageshow', () => {
    hidden = false
  })
  let lookup: AbortController | undefined
  const signal = () => {
    lookup?.abort()
    lookup = new AbortController()
    return lookup.signal
  }
  return {
    list: service.list,
    search: (query, offset) => service.search(query, offset, signal()),
    latest: (name) => service.latest(name, signal()),
    propose: async () => pluginFailure(),
    installNpm: async (id, input, locale, replacing) => {
      if (hidden) return { value: null }
      return runtimes
        ? service.install(client, 'npm', id, input, locale, replacing)
        : pluginFailure()
    },
    settle: (id, contentId, valid, issues) => service.settle(client, id, contentId, valid, issues),
    cancel: (id) => service.cancel(client, id),
    terminate: () => {},
    approve: (challenge, allow) => service.approve(client, challenge, allow),
    remove: service.remove,
    setEnabled: service.setEnabled,
    subscribe: (listener, runtime = false) => {
      let active = true
      listeners.add(listener)
      if (runtime) runtimes++
      return () => {
        if (!active) return
        active = false
        listeners.delete(listener)
        if (runtime && --runtimes === 0) service.cancel(client)
      }
    },
  }
}

/** Desktop installs through Electron main; the web runs the same service in the page. */
export const pluginBridge = window.nessoPlugins ?? createWebPluginBridge()

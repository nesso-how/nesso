import type {
  PersistenceBridge,
  PersistenceSection,
  PersistenceStorage,
} from '../../shared/persistence.ts'
import { NessoError } from '@nesso-how/errors'
import { persistenceSections } from '../../shared/persistence.ts'
import { createBackup } from './backup.ts'
import type { HostStore } from './types.ts'

export function createIndexedDbStorage(source: () => IDBFactory): PersistenceStorage {
  let database: Promise<IDBDatabase> | undefined
  const open = () =>
    (database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = source().open('nesso', 1)
      let blocked = false
      request.onupgradeneeded = () => {
        request.result.createObjectStore('records')
      }
      request.onerror = () => {
        database = undefined
        reject(request.error)
      }
      request.onblocked = () => {
        blocked = true
        reject(
          new NessoError([
            { path: 'storage', message: 'Database upgrade is blocked by another tab' },
          ]),
        )
      }
      request.onsuccess = () => {
        const db = request.result
        if (blocked) {
          db.close()
          database = undefined
          return
        }
        db.onversionchange = () => {
          db.close()
          database = undefined
        }
        resolve(db)
      }
    }))
  const transaction = async (
    section: PersistenceSection,
    value?: unknown,
    writing = false,
  ): Promise<unknown> => {
    const db = await open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('records', writing ? 'readwrite' : 'readonly')
      const records = tx.objectStore('records')
      const request = writing ? records.put(value, section) : records.get(section)
      tx.oncomplete = () => resolve(writing ? undefined : request.result)
      tx.onabort = () =>
        reject(
          tx.error ?? new NessoError([{ path: section, message: 'Storage transaction aborted' }]),
        )
    })
  }
  return {
    read: (section) => transaction(section),
    write: async (section, value) => {
      await transaction(section, value, true)
    },
    backup: async (omittable = []) => {
      const db = await open()
      const failures = new Map<PersistenceSection, unknown>()
      const snapshot = await new Promise<Partial<Record<PersistenceSection, unknown>>>(
        (resolve, reject) => {
          const tx = db.transaction('records', 'readonly')
          const records = tx.objectStore('records')
          const snapshot: Partial<Record<PersistenceSection, unknown>> = {}
          for (const section of persistenceSections) {
            const request = records.get(section)
            request.onsuccess = () => {
              snapshot[section] = request.result
            }
            // Keep the transaction alive so that `createBackup` decides whether to omit the record.
            request.onerror = (event) => {
              if (!omittable.includes(section)) return
              event.preventDefault()
              failures.set(section, request.error)
            }
          }
          tx.oncomplete = () => resolve(snapshot)
          tx.onabort = () => reject(tx.error)
        },
      )
      const text = await createBackup(
        {
          read: async (section) => {
            if (failures.has(section)) throw failures.get(section)
            return snapshot[section]
          },
        },
        { omittable },
      )
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('records', 'readwrite')
        tx.objectStore('records').add(JSON.parse(text), `backup:${crypto.randomUUID()}`)
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
    },
  }
}

// Ask at the first undoable edit, so read-only visits never trigger Firefox's permission prompt.
export function requestPersistentStorage(
  store: Pick<HostStore, 'getState' | 'subscribe'>,
  storage: Pick<StorageManager, 'persist'> | undefined,
): void {
  const unsubscribe = store.subscribe(() => {
    if (!store.getState().history.canUndo) return
    unsubscribe()
    void storage?.persist().catch(() => {})
  })
}

export function createDesktopStorage(bridge: PersistenceBridge): PersistenceStorage {
  return {
    read: async (section) => {
      const result = await bridge.read(section)
      if ('issues' in result) throw new NessoError(result.issues)
      return result.value
    },
    write: async (section, value) => {
      const result = await bridge.write(section, value)
      if ('issues' in result) throw new NessoError(result.issues)
    },
    backup: async (omittable = []) => {
      const result = await bridge.backup(omittable)
      if ('issues' in result) throw new NessoError(result.issues)
    },
    snapshot: async () => {
      const result = await bridge.snapshot()
      if ('issues' in result) throw new NessoError(result.issues)
    },
  }
}

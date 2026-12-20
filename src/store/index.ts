import { useSyncExternalStore } from 'react'
import { createSyncClient } from '../sync/client.ts'
import { initializeNessoStore } from './initialize.ts'
import { connectPersistence, loadPersistence } from './persistence.ts'
import type { HostState, HostStore } from './types.ts'
import {
  createDesktopStorage,
  createIndexedDbStorage,
  requestPersistentStorage,
} from './storage.ts'

const storage = window.nessoPersistence
  ? createDesktopStorage(window.nessoPersistence)
  : createIndexedDbStorage(() => window.indexedDB)
const loaded = await loadPersistence(storage)

export const host = initializeNessoStore(loaded, navigator.languages)
if (!window.nessoPersistence) requestPersistentStorage(host.store, navigator.storage)

host.registerRenderer({ id: 'concept-map' })
host.registerRenderer({ id: 'knowledge-graph' })

export const { store: nessoStore, registerVocab, registerTheme } = host

export const startAutosave = (
  prepare: () => void,
  viewport: { flush: () => void; pause: (paused: boolean) => void },
) => {
  const persistence = connectPersistence(host, storage, loaded)
  // Sync never starts from local records that could not be read, so they cannot replace the
  // shared document.
  const sync =
    window.nessoSync && !loaded.blocked.some((section) => section !== 'preferences')
      ? createSyncClient({
          host,
          bridge: window.nessoSync,
          flush: persistence.flush,
          backup: () => storage.backup(),
        })
      : undefined
  const stopSyncNotifications = sync && window.nessoSync?.subscribe(() => void sync.sync())
  void sync?.start()
  const prepareSave = () => {
    prepare()
    sync?.capture()
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    viewport.flush()
  }
  const save = async () => {
    prepareSave()
    return persistence.flush()
  }
  const stopMoveSave = window.nessoDataLocation?.beforeMove(async () => {
    prepareSave()
    viewport.pause(true)
    host.setWritesPaused(true)
    await sync?.prepareTransfer()
    return persistence.flush()
  })
  const stopMoveState = window.nessoDataLocation?.subscribe((state) => {
    if (!state.moving && !state.recoveryRequired) {
      host.setWritesPaused(false)
      viewport.pause(false)
    }
  })
  const flush = () => {
    viewport.flush()
    void persistence.flush()
  }
  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') flush()
  }
  // Leaving a note ends its edit session, so the note reaches other devices.
  const onFocusOut = () => sync?.capture()
  window.addEventListener('pagehide', flush)
  window.addEventListener('focusout', onFocusOut)
  document.addEventListener('visibilitychange', onVisibilityChange)
  return {
    ...persistence,
    save,
    sync,
    dispose: () => {
      stopSyncNotifications?.()
      sync?.dispose()
      stopMoveSave?.()
      stopMoveState?.()
      host.setWritesPaused(false)
      viewport.pause(false)
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('focusout', onFocusOut)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      void persistence.dispose()
    },
  }
}

export function useNessoStore<T>(
  selector: (state: HostState) => T,
  store: HostStore = nessoStore,
): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()))
}

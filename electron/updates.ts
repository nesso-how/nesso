import { CancellationToken } from 'builder-util-runtime'
import type { AppUpdater } from 'electron-updater'
import type { AutoUpdater, IpcMain, WebContents } from 'electron'
import { gt } from 'semver'
import { ElectronError } from './errors.ts'
import type { TrustedRequest } from './ipc.ts'
import { logError, logInfo } from './logs.ts'

export type UpdateState = {
  status: 'downloading' | 'ready' | 'saving' | 'installing'
  version: string
  error?: 'download' | 'save' | 'install'
} | null

export type UpdateCheck = UpdateState | 'failed'

export type UpdateBridge = {
  subscribe: (listener: (state: UpdateState) => void) => () => void
  check: () => Promise<UpdateCheck>
  restart: () => void
  startupComplete: () => void
  beforeInstall: (save: () => Promise<boolean>, confirm: () => Promise<boolean>) => () => void
}

export const INSTALL_TIMEOUT_MS = 30_000
export const CONFIRM_TIMEOUT_MS = 10 * 60 * 1000
export const STARTUP_CHECK_FALLBACK_MS = 60_000

export function connectUpdates(
  updater: AppUpdater,
  nativeUpdater: AutoUpdater | undefined,
  notify: (state: UpdateState) => void,
  installOnQuit = false,
) {
  let state: UpdateState = null
  let checking: Promise<boolean> | undefined
  let download: CancellationToken | undefined
  let progress = false
  let installTimer: ReturnType<typeof setTimeout> | undefined
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = installOnQuit
  updater.allowDowngrade = false

  const publish = (next: NonNullable<UpdateState>) => {
    state = next
    logInfo('update', next)
    notify(state)
  }
  const idle = () => !state || state.status === 'ready' || state.error === 'download'
  let failure: unknown
  const fail = (error: unknown) => {
    if (error === failure) return
    failure = error
    logError(
      new ElectronError([
        { path: 'update', message: error instanceof Error ? error.message : String(error) },
      ]),
    )
    clearTimeout(installTimer)
    if (state?.status === 'saving' || state?.status === 'installing')
      publish({ ...state, status: 'ready', error: 'install' })
    else if (state?.status === 'downloading') publish({ ...state, error: 'download' })
  }
  const expire = (version: string, ms: number) => {
    clearTimeout(installTimer)
    installTimer = setTimeout(() => publish({ status: 'ready', version, error: 'save' }), ms)
  }

  updater.on('error', fail)
  updater.on('update-available', ({ version }) => {
    if (!idle() || download) return
    if (state?.status === 'ready' && !gt(version, state.version)) return
    const token = new CancellationToken()
    download = token
    progress = true
    publish({ status: 'downloading', version })
    void updater
      .downloadUpdate(token)
      .catch((error) => {
        if (!token.cancelled) fail(error)
      })
      .finally(() => {
        download = undefined
      })
  })
  updater.on('download-progress', () => {
    progress = true
  })
  updater.on('update-downloaded', () => {
    if (state?.status !== 'downloading' || state.error) return
    if (!nativeUpdater) return publish({ status: 'ready', version: state.version })
    try {
      nativeUpdater.checkForUpdates()
    } catch (error) {
      fail(error)
    }
  })
  nativeUpdater?.on('update-downloaded', () => {
    if (state?.status === 'downloading' && !state.error)
      publish({ status: 'ready', version: state.version })
  })

  const run = async () => {
    try {
      await updater.checkForUpdates()
      return true
    } catch (error) {
      fail(error)
      return false
    }
  }
  const check = () => {
    if (!idle() || download) return Promise.resolve(true)
    checking ??= run().finally(() => {
      checking = undefined
    })
    return checking
  }
  let started = false
  const start = () => {
    clearTimeout(fallback)
    if (started) return
    started = true
    void check()
  }
  const fallback = setTimeout(start, STARTUP_CHECK_FALLBACK_MS)
  setInterval(
    () => {
      if (state?.status === 'downloading' && !state.error && !progress) {
        download?.cancel()
        fail(new ElectronError([{ path: 'update', message: 'Update download stalled' }]))
      }
      progress = false
      void check()
    },
    60 * 60 * 1000,
  ).unref()

  return {
    getState: () => state,
    installing: () => state?.status === 'saving' || state?.status === 'installing',
    start,
    check: async (): Promise<UpdateCheck> =>
      state?.status === 'ready' || (await check()) ? state : 'failed',
    restart: () => {
      if (state?.status !== 'ready') return
      const { version } = state
      expire(version, 10_000)
      publish({ status: 'saving', version })
    },
    confirming: () => {
      if (state?.status === 'saving') expire(state.version, CONFIRM_TIMEOUT_MS)
    },
    install: (saved: boolean) => {
      if (state?.status !== 'saving') return
      clearTimeout(installTimer)
      if (!saved) return publish({ ...state, status: 'ready', error: 'save' })
      publish({ ...state, status: 'installing' })
      try {
        updater.quitAndInstall()
      } catch (error) {
        return fail(error)
      }
      installTimer = setTimeout(() => {
        if (state?.status === 'installing')
          fail(new ElectronError([{ path: 'update', message: 'Update did not restart' }]))
      }, INSTALL_TIMEOUT_MS)
    },
  }
}

export function broadcastUpdateState(
  windows: () => readonly { webContents: Pick<WebContents, 'send'> }[],
): (state: UpdateState) => void {
  return (state) => {
    for (const { webContents } of windows()) {
      webContents.send('update:state', state)
      if (state?.status === 'saving') webContents.send('update:prepare')
    }
  }
}

export function connectUpdateIpc(
  ipc: Pick<IpcMain, 'on' | 'handle'>,
  trusted: TrustedRequest,
  updates: ReturnType<typeof connectUpdates>,
  canRestart: () => boolean,
): void {
  ipc.on('update:subscribe', (event) => {
    if (trusted(event)) event.sender.send('update:state', updates.getState())
  })
  ipc.handle('update:check', (event) => (trusted(event) ? updates.check() : 'failed'))
  ipc.on('update:startup-complete', (event) => {
    if (trusted(event)) updates.start()
  })
  ipc.on('update:restart', (event) => {
    if (trusted(event) && canRestart()) updates.restart()
  })
  ipc.on('update:confirming', (event) => {
    if (trusted(event)) updates.confirming()
  })
  ipc.on('update:install', (event, saved: unknown) => {
    if (trusted(event)) updates.install(saved === true)
  })
}

import {
  app,
  autoUpdater,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  protocol,
  screen,
  session,
  shell,
  webContents,
} from 'electron'
import electronUpdater from 'electron-updater'
import path from 'node:path'
import { connectLogs, logError } from './logs.ts'
import { broadcastUpdateState, connectUpdateIpc, connectUpdates } from './updates.ts'
import { connectMcp } from './mcp/mcp.ts'
import { connectNotesLinks, connectExternalLinks } from './shell/links.ts'
import { connectDesktopPersistence } from './persistence/persistence.ts'
import { appUrl, createTrustedRequest, type TrustedRequest } from './ipc.ts'
import { createDataLocation } from './persistence/data-location/index.ts'
import { connectDataLocation } from './persistence/data-location/ipc.ts'
import { connectSync } from './sync/ipc.ts'
import { clearSyncReplacement } from './sync/record.ts'
import { serveAppAsset } from './shell/asset-protocol.ts'
import { connectFiles } from './files/files.ts'
import { connectPlugins } from './plugins/plugins.ts'
import { connectPluginTermination } from './plugins/termination.ts'
import { connectStartupCheck } from './startup-check.ts'
import { createWindowState } from './shell/window-state.ts'
import { connectWindowZoom } from './shell/zoom.ts'
import { connectAppearance } from './shell/appearance.ts'
import { connectPermissions } from './shell/permissions.ts'
import { createRecordReplacement } from './persistence/record-replacement.ts'
import { connectMenu, connectTabShortcuts } from './shell/menu.ts'
import { connectReleaseLaunch } from './shell/release-launch.ts'
import { createAutomaticBackups } from './persistence/automatic-backups.ts'
import { createFileStorage } from './persistence/file-storage.ts'
import { removeChatData } from './persistence/chat-cleanup.ts'
import { releasesUrl } from '../shared/link-policy.ts'

const dev = !app.isPackaged && process.argv.includes('--dev')
if (dev) nativeTheme.themeSource = 'light'
const rendererUrl = appUrl(dev)
const root = path.join(app.getAppPath(), 'dist')
const startupCheckProfile = process.env.NESSO_STARTUP_CHECK_PROFILE
const updateFeed = startupCheckProfile && process.env.NESSO_UPDATE_FEED
const updatesEnabled = app.isPackaged && (!startupCheckProfile || Boolean(updateFeed))
const installUpdatesOnQuit =
  !updateFeed && (process.platform === 'win32' || Boolean(process.env.APPIMAGE))
if (startupCheckProfile) connectStartupCheck(startupCheckProfile, Boolean(updateFeed))

if (!app.requestSingleInstanceLock()) app.exit(0)

protocol.registerSchemesAsPrivileged([
  { scheme: 'nesso', privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

const report = (error: unknown): void => {
  logError(error)
  if (!app.isReady()) return app.exit(1)
  const choice = dialog.showMessageBoxSync({
    type: 'error',
    title: 'Nesso',
    ...(app.getLocale().startsWith('it')
      ? {
          message:
            'Impossibile aprire i dati locali. Verifica che la cartella dati e gli eventuali dischi esterni siano accessibili, poi riapri Nesso. Nessun dato è stato sostituito.',
          buttons: ['Chiudi', 'Scarica l’ultima versione'],
        }
      : {
          message:
            'Could not open local data. Make sure the data folder and any external drives are accessible, then reopen Nesso. No data has been replaced.',
          buttons: ['Close', 'Download latest version'],
        }),
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  if (choice !== 1) return app.exit(1)
  void shell.openExternal(releasesUrl).then(
    () => app.exit(1),
    () => app.exit(1),
  )
}

const connectDesktopUpdates = (
  trusted: TrustedRequest,
  canRestart: () => boolean,
): (() => boolean) => {
  if (!updatesEnabled) return () => false
  if (updateFeed) electronUpdater.autoUpdater.setFeedURL({ provider: 'generic', url: updateFeed })
  const updates = connectUpdates(
    electronUpdater.autoUpdater,
    process.platform === 'darwin' ? autoUpdater : undefined,
    broadcastUpdateState(() => BrowserWindow.getAllWindows()),
    installUpdatesOnQuit,
  )
  connectUpdateIpc(ipcMain, trusted, updates, canRestart)
  return updates.installing
}

const createWindow = async (
  connectPersistence: (window: BrowserWindow) => void,
  dark: () => boolean,
): Promise<void> => {
  const state = createWindowState(app.getPath('userData'), screen)
  const window = new BrowserWindow({
    ...state.bounds,
    minWidth: 720,
    minHeight: 480,
    show: false,
    backgroundColor: dark() ? '#1c1d20' : '#ffffff',
    icon: path.join(root, 'icon-512.png'),
    webPreferences: {
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
    },
  })
  state.track(window)
  connectWindowZoom(window, app.getPath('userData'))
  connectPersistence(window)
  window.webContents.on('will-navigate', (event) => {
    if (event.url !== rendererUrl) event.preventDefault()
  })
  connectExternalLinks(window.webContents, (url) => shell.openExternal(url))
  connectTabShortcuts(window.webContents)
  await window.loadURL(rendererUrl)
  window.setBounds(state.bounds)
  if (state.maximized) window.maximize()
  window.show()
}

app
  .whenReady()
  .then(async () => {
    const trusted = createTrustedRequest(rendererUrl)
    connectLogs(app, ipcMain, trusted)
    const dark = connectAppearance(ipcMain, trusted, nativeTheme, app.getPath('userData'))
    connectMenu(trusted, !app.isPackaged)
    connectNotesLinks(ipcMain, trusted, (url) => shell.openExternal(url))
    connectFiles(trusted)
    connectPlugins(trusted)
    connectPluginTermination(ipcMain, trusted, () => webContents.getAllWebContents())
    const location = await createDataLocation(app.getPath('userData'))
    await createRecordReplacement(() => location.directory()).recover(() =>
      clearSyncReplacement(location.directory()),
    )
    for (const error of await removeChatData(app.getPath('userData'), () => location.directory()))
      logError(error)
    connectReleaseLaunch(
      ipcMain,
      (event) => !dev && trusted(event),
      app.getPath('userData'),
      app.getVersion(),
    )
    const mcp = connectMcp(trusted, location)
    const installingUpdate = connectDesktopUpdates(trusted, () => !location.state().moving)
    const automatic = await createAutomaticBackups(
      app.getPath('userData'),
      createFileStorage(() => location.directory()),
      app.getVersion(),
      location,
    )
    let syncFolder = (): string | undefined => undefined
    const dataLocation = connectDataLocation(
      trusted,
      location,
      () => installingUpdate() || mcp.busy(),
      automatic,
      () => syncFolder(),
    )
    syncFolder = connectSync(
      trusted,
      () => location.directory(),
      () => dataLocation.locked() || location.state().moving,
      dataLocation.generation,
    ).folder
    const connectPersistence = connectDesktopPersistence(
      trusted,
      location,
      dataLocation.locked,
      dataLocation.generation,
    )
    connectPermissions(session.defaultSession, rendererUrl, () => BrowserWindow.getAllWindows())
    protocol.handle('nesso', (request) => serveAppAsset(root, request))
    await createWindow(connectPersistence, dark)
    app.on('activate', () => {
      if (location.state().moving || dataLocation.locked()) return
      if (BrowserWindow.getAllWindows().length === 0)
        void createWindow(connectPersistence, dark).catch(report)
    })
  })
  .catch(report)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

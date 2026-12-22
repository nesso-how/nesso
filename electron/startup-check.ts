import { app } from 'electron'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { ElectronError } from './errors.ts'

export function connectStartupCheck(profile: string, update: boolean): void {
  if (!path.isAbsolute(profile))
    throw new ElectronError([
      { path: 'startup-check', message: 'Expected an absolute profile path' },
    ])
  app.setPath('userData', profile)
  app.setAppLogsPath(path.join(profile, 'logs'))
  const fail = (error: unknown) => {
    console.error(error)
    app.exit(1)
  }
  const deadline = setTimeout(
    () => fail(new ElectronError([{ path: 'startup-check', message: 'Startup timed out' }])),
    update ? 240_000 : 45_000,
  )
  process.on('uncaughtException', fail)
  process.on('unhandledRejection', fail)
  app.on('browser-window-created', (_event, window) => {
    window.webContents.on('preload-error', (_event, _file, error) => fail(error))
    window.webContents.on('render-process-gone', (_event, details) => fail(details))
    window.webContents.on('did-fail-load', (_event, code, description) =>
      fail({ code, description }),
    )
    window.webContents.once('did-finish-load', () => {
      void window.webContents
        .executeJavaScript(`new Promise((resolve, reject) => {
        let stage = 'startup'
        window.addEventListener('error', (event) => reject(stage + ': ' + (event.error?.stack ?? event.message)))
        window.addEventListener('unhandledrejection', (event) => reject(stage + ': ' + (event.reason?.stack ?? String(event.reason))))
        const timer = setInterval(() => {
          document.querySelector('.intro-skip')?.click()
          if (!document.querySelector('#canvas [role="application"]')) return
          clearInterval(timer)
          if (!window.nessoPersistence || !window.nessoPlugins || !window.nessoDataLocation || !window.nessoBackups || !window.nessoUpdater) {
            reject('Desktop preload bridges are missing')
          } else if (!${update}) resolve(true)
          else {
            stage = 'update'
            window.nessoUpdater.subscribe((state) => {
              if (state?.status === 'ready') resolve(true)
              else if (state?.error) reject('Update ' + state.error + ' failed')
            })
          }
        }, 100)
      })`)
        .then(() => {
          writeFileSync(path.join(profile, 'startup-ready'), 'ready')
          app.quit()
        })
        .catch(fail)
    })
  })
  app.once('will-quit', () => clearTimeout(deadline))
}

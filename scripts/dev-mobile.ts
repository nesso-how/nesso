import { spawn } from 'node:child_process'

const openWindow = async (url: string) => {
  const { app, BrowserWindow } = await import('electron')
  app.commandLine.appendSwitch(
    'blink-settings',
    'primaryPointerType=2,availablePointerTypes=2,primaryHoverType=1,availableHoverTypes=1',
  )
  await app.whenReady()
  const window = new BrowserWindow({
    width: 390,
    height: 844,
    title: 'Nesso mobile',
    webPreferences: { partition: 'persist:nesso-mobile' },
  })
  window.setContentSize(390, 844)
  const { debugger: devtools } = window.webContents
  window.webContents.on('did-finish-load', async () => {
    if (!devtools.isAttached()) devtools.attach('1.3')
    await devtools.sendCommand('Emulation.setTouchEmulationEnabled', {
      enabled: true,
      maxTouchPoints: 5,
    })
    await devtools.sendCommand('Emulation.setEmitTouchEventsForMouse', {
      enabled: true,
      configuration: 'mobile',
    })
  })
  app.on('window-all-closed', () => app.quit())
  await window.loadURL(url)
}

const serve = async () => {
  const { createServer } = await import('vite')
  const server = await createServer({ server: { host: '127.0.0.1' } })
  await server.listen()
  const url = server.resolvedUrls!.local[0]
  server.printUrls()
  const electron = (await import('electron')).default as unknown as string
  const window = spawn(electron, [import.meta.filename, url], { stdio: 'inherit' })
  const stop = () => window.kill()
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  window.on('exit', async () => {
    await server.close()
    process.exit()
  })
}

if (process.versions.electron) void openWindow(process.argv.at(-1)!)
else await serve()

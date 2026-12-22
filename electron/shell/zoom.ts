import type { BrowserWindow } from 'electron'
import { z } from 'zod'
import { openLocalFile } from './local-file.ts'

const schema = z.strictObject({
  version: z.literal(1),
  zoomLevel: z.number(),
})

export function connectWindowZoom(window: BrowserWindow, directory: string) {
  const stored = openLocalFile(directory, 'zoom.json', schema)
  window.webContents.once('did-finish-load', () =>
    window.webContents.setZoomLevel(stored.value?.zoomLevel ?? 0),
  )
  window.on('close', () => {
    if (stored.readable) stored.write({ version: 1, zoomLevel: window.webContents.getZoomLevel() })
  })
}

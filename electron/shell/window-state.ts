import type { BrowserWindow, Display, Rectangle } from 'electron'
import { z } from 'zod'
import { openLocalFile } from './local-file.ts'

const rectangle = z.strictObject({
  x: z.int(),
  y: z.int(),
  width: z.int().positive(),
  height: z.int().positive(),
})
const schema = z.strictObject({
  bounds: rectangle,
  display: z.strictObject({ id: z.int(), workArea: rectangle }),
  maximized: z.boolean(),
})

type WindowDisplay = Pick<Display, 'id' | 'workArea'>

export function createWindowState(
  directory: string,
  screen: {
    getAllDisplays: () => WindowDisplay[]
    getDisplayMatching: (bounds: Rectangle) => WindowDisplay
  },
) {
  const stored = openLocalFile(directory, 'window-state.json', schema)
  const state = stored.value
  let bounds: Partial<Rectangle> = { width: 1280, height: 800 }
  if (state) {
    const display = screen.getAllDisplays().find((display) => display.id === state.display.id)
    const area = (display ?? screen.getDisplayMatching(state.bounds)).workArea
    const width = Math.min(state.bounds.width, area.width)
    const height = Math.min(state.bounds.height, area.height)
    const x = state.bounds.x + (display ? area.x - state.display.workArea.x : 0)
    const y = state.bounds.y + (display ? area.y - state.display.workArea.y : 0)
    bounds = {
      width,
      height,
      x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
      y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    }
  }
  return {
    bounds,
    maximized: state?.maximized ?? false,
    track: (window: BrowserWindow) => {
      let maximized = window.isMaximized()
      const updateMaximized = () => {
        if (!window.isMinimized()) maximized = window.isMaximized()
      }
      window.on('maximize', updateMaximized)
      window.on('unmaximize', updateMaximized)
      window.on('resize', updateMaximized)
      window.on('close', () => {
        updateMaximized()
        const { id, workArea } = screen.getDisplayMatching(window.getBounds())
        stored.write({ bounds: window.getNormalBounds(), display: { id, workArea }, maximized })
      })
    },
  }
}

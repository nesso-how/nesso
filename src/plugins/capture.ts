import { PluginError } from '@nesso-how/plugin/runtime'

const unavailable = (message: string) =>
  new PluginError('unavailable', [{ path: 'panel', message }])

const overlays = [
  '.nesso-toast',
  '.nesso-popup',
  '.nesso-sheet',
  '.update-position',
  '.splash',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[role="tooltip"]',
].join()

export function visiblePanelBounds(element: HTMLElement) {
  if (document.visibilityState !== 'visible')
    throw unavailable('Nesso is hidden or minimized. Ask the user to bring it to the front')
  const rect = element.getBoundingClientRect()
  const left = Math.max(0, rect.left)
  const top = Math.max(0, rect.top)
  const width = Math.min(innerWidth, rect.right) - left
  const height = Math.min(innerHeight, rect.bottom) - top
  if (width < 1 || height < 1)
    throw unavailable('The panel is not visible. Ask the user to show it in Nesso')
  const overlaps = (overlay: Element) => {
    if (overlay.contains(element)) return false
    const box = overlay.getBoundingClientRect()
    return (
      Math.min(box.right, left + width) > Math.max(box.left, left) &&
      Math.min(box.bottom, top + height) > Math.max(box.top, top)
    )
  }
  const sampled = [0.1, 0.5, 0.9].flatMap((x) =>
    [0.1, 0.5, 0.9].map((y) => document.elementFromPoint(left + width * x, top + height * y)),
  )
  if (
    sampled.some((hit) => hit !== element && !hit?.closest('.side-panel > .panel-toggle')) ||
    [...document.querySelectorAll(overlays)].some(overlaps)
  )
    throw unavailable(
      'Another Nesso surface covers the panel. Ask the user to close dialogs, menus or notifications over it',
    )
  return { x: left, y: top, width, height }
}

import assert from 'node:assert/strict'
import test from 'node:test'
import { PluginError } from '@nesso-how/plugin/runtime'
import { visiblePanelBounds } from './capture.ts'

const box = (left: number, top: number, right: number, bottom: number, selector = '') => ({
  selector,
  getBoundingClientRect: () => ({
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  }),
  contains: () => false,
  closest(query: string) {
    return query === selector ? this : null
  },
})

test('panel bounds are clipped to the viewport and rejected when hidden, hit by another element or overlapped by a host overlay', (t) => {
  const panel = box(-10, 50, 600, 900)
  const page = {
    visibilityState: 'visible',
    hit: panel as object,
    overlays: [] as ReturnType<typeof box>[],
  }
  const globals = {
    innerWidth: 800,
    innerHeight: 600,
    document: {
      get visibilityState() {
        return page.visibilityState
      },
      elementFromPoint: () => page.hit,
      querySelectorAll: (query: string) =>
        page.overlays.filter(({ selector }) => query.split(',').includes(selector)),
    },
  }
  const descriptors = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  )
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, value })
  t.after(() => {
    for (const [key, descriptor] of descriptors)
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
  })
  const bounds = () => visiblePanelBounds(panel as unknown as HTMLElement)
  const rejected = (message: RegExp) =>
    assert.throws(bounds, (error: unknown) => {
      assert.ok(error instanceof PluginError)
      assert.equal(error.code, 'unavailable')
      assert.match(error.issues[0].message, message)
      return true
    })
  const expected = { x: 0, y: 50, width: 600, height: 550 }
  page.overlays = [
    box(600, 50, 700, 100, '.nesso-toast'),
    { ...box(0, 0, 800, 600, '.nesso-sheet'), contains: () => true },
    box(590, 560, 700, 600, '.unrelated'),
  ]
  page.hit = box(572, 300, 600, 352, '.side-panel > .panel-toggle')
  assert.deepEqual(bounds(), expected)
  page.overlays = [box(590, 560, 700, 600, '.nesso-toast')]
  rejected(/covers the panel/)
  page.overlays = []
  page.hit = box(0, 0, 1, 1, '.panel-toggle')
  rejected(/covers the panel/)
  page.hit = panel
  page.visibilityState = 'hidden'
  rejected(/hidden or minimized/)
})

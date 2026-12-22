import assert from 'node:assert/strict'
import { ipcMain, nativeImage } from 'electron'
import type { FileSaveOptions } from '@nesso-how/plugin/runtime'
import { imageBounds } from '../../packages/concept-map/src/image-bounds.ts'
import { listPlugins, openFixtureWorkspace, waitFor, type CheckContext } from '../helpers.ts'

export async function verifyImages(context: CheckContext) {
  context.window.setSize(1280, 900)
  const scale = 4
  let written: FileSaveOptions | undefined
  listPlugins()
  ipcMain.handle('files:save', (_event, _id: string, options: FileSaveOptions) => {
    written = options
    return { saved: true }
  })
  ipcMain.on('files:cancel', () => {})
  const { evaluate } = await openFixtureWorkspace(context, context.name === 'desktop')
  if (context.name === 'static-web')
    await evaluate(
      `window.showSaveFilePicker=async({suggestedName})=>({createWritable:async()=>({write:async(bytes)=>{window.__imageFile={name:suggestedName,mediaType:'image/png',base64:btoa(Array.from(bytes,byte=>String.fromCharCode(byte)).join(''))}},close:async()=>{},abort:async()=>{}})});void 0`,
    )
  await waitFor(
    () => evaluate<boolean>(`!!document.querySelector('#canvas .react-flow__edge-path')`),
    Boolean,
  )
  await waitFor(
    () =>
      evaluate<string>(`document.querySelector('#canvas .react-flow__viewport').style.transform`),
    (transform) => !!transform && transform !== 'translate(0px, 0px) scale(1)',
  )
  await evaluate(
    `document.querySelector('#canvas .react-flow__edge-interaction').dispatchEvent(new MouseEvent('click',{bubbles:true}))`,
  )
  await waitFor(
    () => evaluate<boolean>(`!!document.querySelector('#canvas [data-bend-id]')`),
    Boolean,
  )
  const transform = `document.querySelector('#canvas [data-bend-id]').getAttribute('transform')`
  const initial = await evaluate<string>(transform)
  const point = await evaluate<{ x: number; y: number }>(
    `(()=>{const box=document.querySelector('#canvas [data-bend-id]').getBoundingClientRect();return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)}})()`,
  )
  const pointer = (type: 'mouseDown' | 'mouseMove' | 'mouseUp', x = point.x, y = point.y) =>
    context.window.webContents.sendInputEvent({
      type,
      button: 'left',
      modifiers: type === 'mouseMove' ? ['leftbuttondown'] : [],
      clickCount: 1,
      x,
      y,
    })
  context.window.webContents.sendInputEvent({ type: 'mouseMove', x: point.x, y: point.y })
  await waitFor(
    () =>
      evaluate<boolean>(
        `!!document.elementFromPoint(${point.x},${point.y})?.closest('#canvas [data-bend-id]')`,
      ),
    Boolean,
  )
  await evaluate(
    `window.__released=false;addEventListener('pointerup',()=>{window.__released=true},{capture:true,once:true})`,
  )
  pointer('mouseDown')
  pointer('mouseMove', point.x + 40, point.y + 50)
  pointer('mouseUp', point.x + 40, point.y + 50)
  await waitFor(() => evaluate<boolean>('window.__released'), Boolean)
  assert.notEqual(await evaluate<string>(transform), initial)
  await evaluate(
    `document.querySelector('#canvas .react-flow__pane').dispatchEvent(new MouseEvent('click',{bubbles:true}))`,
  )
  const canvas = '#canvas .react-flow'
  const { webContents } = context.window
  const ready = (script: string) => waitFor(() => evaluate<boolean>(script), Boolean)
  const key = (keyCode: string) => {
    webContents.sendInputEvent({ type: 'keyDown', keyCode })
    webContents.sendInputEvent({ type: 'keyUp', keyCode })
  }
  const handle = async (label: string) => {
    const selector = JSON.stringify(`${canvas} [aria-label="${label}"]`)
    await ready(`document.querySelector(${selector})?.getAttribute('aria-hidden')==='false'`)
    await evaluate(`document.querySelector(${selector}).focus()`)
    key('Enter')
  }
  const click = (selector: string) =>
    evaluate(
      `document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('click',{bubbles:true}))`,
    )
  await click(`${canvas} .react-flow__node[data-id="urn:nesso:example:coffee"]`)
  await handle('Connect from Coffee')
  await handle('Connect to Focus')
  await ready(`document.activeElement?.matches('${canvas} .react-flow__node[aria-label="Focus"]')`)
  await ready(`!!document.querySelector('#relation-label')`)
  await evaluate(`document.querySelector('#relation-label').focus()`)
  await webContents.insertText('can disrupt')
  key('Enter')

  const shared = `${canvas} .relation-bundle-shared`
  const branchId = JSON.stringify([
    'urn:nesso:example:coffee',
    'urn:nesso:example:disrupts',
    'urn:nesso:example:focus',
  ])
  const branch = `${canvas} .react-flow__edge[data-id="${branchId.replaceAll('"', '\\"')}"]`
  await ready(
    `document.querySelector('${shared} .react-flow__edge-text')?.textContent==='can disrupt'`,
  )
  await click(`${shared} .react-flow__edge-textbg`)
  await ready(`document.querySelectorAll('${canvas} .react-flow__edge.selected').length===3`)
  await click(`${branch} .react-flow__edge-interaction`)
  await ready(
    `document.querySelector(${JSON.stringify(`${branch}.selected`)}) &&
      document.querySelectorAll('${canvas} .react-flow__edge.selected').length===1`,
  )
  await click(`${canvas} .react-flow__pane`)
  if (context.name === 'desktop') {
    const ratio = await evaluate<number>('devicePixelRatio')
    webContents.setZoomLevel(1)
    await ready(`devicePixelRatio > ${ratio}`)
  }
  await ready(
    `!document.getAnimations().some(animation => animation.transitionProperty === 'width')`,
  )
  await evaluate(
    `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
  )

  const before = await evaluate<{ transform: string; selected: number }>(
    `({transform:document.querySelector('#canvas .react-flow__viewport').style.transform,selected:document.querySelectorAll('#canvas .selected').length})`,
  )
  const geometry = await evaluate<{
    rects: { x: number; y: number; width: number; height: number }[]
    edges: { x: number; y: number }[][]
  }>(`(() => {
    const viewport = document.querySelector('#canvas .react-flow__viewport')
    const origin = viewport.getBoundingClientRect()
    const zoom = new DOMMatrix(getComputedStyle(viewport).transform).a
    return {
      rects: [...viewport.querySelectorAll('.react-flow__node, .react-flow__edge-path, .react-flow__edge-textwrapper')].map(node => {
        const rect = node.getBoundingClientRect()
        return { x: (rect.left - origin.left) / zoom, y: (rect.top - origin.top) / zoom, width: rect.width / zoom, height: rect.height / zoom }
      }),
      edges: [...viewport.querySelectorAll('.react-flow__edge-path')].map(path =>
        (path.closest('.relation-bundle-shared') ? [0.12, 0.22, 0.78, 0.88] : [0.2, 0.35, 0.65, 0.8]).map(fraction => {
          const point = path.getPointAtLength(path.getTotalLength() * fraction)
          return { x: point.x, y: point.y }
        })),
    }
  })()`)
  assert.ok(geometry.edges.length > 0, 'The export fixture must contain relations')
  const trigger = `#canvas header button[aria-haspopup="menu"]:not(.canvas-tabs-more):not([disabled])`
  await waitFor(
    () => evaluate<boolean>(`!!document.querySelector(${JSON.stringify(trigger)})`),
    Boolean,
  )
  await evaluate(`document.querySelector(${JSON.stringify(trigger)}).click()`)
  await waitFor(
    () =>
      evaluate<boolean>(
        `[...document.querySelectorAll('[role="menuitem"]')].some(item=>item.textContent.trim()==='Export PNG')`,
      ),
    Boolean,
  )
  await evaluate(
    `[...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent.trim()==='Export PNG').click()`,
  )
  const file = await waitFor(
    async () =>
      context.name === 'desktop'
        ? written
        : await evaluate<FileSaveOptions | undefined>('window.__imageFile'),
    Boolean,
  )
  assert.ok(file && 'base64' in file)
  assert.match(file.name, /\.png$/)
  assert.equal(file.mediaType, 'image/png')
  const bytes = Buffer.from(file.base64, 'base64')
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  const image = nativeImage.createFromBuffer(bytes)
  const { width, height } = image.getSize()
  assert.ok(!image.isEmpty(), 'The saved file must be a decodable PNG')
  const bitmap = image.toBitmap()
  const bounds = imageBounds(geometry.rects, scale)
  const background = bitmap.subarray(0, 4)
  for (const [index, edge] of geometry.edges.entries()) {
    const visible = edge.filter((point) => {
      const x = Math.round((point.x - bounds.x) * scale)
      const y = Math.round((point.y - bounds.y) * scale)
      assert.ok(x >= 2 && x < width - 2 && y >= 2 && y < height - 2)
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const offset = ((y + dy) * width + x + dx) * 4
          if (!bitmap.subarray(offset, offset + 4).equals(background)) return true
        }
      return false
    })
    assert.ok(visible.length >= 3, `Relation ${index} must appear in the PNG pixels`)
  }
  assert.deepEqual(
    await evaluate(
      `({transform:document.querySelector('#canvas .react-flow__viewport').style.transform,selected:document.querySelectorAll('#canvas .selected').length})`,
    ),
    before,
  )
  await waitFor(() => evaluate<boolean>(`!document.querySelector('.graph-image-export')`), Boolean)
}

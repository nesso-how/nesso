import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { NessoError } from '@nesso-how/errors'
import { newIri, parseGraph, serializeGraph } from '@nesso-how/schema'
import { documentVersion, preferencesVersion } from '../src/store/migrations.ts'
import { defaultPanels } from '../src/store/settings.ts'

const root = path.resolve(import.meta.dirname, '..')
const port = 9333
const profile = await mkdtemp(path.join(tmpdir(), 'nesso-screenshot-'))
const { graph, maps } = parseGraph(
  JSON.parse(await readFile(path.join(root, 'site/nesso-understanding.jsonld'), 'utf8')),
)
const map = maps.find(({ name }) => name === 'Learning')!
const write = (name: string, value: unknown) =>
  writeFile(path.join(profile, `${name}.json`), JSON.stringify(value))
await write('document', {
  version: documentVersion,
  documentId: newIri(),
  graph: serializeGraph(graph),
  workspace: { maps, pinnedMapIds: [map.id], mapGroups: [] },
  view: { activeMapId: map.id, viewports: {} },
})
await write('preferences', {
  version: preferencesVersion,
  preferences: {
    locale: 'en',
    introSeen: true,
    activeVocabId: 'base-vocab',
    activeRendererId: 'concept-map',
    activeThemeId: 'kernel-theme',
    panels: { ...defaultPanels, inspectorWidth: 360 },
    appearance: 'light',
  },
})
await write('window-state', {
  bounds: { x: 100, y: 60, width: 1280, height: 906 },
  display: { id: 0, workArea: { x: 0, y: 0, width: 1, height: 1 } },
  maximized: false,
})

const electron: string = createRequire(import.meta.url)('electron')
const app = spawn(electron, ['.', `--remote-debugging-port=${port}`], {
  cwd: root,
  env: { ...process.env, NESSO_USER_DATA: profile },
  stdio: 'inherit',
})
app.on('exit', (code) => process.exit(code ?? 0))

async function retry<T>(attempt: () => Promise<T | undefined>): Promise<T> {
  for (let tries = 0; tries < 100; tries++) {
    const value = await attempt().catch(() => undefined)
    if (value !== undefined) return value
    await delay(200)
  }
  throw new NessoError([{ path: 'site-screenshot', message: 'The app did not become ready' }])
}

const page = await retry(async () => {
  const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as {
    type: string
    webSocketDebuggerUrl: string
  }[]
  return targets.find(({ type }) => type === 'page')
})
const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }))
let id = 0
const send = (method: string, params: object) =>
  new Promise<{ result?: { result?: { value?: unknown } } }>((resolve) => {
    const current = ++id
    const listener = (event: MessageEvent) => {
      const message = JSON.parse(String(event.data))
      if (message.id !== current) return
      socket.removeEventListener('message', listener)
      resolve(message)
    }
    socket.addEventListener('message', listener)
    socket.send(JSON.stringify({ id: current, method, params }))
  })
const locate = async () => {
  const { result } = await send('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const node = document.querySelector('[role="group"][aria-label="Connections"]')
      const box = node?.getBoundingClientRect()
      return box && !document.querySelector('.splash') && {
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
        selected: node.classList.contains('selected'),
      }
    })()`,
  })
  return result?.result?.value as { x: number; y: number; selected: boolean } | undefined
}
await retry(async () => {
  const before = await locate()
  await delay(300)
  const after = await locate()
  if (!before || !after || before.x !== after.x || before.y !== after.y) return
  if (after.selected) return true
  for (const type of ['mousePressed', 'mouseReleased'])
    await send('Input.dispatchMouseEvent', {
      type,
      x: after.x,
      y: after.y,
      button: 'left',
      clickCount: 1,
    })
})
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 800 })
socket.close()
console.log(
  'Ready. Press Cmd+Shift+4, then Space, and click the Nesso window without hovering over it.\n' +
    'Save it as site/public/nesso-understanding.png, then run:\n' +
    '  cwebp -q 90 site/public/nesso-understanding.png -o site/public/nesso-understanding.webp\n' +
    '  for w in 960 1440; do cwebp -q 90 -resize $w 0 site/public/nesso-understanding.png -o site/public/nesso-understanding-$w.webp; done\n' +
    'Quit the app when done.',
)

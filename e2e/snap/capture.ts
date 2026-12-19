import { app, ipcMain, nativeTheme, type BrowserWindow } from 'electron'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { format } from 'node:util'
import { NessoError } from '@nesso-how/errors'
import type { Locale } from '@nesso-how/i18n'
import { initializeNessoStore } from '../../src/store/initialize.ts'
import { parseBackup } from '../../src/store/backup.ts'
import { connectPersistence } from '../../src/store/persistence.ts'
import type { UpdateCheck, UpdateState } from '../../electron/updates.ts'
import type { PersistenceSection } from '../../shared/persistence.ts'
import { connectFixtureStorage, listExamplePlugin, listPlugins, waitFor } from '../helpers.ts'
import { openAppWindow, registerAppScheme, type Platform } from '../shell.ts'
import { labels, scenes, type Scene } from './scenes.ts'
import { connectFixtureSync } from './sync.ts'
import type { Step, Target } from './steps.ts'
import { flattenTree, type AxNode } from './tree.ts'

export type CaptureOptions = {
  scene?: string
  backup?: string
  platform: Platform
  profile: string
  output: string
  theme: 'light' | 'dark'
  lang: Locale
  width: number
  height: number
  compact: boolean
  element?: Target
  steps: Step[]
}

type Records = Partial<Record<PersistenceSection, unknown>>
type Located = AxNode & { session?: string; backendDOMNodeId?: number; offset: Point }
type Point = { x: number; y: number }

const options = JSON.parse(process.argv[2]) as CaptureOptions
const label = path.basename(options.output)
const log: string[] = []
const record =
  (level: 'error' | 'warning', original: (...args: unknown[]) => void) =>
  (...args: unknown[]) => {
    log.push(`${level} [main process] ${format(...args)}`)
    original(...args)
  }
console.error = record('error', console.error.bind(console))
console.warn = record('warning', console.warn.bind(console))

app.setPath('userData', options.profile)
app.commandLine.appendSwitch('lang', options.lang)
app.on('window-all-closed', () => {})
registerAppScheme()

const definitions = async () => {
  const read = async (id: string) =>
    JSON.parse(
      await readFile(
        path.resolve(import.meta.dirname, `../../dist/preinstalled/${id}/definition.json`),
        'utf8',
      ),
    )
  return {
    themes: await Promise.all(['kernel-theme', 'paper-theme', 'mist-theme'].map(read)),
    vocab: await read('base-vocab'),
  }
}

async function fixtureRecords(scene: Scene): Promise<Records> {
  if (!scene.fixture) return { ...scene.records }
  const host = initializeNessoStore({ blocked: [], issues: [] }, [options.lang])
  host.registerRenderer({ id: 'concept-map' })
  host.registerRenderer({ id: 'knowledge-graph' })
  const { themes, vocab } = await definitions()
  for (const theme of themes) host.registerTheme(theme)
  host.registerVocab(vocab)
  const records: Records = {}
  const persistence = connectPersistence(
    host,
    {
      read: async (section) => records[section],
      write: async (section, value) => {
        records[section] = structuredClone(value)
      },
      backup: async () => {},
    },
    { blocked: [], issues: [] },
  )
  host.store.applyOperations(scene.fixture(host.store.getState()))
  await persistence.dispose()
  if (scene.sync && options.platform === 'desktop')
    connectFixtureSync(host.store.getState(), scene.sync.concept, scene.sync.copy)
  return { ...records, ...scene.records }
}

async function backupRecords(file: string): Promise<Records> {
  const { records } = await parseBackup(JSON.parse(await readFile(file, 'utf8')))
  return Object.fromEntries(Object.entries(records).filter(([, value]) => value !== null))
}

const storeInIndexedDb = (records: Records) => `new Promise((resolve,reject)=>{
  const opened=indexedDB.open('nesso',1);
  opened.onupgradeneeded=()=>opened.result.createObjectStore('records');
  opened.onerror=()=>reject(opened.error);
  opened.onsuccess=()=>{
    const db=opened.result;
    const tx=db.transaction('records','readwrite');
    for(const [key,value] of Object.entries(${JSON.stringify(records)}))tx.objectStore('records').put(value,key);
    tx.oncomplete=()=>{db.close();resolve(null)};
    tx.onabort=()=>{db.close();reject(tx.error)};
  };
})`

const settle = `(async () => {
  await document.fonts.ready;
  await Promise.all(
    document.getAnimations()
      .filter(animation =>
        animation.animationName !== 'toast-progress' &&
        animation.effect?.getComputedTiming().iterations !== Infinity
      )
      .map(animation => animation.finished.catch(() => {}))
  );
})()`

function connectDebugger(window: BrowserWindow) {
  const { debugger: cdp } = window.webContents
  cdp.attach('1.3')
  const send = <T = Record<string, unknown>>(method: string, params?: object, session?: string) =>
    cdp.sendCommand(method, params, session) as Promise<T>
  const sessions = new Map<string, string>()
  const sources = new Map<string | undefined, string>([[undefined, 'app']])
  const touch = (session?: string) =>
    options.compact
      ? send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, session)
      : undefined
  const prepare = async (session?: string) => {
    await Promise.allSettled([
      send('Runtime.enable', {}, session),
      send('Log.enable', {}, session),
      send(
        'Target.setAutoAttach',
        { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
        session,
      ),
    ])
  }
  cdp.on('message', (_event, method, params, session) => {
    const source = sources.get(session || undefined) ?? 'frame'
    if (method === 'Target.attachedToTarget') {
      const { sessionId, targetInfo } = params as {
        sessionId: string
        targetInfo: { targetId: string; type: string; url: string }
      }
      sessions.set(targetInfo.targetId, sessionId)
      sources.set(sessionId, `${targetInfo.type} ${targetInfo.url}`)
      void (async () => {
        await prepare(sessionId)
        if (targetInfo.type === 'iframe') await touch(sessionId)?.catch(() => {})
        await send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {})
      })()
    }
    if (method === 'Target.detachedFromTarget') {
      const { sessionId, targetId } = params as { sessionId: string; targetId?: string }
      sources.delete(sessionId)
      if (targetId) sessions.delete(targetId)
    }
    if (method === 'Runtime.consoleAPICalled') {
      const { type, args } = params as {
        type: string
        args: { value?: unknown; description?: string; unserializableValue?: string }[]
      }
      const [first, ...rest] = args.map((arg) =>
        typeof arg.value === 'string'
          ? arg.value
          : (arg.description ?? arg.unserializableValue ?? JSON.stringify(arg.value)),
      )
      const styles = first?.split('%c').length - 1
      const text = [first?.replaceAll('%c', ''), ...rest.slice(styles)].join(' ')
      if (
        (type === 'error' || type === 'warning' || type === 'assert') &&
        !text.includes('Electron Security Warning')
      )
        log.push(`${type === 'warning' ? 'warning' : 'error'} [${source}] ${text}`)
    }
    if (method === 'Runtime.exceptionThrown') {
      const { exceptionDetails } = params as {
        exceptionDetails: { text: string; exception?: { description?: string } }
      }
      log.push(
        `error [${source}] ${exceptionDetails.exception?.description ?? exceptionDetails.text}`,
      )
    }
    if (method === 'Log.entryAdded') {
      const { entry } = params as { entry: { level: string; text: string; url?: string } }
      if (entry.level === 'error' || entry.level === 'warning')
        log.push(`${entry.level} [${source}] ${entry.text}${entry.url ? ` (${entry.url})` : ''}`)
    }
  })

  const call = async <T>(node: Located, declaration: string) => {
    const { object } = await send<{ object: { objectId: string } }>(
      'DOM.resolveNode',
      { backendNodeId: node.backendDOMNodeId },
      node.session,
    )
    const { result, exceptionDetails } = await send<{
      result: { value: T }
      exceptionDetails?: { text: string; exception?: { description?: string } }
    }>(
      'Runtime.callFunctionOn',
      { objectId: object.objectId, functionDeclaration: declaration, returnByValue: true },
      node.session,
    )
    if (exceptionDetails)
      throw new NessoError([
        {
          path: 'Runtime.callFunctionOn',
          message: exceptionDetails.exception?.description ?? exceptionDetails.text,
        },
      ])
    return result.value
  }

  const collect = async (
    session: string | undefined,
    frameId: string | undefined,
    offset: Point,
    prefix: string,
  ): Promise<Located[]> => {
    await send('Accessibility.enable', {}, session).catch(() => {})
    const { nodes } = await send<{ nodes: (AxNode & { backendDOMNodeId?: number })[] }>(
      'Accessibility.getFullAXTree',
      frameId ? { frameId } : {},
      session,
    )
    const id = (value: string) => `${prefix}${value}`
    const located: Located[] = nodes.map((node) => ({
      ...node,
      nodeId: id(node.nodeId),
      parentId: node.parentId && id(node.parentId),
      childIds: node.childIds?.map(id),
      session,
      offset,
    }))
    const nested = await Promise.all(
      located.map(async (node, index) => {
        if (node.role?.value !== 'Iframe' || !node.backendDOMNodeId) return []
        try {
          const { node: owner } = await send<{ node: { frameId?: string } }>(
            'DOM.describeNode',
            { backendNodeId: node.backendDOMNodeId },
            session,
          )
          if (!owner.frameId) return []
          const origin = await call<Point>(
            node,
            `function(){const box=this.getBoundingClientRect();const style=getComputedStyle(this);return {x:box.left+this.clientLeft+parseFloat(style.paddingLeft),y:box.top+this.clientTop+parseFloat(style.paddingTop)}}`,
          )
          const child = sessions.get(owner.frameId)
          const childOffset = { x: offset.x + origin.x, y: offset.y + origin.y }
          const childNodes = await collect(
            child ?? session,
            child ? undefined : owner.frameId,
            childOffset,
            `${prefix}${index}/`,
          )
          const root = childNodes.find((candidate) => !candidate.parentId)
          if (root) located[index] = { ...node, childIds: [...(node.childIds ?? []), root.nodeId] }
          return childNodes.map((candidate) =>
            candidate === root ? { ...candidate, parentId: node.nodeId } : candidate,
          )
        } catch {
          return []
        }
      }),
    )
    return [...located, ...nested.flat()]
  }

  const tree = async () => flattenTree(await collect(undefined, undefined, { x: 0, y: 0 }, ''))

  const find = async (target: Target, timeout = 20_000) => {
    const matches = (role: string, name: string) =>
      role.toLowerCase() === target.role.toLowerCase() && name === target.name
    let entry: Awaited<ReturnType<typeof tree>>[number] | undefined
    await waitFor(
      async () => (entry = (await tree()).find(({ role, name }) => matches(role, name))),
      Boolean,
      timeout,
    ).catch(() => {
      throw new NessoError([
        { path: 'target', message: `No ${target.role} ${JSON.stringify(target.name)} found` },
      ])
    })
    return entry!.node
  }

  const box = async (target: Target, timeout?: number) => {
    const node = await find(target, timeout)
    const rect =
      node.backendDOMNodeId === undefined
        ? undefined
        : await call<{ x: number; y: number; width: number; height: number }>(
            node,
            `function(){const text=this.nodeType===Node.TEXT_NODE;(text?this.parentElement:this).scrollIntoView({block:'nearest',inline:'nearest'});const range=document.createRange();range.selectNodeContents(this);const box=(text?range:this).getBoundingClientRect();return {x:box.x,y:box.y,width:box.width,height:box.height}}`,
          )
    if (!rect?.width || !rect.height)
      throw new NessoError([
        {
          path: 'target',
          message: `${target.role} ${JSON.stringify(target.name)} has no visible bounds`,
        },
      ])
    return { ...rect, x: rect.x + node.offset.x, y: rect.y + node.offset.y }
  }

  return { send, touch, prepare, tree, find, box }
}

function connectFixtureUpdater(updater: Scene['updater']) {
  const state: UpdateState = updater === 'ready' ? { status: 'ready', version: '1.0.0' } : null
  ipcMain.on('update:subscribe', ({ sender }) => sender.send('update:state', state))
  ipcMain.handle('update:check', (): UpdateCheck | Promise<UpdateCheck> => {
    if (updater === 'checking') return new Promise(() => {})
    return updater === 'error' ? 'failed' : state
  })
}

async function capture() {
  nativeTheme.themeSource = options.theme
  if (!options.scene && !options.backup)
    throw new NessoError([{ path: 'options', message: 'Expected a scene or a backup' }])
  const scene: Scene = options.scene ? scenes[options.scene] : {}
  // Scene fixtures may replace the default desktop handlers.
  const saved = options.platform === 'desktop' ? connectFixtureStorage(scene.settings) : undefined
  const records = options.backup ? await backupRecords(options.backup) : await fixtureRecords(scene)
  const steps = [...(scene.steps?.(labels(options.lang), options.compact) ?? []), ...options.steps]
  if (saved) {
    connectFixtureUpdater(scene.updater)
    for (const [section, value] of Object.entries(records)) saved.set(section, value)
    if (scene.examplePlugin) await listExamplePlugin()
    else listPlugins()
  }
  const { window, url, close } = await openAppWindow(options.platform, options.profile)
  const { blockedAsset } = scene
  if (blockedAsset)
    window.webContents.session.webRequest.onBeforeRequest((request, callback) =>
      callback({ cancel: new URL(request.url).pathname === blockedAsset }),
    )
  window.setContentSize(options.width, options.height)
  await window.loadURL('about:blank')
  const cdp = connectDebugger(window)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: options.width,
    height: options.height,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await cdp.touch()
  await cdp.prepare()
  const evaluate = <T>(script: string) => window.webContents.executeJavaScript(script) as Promise<T>
  const files: string[] = []
  const write = async (name: string, data: string | Buffer) => {
    await writeFile(path.join(options.output, name), data)
    files.push(name)
  }
  let failure: unknown
  try {
    if (options.platform === 'static-web' && Object.keys(records).length) {
      await window.loadURL(new URL('blank.html', url).href)
      await evaluate(storeInIndexedDb(records))
    }
    await window.loadURL(new URL(scene.path ?? '/', url).href)
    await waitFor(
      () =>
        evaluate<boolean>(
          `!!document.getElementById('root')?.childElementCount && !document.querySelector('.splash')`,
        ),
      Boolean,
    )
    const recovery = await evaluate<boolean>(`!!document.querySelector('.startup-recovery')`)
    if (recovery !== !!scene.startupRecovery)
      throw new NessoError([
        {
          path: 'startup',
          message: recovery
            ? 'The app opened a startup recovery screen'
            : 'The app did not open the expected startup recovery screen',
        },
      ])
    for (const step of steps) {
      if (step.kind === 'wait') await cdp.find(step)
      if (step.kind === 'click') {
        const { x, y, width, height } = await cdp.box(step)
        const point = { x: x + width / 2, y: y + height / 2 }
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
          await cdp.send('Input.dispatchMouseEvent', {
            type,
            ...point,
            button: step.button ?? 'left',
            clickCount: 1,
          })
      }
      if (step.kind === 'type') await cdp.send('Input.insertText', { text: step.text })
      if (step.kind === 'press') {
        const parts = step.key.split('+')
        const keyCode = parts.pop()!
        const modifiers = parts.map((part) =>
          part.toLowerCase(),
        ) as Electron.InputEvent['modifiers']
        for (const type of ['keyDown', 'char', 'keyUp'] as const)
          if (type !== 'char' || keyCode.length === 1)
            window.webContents.sendInputEvent({ type, keyCode, modifiers })
      }
      await settleFrames(window)
    }
  } catch (error) {
    failure = error
  }
  await rm(options.output, { recursive: true, force: true })
  await mkdir(options.output, { recursive: true })
  await settleFrames(window)
  const shot = async (clip?: object) =>
    Buffer.from(
      (
        await cdp.send<{ data: string }>('Page.captureScreenshot', {
          format: 'png',
          ...(clip && { clip }),
        })
      ).data,
      'base64',
    )
  await write('window.png', await shot())
  if (options.element && !failure) {
    try {
      const { x, y, width, height } = await cdp.box(options.element, 5_000)
      const [left, top] = await evaluate<[number, number]>(
        `[visualViewport.pageLeft,visualViewport.pageTop]`,
      )
      await write('element.png', await shot({ x: x + left, y: y + top, width, height, scale: 1 }))
    } catch (error) {
      failure = error
    }
  }
  await write('tree.txt', (await cdp.tree()).map(({ line }) => `${line}\n`).join(''))
  await write('console.txt', log.map((line) => `${line}\n`).join(''))
  close()
  const errors = log.filter((line) => line.startsWith('error ')).length
  console.log(`${label} (${options.platform})`)
  for (const file of files)
    console.log(`  ${path.relative(process.cwd(), path.join(options.output, file))}`)
  console.log(`  ${errors} console error${errors === 1 ? '' : 's'}`)
  if (failure) throw failure
}

async function settleFrames(window: BrowserWindow) {
  const { mainFrame } = window.webContents
  const fontsAndAnimationsReady = Promise.all(
    mainFrame.framesInSubtree.map((frame) => frame.executeJavaScript(settle).catch(() => {})),
  )
  const appPainted = fontsAndAnimationsReady
    .then(() =>
      mainFrame.executeJavaScript(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
      ),
    )
    .catch(() => {})
  let timeout: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>((resolve) => {
    timeout = setTimeout(resolve, 5_000)
  })
  await Promise.race([appPainted, deadline])
  clearTimeout(timeout)
}

app
  .whenReady()
  .then(capture)
  .then(
    () => app.exit(0),
    (error: unknown) => {
      process.stderr.write(`${label}: ${error instanceof Error ? error.message : String(error)}\n`)
      app.exit(1)
    },
  )

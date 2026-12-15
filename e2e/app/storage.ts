import assert from 'node:assert/strict'
import { once } from 'node:events'
import { viewportKey, type WorkspaceState } from '@nesso-how/core'
import { parseGraph } from '@nesso-how/schema'
import { connectPlugins } from '../../electron/plugins/plugins.ts'
import { appUrl, createTrustedRequest } from '../../electron/ipc.ts'
import type { PersistenceSection } from '../../shared/persistence.ts'
import { persistenceSections } from '../../shared/persistence.ts'
import type { Backup } from '../../shared/backup.ts'
import { connectFixtureStorage, waitFor, type CheckContext } from '../helpers.ts'

export async function verifyStorage({ window, url, name }: CheckContext) {
  const saved = name === 'desktop' ? connectFixtureStorage() : undefined
  if (saved) connectPlugins(createTrustedRequest(appUrl(false)))
  const evaluate = <T>(script: string) => window.webContents.executeJavaScript(script) as Promise<T>
  const indexedDb = (section: PersistenceSection, writing: boolean, value?: unknown) =>
    evaluate<unknown>(`new Promise((resolve,reject)=>{
    const opened=indexedDB.open('nesso',1);
    opened.onerror=()=>reject(opened.error);
    opened.onsuccess=()=>{
      const db=opened.result;
      const tx=db.transaction('records',${JSON.stringify(writing ? 'readwrite' : 'readonly')});
      const records=tx.objectStore('records');
      const request=${writing ? `records.put(${JSON.stringify(value)},${JSON.stringify(section)})` : `records.get(${JSON.stringify(section)})`};
      tx.oncomplete=()=>{db.close();resolve(${writing ? 'null' : 'request.result'})};
      tx.onabort=()=>{db.close();reject(tx.error)};
    };
  })`)
  const read = async (section: PersistenceSection) =>
    saved ? saved.get(section) : indexedDb(section, false)
  const write = async (section: PersistenceSection, value: unknown) => {
    if (saved) saved.set(section, value)
    else await indexedDb(section, true, value)
  }
  const reload = async (selector = '#canvas .react-flow') => {
    const loaded = once(window.webContents, 'did-finish-load')
    window.reload()
    await loaded
    await waitFor(
      () => evaluate<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`),
      Boolean,
    )
  }
  await window.loadURL(url)
  await waitFor(() => evaluate<boolean>(`!!document.querySelector('.intro')`), Boolean)
  await evaluate(`document.querySelector('.intro-skip').click()`)
  await waitFor(
    async () =>
      !!((await read('preferences')) as { preferences?: { introSeen?: boolean } } | undefined)
        ?.preferences?.introSeen,
    Boolean,
  )
  const document = await waitFor(
    async () =>
      (await read('document')) as
        | {
            documentId: string
            graph: { schemaVersion: number; '@graph': { '@id': string }[] }
            workspace: WorkspaceState
          }
        | undefined,
    Boolean,
  )
  assert.ok(document)
  const conceptId = parseGraph(document.graph).graph.concepts[0].id
  await write('plugin-storage', {
    version: 1,
    documentId: document.documentId,
    plugins: [
      {
        pluginId: 'nesso-plugin-not-installed',
        revision: 1,
        records: [
          { key: 'settings', value: { enabled: true } },
          { key: 'progress', conceptId, value: 'live' },
          { key: 'progress', conceptId: 'urn:missing', value: 'orphan' },
        ],
      },
    ],
  })
  await reload()
  const preserved = await waitFor(
    async () =>
      (await read('plugin-storage')) as {
        version: number
        plugins: { local: boolean; records: { scope?: { id: string } }[] }[]
      },
    (value) => value.version === 4 && value.plugins[0].records.length === 3,
  )
  assert.equal(preserved.plugins[0].local, false)
  assert.deepEqual(
    preserved.plugins[0].records.map((record) => record.scope?.id),
    [undefined, conceptId, 'urn:missing'],
  )
  const restored = (await read('document')) as typeof document
  assert.equal(restored.documentId, document.documentId)
  assert.deepEqual(restored.graph, document.graph)
  await write('plugin-storage', 'unreadable')
  await reload()
  await waitFor(
    () => evaluate<boolean>(`document.body.textContent.includes('plugin-storage')`),
    Boolean,
  )
  assert.equal(await read('plugin-storage'), 'unreadable')
  const protectedDocument = (await read('document')) as typeof document
  assert.equal(protectedDocument.documentId, document.documentId)
  assert.deepEqual(protectedDocument.graph, document.graph)
  const presentation = new Map(
    document.workspace.maps.flatMap(({ members }) =>
      members.map(({ id, ...member }) => [id, member]),
    ),
  )
  const { schemaVersion: _, ...legacyGraph } = document.graph
  const legacy = {
    version: 1,
    graph: {
      ...legacyGraph,
      '@graph': document.graph['@graph'].map((node) => ({
        ...node,
        ...presentation.get(node['@id']),
      })),
    },
    workspace: {
      activeViewId: document.workspace.activeMapId,
      viewports: document.workspace.viewports,
      savedViews: document.workspace.maps.map(({ members, ...map }) => ({
        ...map,
        pinned: false,
        conceptIds: members.map(({ id }) => id),
      })),
    },
  }
  await write('plugin-storage', undefined)
  await write('document', legacy)
  const originalRecords = Object.fromEntries(
    await Promise.all(
      persistenceSections.map(async (section) => [section, (await read(section)) ?? null]),
    ),
  )
  await reload()
  const upgraded = await waitFor(
    async () =>
      (await read('document')) as {
        version: number
        documentId: string
        graph: unknown
        workspace: object
      },
    (value) => value.version === 11,
  )
  assert.deepEqual(upgraded.graph, document.graph)
  assert.deepEqual(
    { ...upgraded.workspace, viewports: document.workspace.viewports },
    document.workspace,
  )
  const backups = saved
    ? [...saved.entries()]
        .filter(([key]) => key.startsWith('backup:'))
        .map(([, value]) => value as Backup)
    : await evaluate<Backup[]>(`new Promise((resolve,reject)=>{
      const opened=indexedDB.open('nesso',1);
      opened.onerror=()=>reject(opened.error);
      opened.onsuccess=()=>{
        const db=opened.result;
        const tx=db.transaction('records','readonly');
        const records=tx.objectStore('records');
        const request=records.openCursor();
        const originals=[];
        request.onsuccess=()=>{const cursor=request.result;if(!cursor)return;if(String(cursor.key).startsWith('backup:'))originals.push(cursor.value);cursor.continue()};
        tx.oncomplete=()=>{db.close();resolve(originals)};
        tx.onabort=()=>{db.close();reject(tx.error)};
      };
    })`)
  assert.equal(backups.length, 2)
  const documentBackup = backups.find(
    (backup) => (backup.records.document as { version: number }).version === 1,
  )
  assert.deepEqual(documentBackup?.records, originalRecords)
  const pluginBackup = backups.find(
    (backup) => (backup.records['plugin-storage'] as { version: number } | null)?.version === 1,
  )
  assert.ok(pluginBackup)
  assert.deepEqual(
    (
      pluginBackup.records['plugin-storage'] as {
        plugins: { records: { conceptId?: string }[] }[]
      }
    ).plugins[0].records.map(({ conceptId }) => conceptId),
    [undefined, conceptId, 'urn:missing'],
  )
  console.log(
    `${name}: plugin data preserved, unreadable storage protected, and document v1 upgraded with a complete backup`,
  )

  window.webContents.debugger.attach()
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  })
  const canvas = '#canvas [role="application"][aria-label="Graph"] canvas'
  const openGraph = () => evaluate(`document.querySelector('button[aria-label^="Graph "]').click()`)
  const zoomLevel = () =>
    evaluate<number>(
      `parseInt(document.querySelector('#canvas [aria-label="Zoom level"]')?.textContent, 10)`,
    )
  const graphBounds = (outlinesOnly = false) =>
    evaluate<[number, number, number, number] | null>(`(async () => {
      await document.fonts.ready;
      const canvas = document.querySelector('${canvas}');
      if (!canvas?.width || !canvas.height) return null;
      const { width, height } = canvas;
      const { data } = canvas.getContext('2d').getImageData(0,0,width,height);
      let left = width, top = height, right = 0, bottom = 0;
      for (let index = 0; index < data.length; index += 4) {
        if (Math.abs(data[index] - data[0]) < 32) continue;
        if (${outlinesOnly}) {
          const [red, green, blue] = data.subarray(index, index + 3);
          if (Math.max(red, green, blue) - Math.min(red, green, blue) < 25) continue;
        }
        const x = (index / 4) % width;
        const y = Math.floor(index / 4 / width);
        left = Math.min(left,x);
        top = Math.min(top,y);
        right = Math.max(right,x);
        bottom = Math.max(bottom,y);
      }
      return left < right ? [left,top,right,bottom] : null;
    })()`)
  const matches = (expected: readonly number[]) => (actual: readonly number[] | null) =>
    actual !== null && actual.every((value, index) => Math.abs(value - expected[index]) <= 3)
  const savedDocument = async () => (await read('document')) as typeof document
  const graphActive = ({ workspace }: typeof document) => workspace.activeMapId === null
  await openGraph()
  const fitted = await waitFor(graphBounds, Boolean)
  assert.ok(fitted)
  const fittedZoom = await waitFor(zoomLevel, Number.isFinite)
  await waitFor(savedDocument, graphActive)
  await evaluate(`(() => {
    const canvas = document.querySelector('${canvas}');
    const { left, top, width, height } = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new WheelEvent('wheel', {
      deltaY: -150, clientX: left + width * 0.4, clientY: top + height * 0.4, cancelable: true
    }));
  })()`)
  const zoomed = await waitFor(
    graphBounds,
    (box) => box !== null && box[2] - box[0] > fitted[2] - fitted[0] + 20,
  )
  assert.ok(zoomed)
  const manualZoom = await waitFor(zoomLevel, (value) => value > fittedZoom)
  await evaluate(`document.querySelector('[data-map-row] button').click()`)
  await waitFor(() => evaluate<boolean>(`!!document.querySelector('#canvas .react-flow')`), Boolean)
  await waitFor(savedDocument, (record) => !graphActive(record))
  await openGraph()
  await waitFor(graphBounds, matches(zoomed))
  assert.equal(await zoomLevel(), manualZoom)
  const afterViewing = await waitFor(savedDocument, graphActive)
  const graphKey = viewportKey('knowledge-graph', null)
  assert.equal(afterViewing.workspace.viewports[graphKey], undefined)
  await write('document', {
    ...afterViewing,
    workspace: {
      ...afterViewing.workspace,
      viewports: {
        ...afterViewing.workspace.viewports,
        [graphKey]: { x: -10000, y: -10000, zoom: 4 },
      },
    },
  })
  await reload(canvas)
  await waitFor(graphBounds, matches(fitted))
  assert.equal(await zoomLevel(), fittedZoom)

  const canvasWidth = () => evaluate<number>(`document.querySelector('${canvas}').width`)
  const originalWidth = await canvasWidth()
  const [width, height] = window.getContentSize()
  window.setContentSize(width + 200, height)
  const wider = await waitFor(canvasWidth, (value) => value > originalWidth)
  const expectedCenter = (fitted[0] + fitted[2] + wider - originalWidth) / 2
  const wideBounds = await waitFor(
    graphBounds,
    (box) => box !== null && Math.abs((box[0] + box[2]) / 2 - expectedCenter) < 12,
  )
  assert.ok(wideBounds)
  await evaluate(`document.querySelector('button[aria-label="Rest, 3 concepts"]').click()`)
  await waitFor(() => graphBounds(true), Boolean)
  await evaluate(`document.querySelector('${canvas}').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'f', bubbles: true })
  )`)
  await waitFor(
    () => graphBounds(true),
    (box) => box !== null && Math.abs((box[0] + box[2]) / 2 - wider / 2) < 12,
  )
  await evaluate(
    `document.querySelector('section[aria-labelledby="graph-filter-heading"] button').click()`,
  )
  await evaluate(`document.querySelector('#canvas button[aria-label="Fit view"]').click()`)
  await waitFor(graphBounds, matches(wideBounds))
}

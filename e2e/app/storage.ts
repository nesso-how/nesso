import assert from 'node:assert/strict'
import { once } from 'node:events'
import { ipcMain } from 'electron'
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
      () =>
        evaluate<boolean>(
          `!!document.querySelector(${JSON.stringify(selector)}) && !document.querySelector('.splash')`,
        ),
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
            workspace: Pick<WorkspaceState, 'maps'>
            view: Pick<WorkspaceState, 'activeMapId' | 'viewports'>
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
      activeViewId: document.view.activeMapId,
      viewports: document.view.viewports,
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
        view: object
      },
    (value) => value.version === 12,
  )
  assert.deepEqual(upgraded.graph, document.graph)
  assert.deepEqual(upgraded.workspace, document.workspace)
  assert.deepEqual({ ...upgraded.view, viewports: document.view.viewports }, document.view)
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

  const debuggerSession = window.webContents.debugger
  const emulateMotion = (value: 'reduce' | 'no-preference') =>
    debuggerSession.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value }],
    })
  debuggerSession.attach()
  await emulateMotion('reduce')
  const canvas = '#canvas [role="application"][aria-label="Graph"] canvas'
  const openGraph = () => evaluate(`document.querySelector('button[aria-label^="Graph "]').click()`)
  const openMap = () => evaluate(`document.querySelector('[data-map-row] button').click()`)
  const toggleExplorer = `document.querySelector('.side-panel[data-side="left"] > button').click()`
  const wheel = (selector: string, deltaY: number) => `(() => {
      const target = document.querySelector(${JSON.stringify(selector)});
      const { left, top, width, height } = target.getBoundingClientRect();
      target.dispatchEvent(new WheelEvent('wheel', {
        deltaY: ${deltaY}, clientX: left + width / 2, clientY: top + height / 2, bubbles: true, cancelable: true
      }));
    })()`
  const zoomLevel = () =>
    evaluate<number>(
      `parseInt(document.querySelector('#canvas [aria-label="Zoom level"]')?.textContent, 10)`,
    )
  const graphBounds = (mode: 'canvas' | 'client' | 'outlines' = 'canvas') =>
    evaluate<[number, number, number, number] | null>(`(async () => {
      await document.fonts.ready;
      const canvas = document.querySelector('${canvas}');
      if (!canvas?.width || !canvas.height) return null;
      const { width, height } = canvas;
      const { data } = canvas.getContext('2d').getImageData(0,0,width,height);
      let left = width, top = height, right = 0, bottom = 0;
      for (let index = 0; index < data.length; index += 4) {
        if (Math.abs(data[index] - data[0]) < 32) continue;
        if (${mode === 'outlines'}) {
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
      if (left >= right) return null;
      const offset = ${mode === 'client'} ? canvas.getBoundingClientRect().left * devicePixelRatio : 0;
      return [left + offset,top,right + offset,bottom];
    })()`)
  const near = (a: number, b: number) => Math.abs(a - b) <= 3
  const matches = (expected: readonly number[]) => (actual: readonly number[] | null) =>
    actual !== null && actual.every((value, index) => near(value, expected[index]))
  const savedDocument = async () => (await read('document')) as typeof document
  const graphActive = ({ view }: typeof document) => view.activeMapId === null
  const canvasWidth = () => evaluate<number>(`document.querySelector('${canvas}').width`)
  await openGraph()
  const fitted = await waitFor(graphBounds, Boolean)
  assert.ok(fitted)
  const fittedZoom = await waitFor(zoomLevel, Number.isFinite)
  await waitFor(savedDocument, graphActive)
  await evaluate(wheel(canvas, -150))
  const manualZoom = await waitFor(zoomLevel, (value) => value > fittedZoom)
  const clientGraphBounds = () => graphBounds('client')
  const manualGraph = await clientGraphBounds()
  assert.ok(manualGraph)
  assert.ok(manualGraph[2] - manualGraph[0] > fitted[2] - fitted[0] + 20)
  const originalWidth = await canvasWidth()
  await evaluate(toggleExplorer)
  await waitFor(canvasWidth, (value) => value > originalWidth)
  await waitFor(clientGraphBounds, matches(manualGraph))
  await evaluate(toggleExplorer)
  await waitFor(canvasWidth, (value) => value === originalWidth)
  const [width, height] = window.getContentSize()
  window.setContentSize(width + 200, height)
  const shift = ((await waitFor(canvasWidth, (value) => value > originalWidth)) - originalWidth) / 2
  await waitFor(
    clientGraphBounds,
    matches(manualGraph.map((value, index) => value + (index % 2 ? 0 : shift))),
  )
  window.setContentSize(width, height)
  await waitFor(clientGraphBounds, matches(manualGraph))
  await openMap()
  await waitFor(() => evaluate<boolean>(`!!document.querySelector('#canvas .react-flow')`), Boolean)
  await waitFor(savedDocument, (record) => !graphActive(record))
  await openGraph()
  await waitFor(clientGraphBounds, matches(manualGraph))
  assert.equal(await zoomLevel(), manualZoom)
  const afterViewing = await waitFor(savedDocument, graphActive)
  const graphKey = viewportKey('knowledge-graph', null)
  assert.equal(afterViewing.view.viewports[graphKey], undefined)
  await write('document', {
    ...afterViewing,
    view: {
      ...afterViewing.view,
      viewports: {
        ...afterViewing.view.viewports,
        [graphKey]: { x: -10000, y: -10000, zoom: 4 },
      },
    },
  })
  await reload(canvas)
  await waitFor(graphBounds, matches(fitted))
  assert.equal(await zoomLevel(), fittedZoom)

  window.setContentSize(width + 200, height)
  const wider = await waitFor(canvasWidth, (value) => value > originalWidth)
  const expectedCenter = (fitted[0] + fitted[2] + wider - originalWidth) / 2
  const widerFit = await waitFor(
    graphBounds,
    (box) => box !== null && Math.abs((box[0] + box[2]) / 2 - expectedCenter) < 12,
  )
  assert.ok(widerFit)
  await evaluate(`document.querySelector('button[aria-label="Rest, 3 concepts"]').click()`)
  const graphOutlines = () => graphBounds('outlines')
  await waitFor(graphOutlines, Boolean)
  await evaluate(`document.querySelector('${canvas}').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'f', bubbles: true })
  )`)
  const outlinesCentered = (canvasWidth: number) => (box: readonly number[] | null) =>
    box !== null && Math.abs((box[0] + box[2]) / 2 - canvasWidth / 2) < 12
  await waitFor(graphOutlines, outlinesCentered(wider))
  window.setContentSize(width, height)
  await waitFor(graphOutlines, outlinesCentered(originalWidth))
  await evaluate(
    `document.querySelector('section[aria-labelledby="graph-filter-heading"] button').click()`,
  )
  await evaluate(
    `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
  )
  assert.ok(!matches(fitted)(await graphBounds()), 'A filter change alone must not refit')
  window.setContentSize(width + 200, height)
  await waitFor(graphBounds, matches(widerFit))
  window.setContentSize(width, height)
  await waitFor(graphBounds, matches(fitted))

  await openMap()
  type MapViewport = {
    left: number
    top: number
    width: number
    centered: boolean
    x: number
    y: number
    zoom: number
  }
  const mapViewportScript = `(() => {
      const flow = document.querySelector('#canvas .react-flow');
      const viewport = flow?.querySelector('.react-flow__viewport');
      const nodes = [...(flow?.querySelectorAll('.react-flow__node') ?? [])];
      if (!viewport || !nodes.length) return null;
      const { left, width, top } = flow.getBoundingClientRect();
      const bounds = nodes.map(node => node.getBoundingClientRect());
      const center = (Math.min(...bounds.map(box => box.left)) + Math.max(...bounds.map(box => box.right))) / 2;
      const { e, f, a: zoom } = new DOMMatrix(getComputedStyle(viewport).transform);
      return { left, top, width, centered: Math.abs(center - left - width / 2) <= 3, x: left + e, y: top + f, zoom };
  })()`
  const mapViewport = () => evaluate<MapViewport | null>(mapViewportScript)
  await waitFor(mapViewport, Boolean)
  await evaluate(`document.querySelector('#canvas button[aria-label="Fit view"]').click()`)
  const overview = await waitFor(mapViewport, (view) => !!view?.centered)
  assert.ok(overview)
  window.setContentSize(width + 200, height)
  const widerMap = await waitFor(
    mapViewport,
    (view) => !!view?.centered && view.width > overview.width,
  )
  assert.ok(widerMap)
  await emulateMotion('no-preference')
  const manual = await evaluate<MapViewport>(`new Promise(resolve => {
    const flow = document.querySelector('#canvas .react-flow');
    const left = flow.getBoundingClientRect().left;
    const observer = new ResizeObserver(() => {
      if (flow.getBoundingClientRect().left === left) return;
      observer.disconnect();
      ${wheel('#canvas .react-flow__pane', -120)};
      resolve(${mapViewportScript});
    });
    observer.observe(flow);
    ${toggleExplorer};
  })`)
  assert.ok(manual.left > 0 && manual.zoom > widerMap.zoom)
  const stable = (view: MapViewport | null) =>
    !!view && near(view.x, manual.x) && near(view.y, manual.y) && view.zoom === manual.zoom
  await waitFor(mapViewport, (view) => view?.left === 0 && stable(view))
  const savedViewport = ({ view }: typeof document) => {
    const value = view.viewports[viewportKey('concept-map', view.activeMapId)]
    return (
      !!value &&
      near(value.x, manual.x) &&
      near(value.y, manual.y - manual.top) &&
      Math.abs(value.zoom - manual.zoom) < 0.001
    )
  }
  if (saved) {
    const closed = once(ipcMain, 'storage:closed')
    window.webContents.send('storage:prepare')
    const [event, success] = await closed
    assert.equal(event.sender, window.webContents)
    assert.equal(success, true)
    assert.ok(savedViewport(await savedDocument()), 'Close must save the pending map viewport')
  } else {
    await waitFor(savedDocument, savedViewport)
  }
  await reload()
  await waitFor(mapViewport, stable)
  window.setContentSize(width, height)
  await waitFor(
    mapViewport,
    (view) =>
      !!view && near(view.x, manual.x - 100) && near(view.y, manual.y) && view.zoom === manual.zoom,
  )

  await emulateMotion('reduce')
  await evaluate(`document.querySelector('#canvas button[aria-label="Fit view"]').click()`)
  const fittedMap = await waitFor(mapViewport, (view) => !!view?.centered)
  assert.ok(fittedMap)
  const { x, y, edge } = await evaluate<{ x: number; y: number; edge: number }>(`(() => {
    const node = document.querySelector('.react-flow__node[aria-label="Coffee"]').getBoundingClientRect();
    const flow = document.querySelector('#canvas .react-flow').getBoundingClientRect();
    return { x: Math.round(node.left + node.width / 2), y: Math.round(node.top + node.height / 2), edge: Math.floor(flow.right - 5) };
  })()`)
  const pointer = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', x: number) =>
    debuggerSession.sendCommand('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
    })
  await pointer('mousePressed', x)
  await pointer('mouseMoved', x + 20)
  await pointer('mouseMoved', edge)
  await waitFor(mapViewport, (view) => !!view && view.x < fittedMap.x - 5)
  await pointer('mouseReleased', edge)
  await evaluate(`new Promise(resolve => requestAnimationFrame(resolve))`)
  const afterDrag = await mapViewport()
  assert.ok(afterDrag)
  await evaluate(toggleExplorer)
  await waitFor(
    mapViewport,
    (view) => !!view && view.left > 0 && near(view.x, afterDrag.x) && view.zoom === afterDrag.zoom,
  )
}

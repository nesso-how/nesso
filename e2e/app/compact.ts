import assert from 'node:assert/strict'
import { createSeedDocument } from '../../src/data/seed.ts'
import {
  connectFixtureStorage,
  listPlugins,
  panelFrame,
  waitFor,
  type CheckContext,
} from '../helpers.ts'

export async function verifyCompact({ window, url, name }: CheckContext) {
  if (name === 'desktop') {
    connectFixtureStorage()
    listPlugins()
  }
  const evaluate = <T>(script: string) => window.webContents.executeJavaScript(script) as Promise<T>
  const ready = (script: string) => waitFor(() => evaluate<boolean>(script), Boolean)
  const click = (selector: string) =>
    evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const visibleAboveSheet = (concepts: readonly string[] = []) =>
    ready(`(()=>{
      const sheet=document.querySelector('.nesso-sheet')?.getBoundingClientRect();
      const canvas=document.querySelector('#canvas .react-flow').getBoundingClientRect();
      const nodes=[
        document.querySelector('#canvas .react-flow__node.selected'),
        ...${JSON.stringify(concepts)}.map(id=>document.querySelector('[data-id="urn:nesso:example:'+id+'"]')),
      ];
      return !!sheet && nodes.every(element=>{
        const node=element?.getBoundingClientRect();
        return !!node && node.width>0 && node.left>=canvas.left && node.right<=canvas.right &&
          node.top>=canvas.top && node.bottom<sheet.top;
      });
    })()`)

  const send = (method: string, params?: object, sessionId?: string) =>
    window.webContents.debugger.sendCommand(method, params, sessionId)
  const resize = async (width: number, height: number) => {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    })
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  }

  window.setContentSize(390, 844)
  await window.loadURL(url)
  await ready(`!!document.querySelector('.intro-explorer')`)
  window.webContents.debugger.attach('1.3')
  await resize(390, 844)
  await ready(`!!document.querySelector('.compact-intro-footer button')`)
  await ready(`!document.querySelector('.splash')`)
  assert.equal(
    await evaluate(`!!document.querySelector('.compact-intro-desktop')`),
    name === 'static-web',
  )
  await click('.compact-intro-footer button')
  const openFromExplore = async (title: string) => {
    await ready(`!!document.querySelector('.explore')`)
    await evaluate(
      `[...document.querySelectorAll('.explore button')].find(button=>button.textContent.startsWith(${JSON.stringify(title)})||button.ariaLabel===${JSON.stringify(title)}).click()`,
    )
    await ready(
      `document.querySelector('.compact-map-bar h1')?.textContent===${JSON.stringify(title)}`,
    )
  }
  await openFromExplore('Energy')
  await click('.compact-map-bar button')
  await openFromExplore('Graph')
  await click('.compact-map-bar button')
  await ready(`document.querySelector('.explore-card')?.textContent.startsWith('Energy')`)
  const initialScheme = await evaluate<string>(`document.documentElement.style.colorScheme`)
  for (const scheme of initialScheme === 'dark' ? ['light', 'dark'] : ['dark', 'light']) {
    await click('.explore header button')
    await ready(`document.documentElement.style.colorScheme===${JSON.stringify(scheme)}`)
  }
  assert.equal(
    await evaluate(
      `[...document.querySelectorAll('.explore button')].some(button=>button.textContent==='Share Nesso')`,
    ),
    name === 'static-web',
  )
  await openFromExplore('Coffee')
  await ready(`(()=>{
    const canvas=document.querySelector('#canvas .react-flow')?.getBoundingClientRect();
    const nodes=[...document.querySelectorAll('#canvas .react-flow__node')].map(node=>node.getBoundingClientRect());
    return !!canvas && nodes.length>0 && nodes.every(node=>node.width>0 && node.left>=canvas.left && node.right<=canvas.right && node.top>=canvas.top && node.bottom<=canvas.bottom);
  })()`)
  assert.equal(await evaluate(`!!document.querySelector('.nesso-sheet')`), false)
  const coffeeNotes = createSeedDocument('en').workspace.maps.find(
    ({ id }) => id === 'coffee',
  )!.notes
  const openMapDetails = async () => {
    await click('.compact-map-bar button[aria-haspopup="menu"]')
    await ready(`!!document.querySelector('[role="menuitem"]')`)
    await evaluate(
      `[...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent==='Details').click()`,
    )
    const notes = `document.querySelector('.nesso-sheet [role="textbox"][aria-label="Notes"]')`
    await ready(
      `${notes}?.textContent === ${JSON.stringify(coffeeNotes)} && ${notes}.ariaReadOnly === 'true' && !${notes}.isContentEditable`,
    )
  }
  await openMapDetails()
  await click('.compact-map-bar button')
  await openFromExplore('Coffee')
  assert.equal(await evaluate(`!!document.querySelector('.nesso-sheet')`), false)
  await openMapDetails()
  await click('#canvas .react-flow__pane')
  await ready(`!document.querySelector('.nesso-sheet')`)
  await click('[data-id="urn:nesso:example:coffee"]')
  await visibleAboveSheet(['energy', 'sleep'])
  const activeChip = `document.querySelector('.concept-map-chip[aria-current="page"]')`
  await ready(`${activeChip}?.textContent === 'Coffee, Active map'`)
  await openMapDetails()
  await click('[data-id="urn:nesso:example:coffee"]')
  await visibleAboveSheet(['energy', 'sleep'])
  await evaluate(
    `document.querySelector('.react-flow__edge-interaction').dispatchEvent(new MouseEvent('click',{bubbles:true}))`,
  )
  assert.equal(await evaluate(`!!document.querySelector('.react-flow__edge.selected')`), false)
  assert.equal(await evaluate(`!!document.querySelector('.nesso-sheet')`), true)
  await click('.nesso-sheet li button')
  await ready(`document.querySelector('.nesso-sheet-title')?.textContent==='Energy'`)
  await visibleAboveSheet()
  await evaluate(
    `[...document.querySelectorAll('button.concept-map-chip')].find(button=>button.textContent==='Energy').click()`,
  )
  await ready(`document.querySelector('.compact-map-bar h1')?.textContent==='Energy'`)
  await ready(`${activeChip}?.textContent === 'Energy, Active map'`)
  await visibleAboveSheet()

  await resize(1280, 900)
  await ready(`!document.querySelector('.compact-map-bar')`)
  await click('[data-id="urn:nesso:example:coffee"]')
  await resize(568, 320)
  await ready(
    `!!document.querySelector('.compact-map-bar') && !document.querySelector('.nesso-sheet')`,
  )
  assert.equal(await evaluate(`!!document.querySelector('.react-flow__node.selected')`), false)

  const openReview = async () => {
    await click('.compact-map-bar button[aria-haspopup="menu"]')
    await ready(`!!document.querySelector('[role="menuitem"]')`)
    await evaluate(
      `[...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent.startsWith('Review')).click()`,
    )
    await ready(
      `document.querySelector('[data-plugin-panel]')?.getAttribute('aria-busy')==='false'`,
    )
    const frame = await panelFrame(window, `!!document.querySelector('.review-start button')`)
    await frame.executeJavaScript(`document.querySelector('.review-start button').click()`)
    return frame
  }
  let frame = await openReview()
  const reviewReady = (script: string) => waitFor(() => frame.executeJavaScript(script), Boolean)
  await reviewReady(`!!document.querySelector('.review-reveal button')`)
  await resize(1000, 900)
  await ready(`!document.querySelector('.compact-panel-bar')`)
  await reviewReady(
    `innerWidth<768 && getComputedStyle(document.querySelector('.review-reveal kbd')).display!=='none'`,
  )
  assert.equal(
    await frame.executeJavaScript(
      `getComputedStyle(document.documentElement).getPropertyValue('--nesso-reading-font-size').trim()`,
    ),
    '14px',
  )
  await resize(568, 320)
  await ready(
    `!document.querySelector('.compact-map-bar') && document.querySelector('.compact-panel-bar h1')?.textContent==='Review'`,
  )
  await click('.compact-panel-bar button')
  await ready(`!document.querySelector('[data-plugin-panel]')`)
  await waitFor(
    () => frame.executeJavaScript(`document.getElementById('root').textContent===''`),
    Boolean,
  )
  const retained = frame
  frame = await openReview()
  assert.equal(frame, retained)
  const { targetInfos } = await send('Target.getTargets')
  const panel = targetInfos.find((target: { type: string }) => target.type === 'iframe')
  if (panel) {
    const { sessionId } = await send('Target.attachToTarget', {
      targetId: panel.targetId,
      flatten: true,
    })
    await send(
      'Emulation.setTouchEmulationEnabled',
      { enabled: true, maxTouchPoints: 5 },
      sessionId,
    )
  }
  await reviewReady(
    `matchMedia('(pointer: coarse)').matches && getComputedStyle(document.querySelector('.review-reveal kbd')).display==='none'`,
  )
  await frame.executeJavaScript(`document.querySelector('.review-reveal button').click()`)
  await reviewReady(`!!document.querySelector('.review-reference')`)
  assert.equal(
    await frame.executeJavaScript(`(()=>{
      document.querySelector('.review-reference').textContent='Long reference '.repeat(1000);
      const study=document.querySelector('.review-study');
      study.scrollTop=study.scrollHeight;
      return study.scrollTop>0;
    })()`),
    true,
  )
  await frame.executeJavaScript(
    `document.querySelector('.review-ratings button:last-child').click()`,
  )
  await reviewReady(`!document.querySelector('.review-reference')`)
  assert.equal(
    await frame.executeJavaScript(`document.querySelector('.review-study').scrollTop`),
    0,
  )
}

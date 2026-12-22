import assert from 'node:assert/strict'
import { Menu } from 'electron'
import { createTrustedRequest } from '../../electron/ipc.ts'
import { connectMenu } from '../../electron/shell/menu.ts'
import { defaultRelationId } from '../../plugins/base-vocab/src/index.ts'
import { listPlugins, openFixtureWorkspace, waitFor, type CheckContext } from '../helpers.ts'

export async function verifyCreation(context: CheckContext) {
  if (context.name === 'desktop') connectMenu(createTrustedRequest(context.url), false)
  listPlugins()
  context.window.setContentSize(1280, 900)
  const { evaluate } = await openFixtureWorkspace(context, false)
  const ready = (script: string) => waitFor(() => evaluate<boolean>(script), Boolean)
  const click = (selector: string) =>
    evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const key = (keyCode: string, modifiers: ('meta' | 'control' | 'shift')[] = []) => {
    context.window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    context.window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }
  const nodes = () =>
    evaluate<string[]>(
      `[...document.querySelectorAll('#canvas .react-flow__node[data-id]')].map(node=>node.dataset.id).sort()`,
    )
  const label = '[aria-label="Edit concept label"]'
  const sleep = 'urn:nesso:example:sleep'
  const coffee = '#canvas [data-id="urn:nesso:example:coffee"]'
  const create = async () => {
    await click(coffee)
    await click('#canvas [aria-label="Add concept"]')
    await ready(`document.activeElement?.matches('${label}')`)
  }
  await evaluate(
    `[...document.querySelectorAll('button')].find(button=>button.textContent.trim().startsWith('Energy')).click()`,
  )
  await ready(
    `document.querySelectorAll('#canvas .react-flow__node[data-id]').length===3 &&
     document.querySelector('#canvas .react-flow__viewport').style.transform !== 'translate(0px, 0px) scale(1)'`,
  )
  const baseline = await nodes()
  const pane = '#canvas .react-flow__pane'
  const cut = `document.querySelector('#canvas [aria-label="Cut"]')`
  const selectAll = `[...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent.trim()==='Select all')`
  await click(pane)
  await ready(`${cut}?.disabled === true`)
  await evaluate(
    `document.querySelector('${pane}').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:400,clientY:300}))`,
  )
  await ready(`!!(${selectAll})`)
  await evaluate(`(${selectAll}).click()`)
  await ready(
    `document.querySelectorAll('#canvas .react-flow__node.selected').length===${baseline.length} &&
     !!document.querySelector('#canvas .react-flow__edge.selected') && ${cut}?.disabled === false`,
  )
  await ready(`!(${selectAll})`)
  key('Escape')
  await ready(`${cut}?.disabled === true`)

  for (const mouse of [false, true]) {
    await create()
    const provisional = await evaluate<string>(
      `document.querySelector('${label}').closest('.react-flow__node').style.transform`,
    )
    await context.window.webContents.insertText('sle')
    await ready(`document.querySelector('[role="option"]')?.textContent==='Sleep'`)
    if (mouse) {
      const point = await evaluate<{ x: number; y: number }>(
        `(()=>{const box=document.querySelector('[role="option"]').getBoundingClientRect();return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)}})()`,
      )
      context.window.webContents.sendInputEvent({
        type: 'mouseDown',
        ...point,
        button: 'left',
        clickCount: 1,
      })
      context.window.webContents.sendInputEvent({
        type: 'mouseUp',
        ...point,
        button: 'left',
        clickCount: 1,
      })
    } else {
      key('Down')
      key('Enter')
    }
    await ready(
      `!!document.querySelector('#canvas [data-id="${sleep}"].selected')&&!document.querySelector('${label}')`,
    )
    assert.equal(
      await evaluate(`document.querySelector('#canvas [data-id="${sleep}"]').style.transform`),
      provisional,
    )
    assert.deepEqual(await nodes(), [...baseline, sleep].sort())
    await click('#canvas [aria-label="Undo"]')
    await ready(`!document.querySelector('#canvas [data-id="${sleep}"]')`)
    assert.deepEqual(await nodes(), baseline)
    if (!mouse) {
      await click('#canvas [aria-label="Redo"]')
      await ready(`!!document.querySelector('#canvas [data-id="${sleep}"]')`)
      await click('#canvas [aria-label="Undo"]')
      await ready(`!document.querySelector('#canvas [data-id="${sleep}"]')`)
    }
  }

  await click(coffee)
  const drop = await evaluate<{ start: { x: number; y: number }; end: { x: number; y: number } }>(
    `(()=>{
      const handle=document.querySelector('${coffee} [data-handleid="create"]').getBoundingClientRect();
      const pane=document.querySelector('#canvas .react-flow__pane').getBoundingClientRect();
      return {start:{x:Math.round(handle.x+handle.width/2),y:Math.round(handle.y+handle.height/2)},end:{x:Math.round(pane.right-140),y:Math.round(pane.bottom-150)}};
    })()`,
  )
  context.window.webContents.sendInputEvent({
    type: 'mouseDown',
    ...drop.start,
    button: 'left',
    clickCount: 1,
  })
  context.window.webContents.sendInputEvent({ type: 'mouseMove', ...drop.end, button: 'left' })
  await ready(`!!document.querySelector('#canvas .react-flow__connection')`)
  context.window.webContents.sendInputEvent({
    type: 'mouseUp',
    ...drop.end,
    button: 'left',
    clickCount: 1,
  })
  await ready(`document.activeElement?.matches('${label}')`)
  const dropped = await evaluate<string>(
    `document.querySelector('${label}').closest('.react-flow__node').dataset.id`,
  )
  assert.deepEqual(await nodes(), [...baseline, dropped].sort())
  const relation = JSON.stringify(['urn:nesso:example:coffee', defaultRelationId, dropped])
  assert.equal(
    await evaluate(
      `[...document.querySelectorAll('#canvas .react-flow__edge')].some(edge=>edge.dataset.id===${JSON.stringify(relation)})`,
    ),
    true,
  )
  await context.window.webContents.insertText('Dropped concept')
  key('Enter')
  await ready(`!document.querySelector('${label}')`)
  await click('#canvas [aria-label="Undo"]')
  await ready(`!document.querySelector('#canvas [data-id="${dropped}"]')`)
  assert.deepEqual(await nodes(), baseline)

  const doubleClick = (at: { x: number; y: number }, modifiers: 'shift'[] = []) => {
    if (modifiers.length)
      context.window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Shift', modifiers })
    for (const clickCount of [1, 2])
      for (const type of ['mouseDown', 'mouseUp'] as const)
        context.window.webContents.sendInputEvent({
          type,
          ...at,
          button: 'left',
          clickCount,
          modifiers,
        })
    if (modifiers.length)
      context.window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Shift' })
  }
  const settle = () =>
    evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
  const empty = { x: drop.end.x - 160, y: drop.end.y }
  for (const at of [drop.end, empty])
    assert.equal(
      await evaluate(`document.elementFromPoint(${at.x},${at.y})?.matches('${pane}')`),
      true,
    )
  for (const modifiers of [[], ['shift']] as const) {
    await click(coffee)
    await ready(`!!document.querySelector('${coffee}.selected')`)
    doubleClick(drop.end, [...modifiers])
    await ready(`!document.querySelector('#canvas .react-flow__node.selected')`)
    await settle()
    assert.deepEqual(await nodes(), baseline)
  }
  doubleClick(drop.end)
  await ready(`document.activeElement?.matches('${label}')`)
  const added = await evaluate<string>(
    `document.querySelector('${label}').closest('.react-flow__node').dataset.id`,
  )
  doubleClick(empty)
  await ready(`!document.activeElement?.matches('${label}')`)
  await settle()
  assert.deepEqual(await nodes(), [...baseline, added].sort())
  await click('#canvas [aria-label="Undo"]')
  await ready(`!document.querySelector('#canvas [data-id="${added}"]')`)
  assert.deepEqual(await nodes(), baseline)
  doubleClick(drop.end, ['shift'])
  await ready(`document.activeElement?.matches('${label}')`)
  key('Escape')
  await ready(`!document.querySelector('${label}')`)
  await click('#canvas [aria-label="Undo"]')
  await ready(
    `document.querySelectorAll('#canvas .react-flow__node[data-id]').length===${baseline.length}`,
  )
  assert.deepEqual(await nodes(), baseline)

  const point = (selector: string, x = 0.5, y = 0.5) =>
    evaluate<{ x: number; y: number }>(
      `(()=>{const box=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(box.x+box.width*${x}),y:Math.round(box.y+box.height*${y})}})()`,
    )
  const mouse = (type: 'mouseDown' | 'mouseMove' | 'mouseUp', at: { x: number; y: number }) =>
    context.window.webContents.sendInputEvent({ type, ...at, button: 'left', clickCount: 1 })
  const connection = '#canvas .react-flow__connection'
  const drag = async (from: string, to: { x: number; y: number }) => {
    mouse('mouseDown', await point(from))
    mouse('mouseMove', to)
    await ready(`!!document.querySelector('${connection}')`)
    mouse('mouseMove', to)
    mouse('mouseUp', to)
    await ready(`!document.querySelector('${connection}')`)
  }
  const relations = () =>
    evaluate<string[]>(
      `[...document.querySelectorAll('#canvas .react-flow__edge[aria-label]')].flatMap(edge=>edge.getAttribute('aria-label').split('; ')).sort()`,
    )
  const undo = async (expected: string[]) => {
    await click('#canvas [aria-label="Undo"]')
    await ready(`!document.querySelector('${label}')`)
    await waitFor(relations, (value) => value.join('\n') === expected.join('\n'))
  }
  const members = ['Pending', 'Ready', 'Waiting']
  for (const name of members) {
    await create()
    await context.window.webContents.insertText(name)
    key('Enter')
    await ready(`!document.querySelector('${label}')`)
  }
  const outline = '#canvas .graph-relation-group'
  const groupHandle = `${outline} [data-handleid="create"]`
  const selectGroup = async () => {
    const at = await point(outline, 0.2, 0.03)
    mouse('mouseDown', at)
    mouse('mouseUp', at)
    await ready(`document.querySelector('${groupHandle}')?.getAttribute('aria-hidden')==='false'`)
  }
  await ready(`!!document.querySelector('${outline}')`)
  const grouped = await relations()
  const energy = '#canvas [data-id="urn:nesso:example:energy"] .concept-node'
  await click('#canvas .react-flow__pane')
  key('G')
  await ready(`!document.querySelector('${outline}')`)
  const pending = '#canvas .react-flow__edge[aria-label="Relation from Coffee to Pending"]'
  await evaluate(
    `document.querySelector('${pending} .react-flow__edge-interaction').dispatchEvent(new MouseEvent('click',{bubbles:true}))`,
  )
  await ready(`!!document.querySelector('${pending}.selected')`)
  key('G')
  await ready(`!!document.querySelector('${outline}')`)
  const edges = (count: number) =>
    ready(`document.querySelectorAll('#canvas .react-flow__edge[aria-label]').length===${count}`)
  const groupedEdges = grouped.length - members.length + 1
  const deleteEnergy = async () => {
    await click(energy)
    key('Backspace')
    await ready(`!document.querySelector('${energy}')`)
    assert.deepEqual(
      await relations(),
      grouped.filter((text) => !/^Relation from Energy | to Energy$/.test(text)),
    )
    await click('#canvas [aria-label="Undo"]')
    await edges(groupedEdges)
    assert.deepEqual(await relations(), grouped)
  }
  await deleteEnergy()
  await click('#canvas .react-flow__pane')
  key('G')
  await ready(`!document.querySelector('${outline}')`)
  const waiting = '#canvas .react-flow__edge[aria-label="Relation from Coffee to Waiting"]'
  await evaluate(
    `document.querySelector('${waiting} .react-flow__edge-interaction').dispatchEvent(new MouseEvent('click',{bubbles:true}))`,
  )
  await ready(`!!document.querySelector('${waiting}.selected')`)
  key('Backspace')
  await ready(`!document.querySelector('${waiting}')`)
  await click('#canvas [aria-label="Group relations"]')
  await ready(`!!document.querySelector('#canvas [aria-label="Ungroup relations"]')`)
  assert.equal(await evaluate(`!!document.querySelector('${outline}')`), false)
  const waitingNode = `#canvas [data-id="${await evaluate<string>(
    `[...document.querySelectorAll('#canvas .react-flow__node[data-id]')].find(node=>node.textContent.trim()==='Waiting').dataset.id`,
  )}"]`
  await click(coffee)
  await drag(`${coffee} [data-handleid="create"]`, await point(waitingNode))
  await edges(groupedEdges)
  await deleteEnergy()
  await click('#canvas [aria-label="Undo"]')
  await waitFor(relations, (labels) => labels.length === grouped.length - 1)
  await click('#canvas [aria-label="Undo"]')
  await edges(groupedEdges)
  assert.deepEqual(await relations(), grouped)
  await selectGroup()
  await drag(groupHandle, await point(energy))
  assert.deepEqual(
    (await relations()).filter((text) => !grouped.includes(text)),
    members.map((name) => `Relation from ${name} to Energy`),
  )
  await undo(grouped)
  await selectGroup()
  await drag(groupHandle, drop.end)
  await ready(`document.activeElement?.matches('${label}')`)
  await context.window.webContents.insertText('Joined')
  key('Enter')
  await ready(`!document.querySelector('${label}')`)
  assert.deepEqual(
    (await relations()).filter((text) => !grouped.includes(text)),
    members.map((name) => `Relation from ${name} to Joined`),
  )
  await undo(grouped)
  const energyHandle = `${energy.replace(' .concept-node', '')} [data-handleid="create"]`
  const groupTarget = `${outline} [data-handleid="target"]`
  const linked = members.map((name) => `Relation from Energy to ${name}`)
  await click(energy)
  await drag(energyHandle, await point(outline, 0.97, 0.5))
  assert.deepEqual(
    (await relations()).filter((text) => !grouped.includes(text)),
    linked,
  )
  await undo(grouped)
  const connectGroup = async (focused: string) => {
    await click(energy)
    for (const handle of [energyHandle, groupTarget]) {
      await ready(
        `(element => element.getAttribute('aria-hidden')==='false' && (element.focus(), document.activeElement === element))(document.querySelector('${handle}'))`,
      )
      key('Enter')
    }
    await ready(
      `(labels => ${JSON.stringify(linked)}.every(text => labels.includes(text)))([...document.querySelectorAll('#canvas .react-flow__edge[aria-label]')].flatMap(edge=>edge.getAttribute('aria-label').split('; ')))`,
    )
    await ready(`document.activeElement?.matches('${focused}')`)
  }
  await connectGroup(`${outline} .relation-group`)
  assert.deepEqual(
    (await relations()).filter((text) => !grouped.includes(text)),
    linked,
  )
  await undo(grouped)
  const box = await evaluate<{ x: number; y: number }>(
    `(({x,bottom,width})=>({x:Math.round(x+width/2),y:Math.round(bottom+30)}))(document.querySelector('${outline}').getBoundingClientRect())`,
  )
  await click(energy)
  await drag(energyHandle, box)
  await ready(`document.activeElement?.matches('${label}')`)
  await context.window.webContents.insertText('Neighbor')
  key('Enter')
  await ready(`!document.querySelector('${label}')`)
  const neighbor = [...grouped, 'Relation from Energy to Neighbor'].sort()
  assert.deepEqual(await relations(), neighbor)
  await connectGroup(
    `.react-flow__node:is(${members.map((name) => `[aria-label="${name}"]`).join(',')})`,
  )
  await undo(neighbor)
  await click('#canvas [aria-label="Undo"]')
  for (let count = members.length; count > 0; count--) await click('#canvas [aria-label="Undo"]')
  await ready(
    `document.querySelectorAll('#canvas .react-flow__node[data-id]').length===${baseline.length}`,
  )
  assert.deepEqual(await nodes(), baseline)

  await click(coffee)
  await evaluate(`document.querySelector('${coffee} .concept-node').focus()`)
  key('Enter')
  await ready(`document.activeElement?.matches('${label}')`)
  await context.window.webContents.insertText('sle')
  assert.equal(
    await evaluate(`document.querySelector('${label}').getAttribute('aria-expanded')`),
    'false',
  )
  key('Escape')
  await ready(`!document.querySelector('${label}')`)
  assert.equal(
    await evaluate(`document.querySelector('${coffee} .concept-node span').textContent`),
    'Coffee',
  )

  for (const cancel of [false, true]) {
    await create()
    const original = await evaluate(`document.querySelector('${label}').value`)
    await context.window.webContents.insertText('Sleep')
    await ready(`!!document.querySelector('[role="option"]')`)
    key(cancel ? 'Escape' : 'Enter')
    await ready(`!document.querySelector('${label}')`)
    assert.equal(
      await evaluate(
        `document.querySelector('#canvas .react-flow__node.selected .concept-node span').textContent`,
      ),
      cancel ? original : 'Sleep',
    )
    assert.equal(await evaluate(`!!document.querySelector('#canvas [data-id="${sleep}"]')`), false)
    await click('#canvas [aria-label="Undo"]')
    await ready(
      `document.querySelectorAll('#canvas .react-flow__node[data-id]').length===${baseline.length}`,
    )
    assert.deepEqual(await nodes(), baseline)
  }

  await click(coffee)
  await click('[aria-label="New map"]')
  await ready(`!!document.querySelector('[role="dialog"] input')`)
  await evaluate(`document.querySelector('[role="dialog"] input').focus()`)
  await context.window.webContents.insertText('Single')
  await click('[role="dialog"] button[type="submit"]')
  await ready(`document.querySelectorAll('#canvas .react-flow__node[data-id]').length===1`)
  const original = await evaluate(`document.querySelector('${coffee}').style.transform`)
  await evaluate(
    `[...document.querySelectorAll('button')].find(button=>button.textContent.trim().startsWith('Energy')).click()`,
  )
  const focus = '#canvas [data-id="urn:nesso:example:focus"]'
  await ready(`!!document.querySelector('${focus}')`)
  await click(focus)
  await evaluate(
    `[...document.querySelectorAll('button')].find(button=>button.textContent.trim().startsWith('Other maps')).click()`,
  )
  await ready(`document.activeElement?.matches('[aria-label="Find a map"]')`)
  await context.window.webContents.insertText('Single')
  await ready(`document.querySelector('[role="option"]')?.textContent==='Single'`)
  await click('[role="option"]')
  await ready(
    `document.querySelectorAll('#canvas .react-flow__node[data-id]').length===2 && document.querySelector('${focus}.selected')?.checkVisibility() && [...document.querySelectorAll('button[aria-current="page"]')].some(button=>button.textContent.trim().startsWith('Single'))`,
  )
  assert.equal(await evaluate(`document.querySelector('${coffee}').style.transform`), original)
  assert.equal(
    await evaluate(
      `(()=>{const a=document.querySelector('${coffee}').getBoundingClientRect();const b=document.querySelector('${focus}').getBoundingClientRect();return a.right<=b.left || b.right<=a.left || a.bottom<=b.top || b.bottom<=a.top})()`,
    ),
    true,
  )
  await click('#canvas [aria-label="Undo"]')
  await ready(`!document.querySelector('${focus}') && !!document.querySelector('${coffee}')`)

  await click(coffee)
  const notes = `document.querySelector('#concept-notes')`
  const originalNotes = await evaluate<string>(`${notes}.textContent`)
  const beforeNotes = await nodes()
  const mac = process.platform === 'darwin'
  const mod: ('meta' | 'control')[] = [mac ? 'meta' : 'control']
  const selectNotes = () => {
    key('A', mod)
    return ready(
      `document.activeElement === ${notes} && ${notes}.contains(getSelection().anchorNode) &&
       !getSelection().isCollapsed && getSelection().toString() === ${notes}.textContent`,
    )
  }
  const undoInNotes = () =>
    evaluate(
      `document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{
        key:'z', ${mac ? 'metaKey' : 'ctrlKey'}:true, bubbles:true, cancelable:true
      }))`,
    )
  await evaluate(`${notes}.focus()`)
  await selectNotes()
  await context.window.webContents.insertText('Draft')
  await ready(`${notes}.textContent==='Draft'`)
  key('A', mod)
  key('B', mod)
  await ready(`!!${notes}.querySelector('.nesso-markdown-bold')`)
  key('Z', mod)
  await ready(`${notes}.textContent==='Draft' && !${notes}.querySelector('.nesso-markdown-bold')`)
  key('Z', mod)
  await ready(`${notes}.textContent===${JSON.stringify(originalNotes)}`)
  await undoInNotes()
  assert.deepEqual(await nodes(), beforeNotes)
  key('Z', [...mod, 'shift'])
  await ready(`${notes}.textContent==='Draft'`)
  await evaluate(`${notes}.blur();${notes}.dispatchEvent(new FocusEvent('blur'));${notes}.focus()`)
  await undoInNotes()
  assert.equal(await evaluate(`${notes}.textContent`), 'Draft')
  key('F', mod)
  const find = `document.querySelector('#details-panel [role="search"] input')`
  await ready(`document.activeElement === ${find}`)
  await context.window.webContents.insertText('raf')
  await ready(
    `document.querySelector('#details-panel [role="search"] [role="status"]')?.textContent === '1/1' && !!${notes}.querySelector('.nesso-markdown-match-current')`,
  )
  if (context.name === 'desktop') {
    for (const [command, expected] of [
      ['undo', ''],
      ['redo', 'raf'],
    ] as const) {
      const item = Menu.getApplicationMenu()?.getMenuItemById(command)
      assert.ok(item?.enabled)
      item.click(item, context.window, {})
      await ready(`${find}.value === ${JSON.stringify(expected)}`)
    }
  }
  key('Escape')
  await ready(
    `!${find} && document.activeElement === ${notes} && getSelection().toString() === 'raf' && !!document.querySelector('${coffee}.selected')`,
  )

  const inspectorLabel = `document.querySelector('#concept-label')`
  await evaluate(`${inspectorLabel}.focus();${inspectorLabel}.select()`)
  await context.window.webContents.insertText('Renamed')
  await ready(
    `document.activeElement === ${inspectorLabel} && ${inspectorLabel}.value === 'Renamed'`,
  )
  await click('#details-panel [aria-label="Bulleted list"]')
  await ready(
    `document.activeElement === ${notes} && !!${notes}.querySelector('.nesso-markdown-list-item')`,
  )
  await click('#canvas [aria-label="Undo"]')
  await ready(`!${notes}.querySelector('.nesso-markdown-list-item')`)
  assert.deepEqual(await evaluate(`[${notes}.textContent, ${inspectorLabel}.value]`), [
    'Draft',
    'Renamed',
  ])
  await click('#canvas [aria-label="Undo"]')
  await ready(`${inspectorLabel}.value === 'Coffee'`)

  const pasteInNotes = (plain: string, html = '') =>
    evaluate(`(() => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', ${JSON.stringify(plain)})
    clipboardData.setData('text/html', ${JSON.stringify(html)})
    ${notes}.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })()`)
  await evaluate(`${notes}.focus()`)
  await selectNotes()
  await pasteInNotes('_italic_')
  await ready(`${notes}.querySelector('.nesso-markdown-italic')?.textContent === 'italic'`)
  const copyNotes = async (type: 'copy' | 'cut') => {
    const data = await evaluate<[string, string]>(`(() => {
      const clipboardData = new DataTransfer()
      ${notes}.dispatchEvent(new ClipboardEvent('${type}', { clipboardData, bubbles: true, cancelable: true }))
      return [clipboardData.getData('text/plain'), clipboardData.getData('text/html')]
    })()`)
    assert.deepEqual(data, ['_italic_', '<div data-nesso-markdown=""><p><em>italic</em></p></div>'])
    return data
  }
  await selectNotes()
  await copyNotes('copy')
  const cutData = await copyNotes('cut')
  await ready(`${notes}.querySelector('.cm-placeholder') !== null`)
  await pasteInNotes(...cutData)
  await ready(`${notes}.querySelector('.nesso-markdown-italic')?.textContent === 'italic'`)
  await pasteInNotes('Nesso', '<b>Nes</b><strong>so</strong>')
  await ready(`${notes}.querySelector('.nesso-markdown-bold')?.textContent === 'Nesso'`)
}

import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTarget } from './steps.ts'
import { flattenTree, type AxNode } from './tree.ts'

const node = (
  nodeId: string,
  role: string,
  name: string,
  childIds: string[] = [],
  extra: Partial<AxNode> = {},
): AxNode => ({ nodeId, role: { value: role }, name: { value: name }, childIds, ...extra })

test('accessibility trees flatten into copyable lines with names kept whole for matching', () => {
  const nodes = [
    node('1', 'RootWebArea', 'Nesso', ['2', '3', '9', '10']),
    node('2', 'generic', '', ['4', '5']),
    node('3', 'none', '', [], { ignored: true }),
    node('4', 'heading', 'Coffee "beans"', ['6'], {
      properties: [{ name: 'level', value: { value: 1 } }],
    }),
    node('5', 'button', 'Maps', ['7'], {
      properties: [
        { name: 'expanded', value: { value: true } },
        { name: 'focused', value: { value: true } },
      ],
    }),
    node('6', 'StaticText', 'Coffee "beans"', ['8']),
    node('7', 'StaticText', 'Maps 3'),
    node('8', 'InlineTextBox', 'Coffee'),
    node('9', 'textbox', 'Name', [], {
      value: { value: 'y'.repeat(250) },
      properties: [
        { name: 'level', value: { value: 2 } },
        { name: 'checked', value: { value: 'mixed' } },
        { name: 'invalid', value: { value: 'true' } },
      ],
    }),
    node('10', 'paragraph', 'x'.repeat(250)),
  ]
  const entries = flattenTree(nodes)
  assert.deepEqual(
    entries.map(({ line }) => line),
    [
      'RootWebArea "Nesso"',
      '  heading "Coffee \\"beans\\"" [level 1]',
      '  button "Maps" [focused, expanded]',
      '    StaticText "Maps 3"',
      `  textbox "Name" value="${'y'.repeat(199)}…" [mixed, invalid]`,
      `  paragraph "${'x'.repeat(250)}"`,
    ],
  )
  assert.deepEqual(parseTarget(entries[5].line), { role: 'paragraph', name: 'x'.repeat(250) })
  assert.equal(entries[2].node, nodes[4])
  assert.deepEqual(
    entries.map(({ role, name }) => [role, name]),
    [
      ['RootWebArea', 'Nesso'],
      ['heading', 'Coffee "beans"'],
      ['button', 'Maps'],
      ['StaticText', 'Maps 3'],
      ['textbox', 'Name'],
      ['paragraph', 'x'.repeat(250)],
    ],
  )
})

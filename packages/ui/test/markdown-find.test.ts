import assert from 'node:assert/strict'
import test from 'node:test'
import { EditorState } from '@codemirror/state'
import { markdownSearch, setMarkdownSearch } from '../src/markdown-find.ts'

test('find matches literal text regardless of case and updates when the note changes', () => {
  const initial = EditorState.create({ doc: '💡 Idea. IDEAS idea.', extensions: markdownSearch })
  const state = initial.update({
    effects: setMarkdownSearch.of({ query: 'idea.', index: 1 }),
  }).state
  assert.deepEqual(
    state.field(markdownSearch)?.matches.map(({ from, to }) => [from, to]),
    [
      [3, 8],
      [15, 20],
    ],
  )
  const updated = state.update({ changes: { from: 0, to: 8 } }).state.field(markdownSearch)
  assert.equal(updated?.matches.length, 1)
  assert.equal(updated?.index, 0)
})

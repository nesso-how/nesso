import type { NessoState } from '@nesso-how/core'
import { ZodError } from 'zod'
import { aiTools, type AiDocumentation, type AiEffects, type AiToolResults } from '@nesso-how/ai'
import type { createNessoStore } from '../store/create.ts'
import { sameDocumentDelta, type DocumentDelta } from '../store/delta.ts'
import type { HostOperation } from '../store/types.ts'
import { NessoError } from '@nesso-how/errors'
import { describeChanges, summarizeEffects } from './effects.ts'
import { readAiTool } from './read.ts'

type Boundary = Pick<ReturnType<typeof createNessoStore>, 'store' | 'previewOperations'>
const editOptions = { useSelectionForNewConcepts: false }

const fail = (path: string, message: string): never => {
  throw new NessoError([{ path: `ai.${path}`, message }])
}
const errorOf = (error: unknown): NessoError => {
  if (error instanceof NessoError) return error
  if (error instanceof ZodError)
    return new NessoError(
      error.issues.map(({ path, message }) => ({ path: `ai.${path.join('.')}`, message })),
    )
  return new NessoError([{ path: 'ai', message: 'Tool execution failed' }])
}
const sameContext = (before: NessoState, after: NessoState): boolean =>
  before.graph === after.graph &&
  before.workspace.maps === after.workspace.maps &&
  before.workspace.mapGroups === after.workspace.mapGroups &&
  before.workspace.activeMapId === after.workspace.activeMapId &&
  before.selected === after.selected &&
  before.vocabs === after.vocabs &&
  before.preferences.activeVocabId === after.preferences.activeVocabId &&
  before.history === after.history

export function createAiTurn(
  boundary: Boundary,
  signal?: AbortSignal,
  documentation?: AiDocumentation,
) {
  const base = boundary.store.getState()
  let operations: readonly HostOperation[] = []
  let history: 'undo' | 'redo' | undefined
  let staged: ReturnType<Boundary['previewOperations']> | undefined
  let status: 'staging' | 'committing' | 'closed' = 'staging'
  const cancel = () => {
    status = 'closed'
    operations = []
    history = undefined
    staged = undefined
    signal?.removeEventListener('abort', cancel)
  }
  signal?.addEventListener('abort', cancel, { once: true })
  if (signal?.aborted) cancel()
  const requireCurrent = () => {
    if (!sameContext(base, boundary.store.getState()))
      fail('stale', 'Document or context changed; start a new turn')
  }
  const editStillApplies = (approved: DocumentDelta): boolean => {
    const state = boundary.store.getState()
    if (state === base) return true
    if (state.documentId !== base.documentId) return false
    try {
      const { delta } = boundary.previewOperations(state, operations, editOptions)
      return sameDocumentDelta(approved, delta)
    } catch (error) {
      if (error instanceof NessoError) return false
      throw error
    }
  }

  return {
    cancel,
    execute: (name: string, input: unknown): AiToolResults[keyof AiToolResults] => {
      try {
        if (status !== 'staging') fail('turn', 'Turn is closed or applying')
        requireCurrent()
        if (name === 'read_docs') {
          const { topic } = aiTools.read_docs.inputSchema.parse(input)
          return {
            topic,
            content: documentation?.[topic] ?? fail('docs', 'Documentation is unavailable'),
          }
        }
        if (name === 'edit') {
          if (history) fail('operations', 'History must be the only write in a turn')
          const batch = aiTools.edit.inputSchema.parse(input).operations
          if (operations.length + batch.length > 1000)
            fail('operations', 'Turn exceeds 1000 operations')
          const next = [...operations, ...batch]
          staged = boundary.previewOperations(base, next, editOptions)
          operations = next
          return summarizeEffects(staged)
        }
        if (name === 'history') {
          if (operations.length || history)
            fail('operations', 'History must be the only write in a turn')
          history = aiTools.history.inputSchema.parse(input).action
          return {
            action: history,
            available: base.history[history === 'undo' ? 'canUndo' : 'canRedo'],
          }
        }
        const result = readAiTool(staged?.next ?? base, name, input)
        if (result === undefined) return fail('tool', 'Unknown tool or map')
        return structuredClone(result)
      } catch (error) {
        cancel()
        throw errorOf(error)
      }
    },
    commit: async (
      approve?: (effects: AiEffects) => boolean | Promise<boolean>,
      { recheckEdit = false } = {},
    ) => {
      try {
        if (status !== 'staging') fail('turn', 'Turn is closed or applying')
        status = 'committing'
        requireCurrent()
        const preview = staged ?? boundary.previewOperations(base, operations, editOptions)
        const effects = summarizeEffects(preview)
        if (!history && approve && !(await approve(effects)))
          return { status: 'cancelled' as const, effects }
        if (signal?.aborted) return { status: 'cancelled' as const, effects }
        if (!recheckEdit || history) requireCurrent()
        else if (!editStillApplies(preview.delta)) return { status: 'stale' as const }
        const previous = boundary.store.getState()
        boundary.store.applyOperations(
          history ? [{ kind: history === 'undo' ? 'history.undo' : 'history.redo' }] : operations,
          editOptions,
        )
        const changes = describeChanges(preview, previous, boundary.store.getState())
        return { status: 'applied' as const, effects, changes }
      } catch (error) {
        throw errorOf(error)
      } finally {
        cancel()
      }
    },
  }
}

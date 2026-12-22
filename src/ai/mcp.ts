import {
  aiMcpTools,
  hasAiEffects,
  type AiDocumentation,
  type AiResult,
  type AiToolResults,
} from '@nesso-how/ai'
import type { McpBridge, McpState } from '../../electron/mcp/bridge.ts'
import { NessoError } from '@nesso-how/errors'
import { createAiTurn, type AiBoundary } from './turn.ts'
import type { AiUndo } from './undo.ts'
import { isVisibleEdit } from './visibility.ts'
import { executeAiPluginTool, type AiPlugins } from './plugins.ts'
import type { HostStore } from '../store/types.ts'
import { summarizeEdit, type EditSummary } from './edit-summary.ts'

const isPluginTool = (name: string): name is keyof typeof aiMcpTools =>
  Object.hasOwn(aiMcpTools, name)

export function setMcpEnabled(bridge: McpBridge, store: HostStore, enabled: boolean) {
  store.applyOperations([{ kind: 'preferences.mcpEnabled', value: enabled }])
  return bridge.setEnabled(enabled)
}

export function watchMcpState(
  bridge: Pick<McpBridge, 'getState' | 'subscribeState'>,
  update: (state: McpState) => void,
  fail: (issue?: string) => void,
) {
  let snapshot = true
  const unsubscribe = bridge.subscribeState((state) => {
    snapshot = false
    update(state)
  })
  void bridge.getState().then(
    (result) => {
      if (!snapshot) return
      if ('issues' in result) fail(result.issues.map(({ message }) => message).join('\n'))
      else update(result.value)
    },
    () => {
      if (snapshot) fail()
    },
  )
  return () => {
    snapshot = false
    unsubscribe()
  }
}

const issueKeys = [
  'mcpSocketUnavailable',
  'mcpCopyFailure',
  'mcpConnectFailure',
  'mcpClaudeOpenFailure',
  'mcpCodexUnsafe',
  'mcpLmStudioOpenFailure',
  'mcpOpencodeUnsafe',
] as const
export const mcpIssueText = (message: string, t: (key: (typeof issueKeys)[number]) => string) =>
  message
    .split('\n')
    .map((line) => {
      const key = issueKeys.find((key) => key === line)
      return key ? t(key) : line
    })
    .join('\n')

export const mcpStatus = (state: McpState | null, enabled: boolean) =>
  state?.changing
    ? 'aiSettingsWorking'
    : state?.running
      ? 'mcpRunning'
      : enabled
        ? 'mcpNotRunning'
        : 'mcpStopped'

const resultBudget = 32_000

const withChanges = (value: object, changes: readonly object[]) => {
  let size = JSON.stringify({ ...value, changes: [] }).length
  let kept = 0
  for (const change of changes) {
    const next = size + JSON.stringify(change).length + (kept ? 1 : 0)
    const omitted = changes.length - kept - 1
    if (next + (omitted ? `,"more":${omitted}`.length : 0) > resultBudget) break
    size = next
    kept++
  }
  const more = changes.length - kept
  return { ...value, changes: changes.slice(0, kept), ...(more ? { more } : {}) }
}

const writeResult = (
  commit: Awaited<ReturnType<ReturnType<typeof createAiTurn>['commit']>>,
  history?: AiToolResults['history'],
) => {
  if (commit.status !== 'applied') return { status: commit.status }
  if (history)
    return {
      status: history.available ? 'applied' : 'unchanged',
      effects: commit.effects,
      ...history,
    }
  if (!hasAiEffects(commit.effects)) return { status: 'unchanged', effects: commit.effects }
  return withChanges({ status: 'applied', effects: commit.effects }, commit.changes)
}

export function connectMcpHost(
  bridge: McpBridge,
  boundary: AiBoundary,
  approve: (summary: EditSummary, signal: AbortSignal) => Promise<boolean>,
  approveHistory: (action: 'undo' | 'redo', signal: AbortSignal) => Promise<boolean>,
  undo: AiUndo,
  documentation: AiDocumentation,
  reportError: (message: string) => void,
  plugins: AiPlugins,
) {
  const writer: AiBoundary = {
    previewOperations: boundary.previewOperations,
    store: {
      getState: boundary.store.getState,
      applyOperations: (operations, options) =>
        undo.write(() => boundary.store.applyOperations(operations, options)),
    },
  }
  type Turn = ReturnType<typeof createAiTurn>
  const commitEdit = async (turn: Turn, signal: AbortSignal) => {
    let summary: EditSummary | undefined
    const commit = await turn.commit(
      (effects, preview) => {
        if (!hasAiEffects(effects)) return true
        summary = summarizeEdit(preview)
        return isVisibleEdit(preview) || approve(summary, signal)
      },
      { recheckEdit: true },
    )
    if (commit.status === 'applied' && summary) undo.record(summary)
    return writeResult(commit)
  }
  const commitHistory = async (
    turn: Turn,
    history: AiToolResults['history'],
    signal: AbortSignal,
  ) => {
    const owned = undo.owns(history.action)
    if (!owned && (!(await approveHistory(history.action, signal)) || signal.aborted))
      return { status: 'cancelled' }
    const commit = await turn.commit()
    if (commit.status === 'applied' && owned) undo.record(history.action)
    else if (commit.status === 'applied' && history.available) undo.close()
    return writeResult(commit, history)
  }
  let connected = true
  let active: { id: string; controller: AbortController } | undefined
  const unsubscribe = bridge.subscribeTools(async (event) => {
    if (event.type === 'cancel') {
      if (active?.id === event.id) active.controller.abort()
      return
    }
    if (active) {
      bridge.reply(event.id, {
        issues: [{ path: 'mcp', message: 'Another AI request is running' }],
      })
      return
    }
    const controller = new AbortController()
    const signal = controller.signal
    active = { id: event.id, controller }
    const turn = createAiTurn(writer, signal, documentation)
    let result: AiResult<unknown>
    try {
      const value = isPluginTool(event.name)
        ? await executeAiPluginTool(plugins, event.name, event.input, signal)
        : turn.execute(event.name, event.input)
      result = {
        value:
          event.name === 'edit'
            ? await commitEdit(turn, signal)
            : event.name === 'history'
              ? await commitHistory(turn, value as AiToolResults['history'], signal)
              : value,
      }
    } catch (error) {
      result = {
        issues:
          error instanceof NessoError
            ? error.issues
            : [{ path: 'mcp', message: 'MCP tool execution failed' }],
      }
    } finally {
      turn.cancel()
      active = undefined
    }
    bridge.reply(event.id, result)
  })
  if (boundary.store.getState().preferences.mcpEnabled) {
    void bridge
      .setEnabled(true)
      .then((result) => {
        if (connected && 'issues' in result)
          reportError(result.issues.map(({ message }) => message).join('\n'))
      })
      .catch(() => {
        if (connected) reportError('MCP server operation failed')
      })
  }
  return () => {
    connected = false
    active?.controller.abort()
    unsubscribe()
    undo.dispose()
    bridge.disconnect()
  }
}

import {
  hasAiEffects,
  type AiDocumentation,
  type AiResult,
  type AiToolResults,
} from '@nesso-how/ai'
import type { McpBridge, McpState } from '../../electron/mcp/bridge.ts'
import { NessoError } from '@nesso-how/errors'
import { createAiTurn } from './turn.ts'
import { executeAiPluginTool, type AiPlugins } from './plugins.ts'
import type { HostStore } from '../store/types.ts'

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

export const mcpIssueText = (message: string, t: (key: 'mcpPortUnavailable') => string) =>
  message
    .split('\n')
    .map((line) => (line === 'mcpPortUnavailable' ? t(line) : line))
    .join('\n')

export const mcpStatus = (state: McpState | null, enabled: boolean) =>
  state?.changing
    ? 'aiSettingsWorking'
    : state?.running
      ? 'mcpRunning'
      : enabled
        ? 'mcpNotRunning'
        : 'mcpStopped'

export function connectMcpHost(
  bridge: McpBridge,
  boundary: Parameters<typeof createAiTurn>[0],
  approve: (effects: AiToolResults['edit'], signal: AbortSignal) => Promise<boolean>,
  approveHistory: (action: 'undo' | 'redo', signal: AbortSignal) => Promise<boolean>,
  busy: () => boolean,
  documentation: AiDocumentation,
  reportError: (message: string) => void,
  plugins: AiPlugins,
) {
  let connected = true
  let active: { id: string; controller: AbortController } | undefined
  const unsubscribe = bridge.subscribeTools(async (event) => {
    if (event.type === 'cancel') {
      if (active?.id === event.id) active.controller.abort()
      return
    }
    if (active || busy()) {
      bridge.reply(event.id, {
        issues: [{ path: 'mcp', message: 'Another AI request is running' }],
      })
      return
    }
    const controller = new AbortController()
    const signal = controller.signal
    active = { id: event.id, controller }
    const turn = createAiTurn(boundary, signal, documentation)
    let result: AiResult<unknown>
    try {
      const value =
        event.name === 'plugins' || event.name === 'propose_plugin'
          ? await executeAiPluginTool(plugins, event.name, event.input, signal)
          : turn.execute(event.name, event.input)
      if (event.name === 'edit' || event.name === 'history') {
        const history = event.name === 'history' ? (value as AiToolResults['history']) : undefined
        if (history && (!(await approveHistory(history.action, signal)) || signal.aborted))
          result = { value: { status: 'cancelled' } }
        else {
          const commit = history
            ? await turn.commit()
            : await turn.commit((effects) => approve(effects, signal), { recheckEdit: true })
          result = {
            value:
              commit.status === 'applied'
                ? {
                    ...commit,
                    ...history,
                    status: (history ? history.available : hasAiEffects(commit.effects))
                      ? 'applied'
                      : 'unchanged',
                  }
                : { status: commit.status },
          }
        }
      } else result = { value }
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
    bridge.disconnect()
  }
}

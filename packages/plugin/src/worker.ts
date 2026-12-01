import {
  createPluginClient,
  parseContribution,
  parseActionBadgeResult,
  PluginError,
  type ActionContribution,
} from './runtime.ts'
import { failureMessage, pluginErrorCode } from './errors.ts'
import { localizedText } from './i18n.ts'
import { validateActions } from './module.ts'

const structuredIssues = (error: unknown) =>
  error instanceof Error &&
  'issues' in error &&
  Array.isArray(error.issues) &&
  error.issues.every(
    (issue) => typeof issue?.path === 'string' && typeof issue?.message === 'string',
  )
    ? (error.issues as { path: string; message: string }[])
    : undefined

const bootstrap = async (event: MessageEvent) => {
  if (event.data?.type !== 'bootstrap' || event.ports.length !== 1) return
  self.removeEventListener('message', bootstrap)
  const port = event.ports[0]
  try {
    const module: {
      create: () => readonly ActionContribution[] | Promise<readonly ActionContribution[]>
    } = await import(event.data.entry)
    const actions = await module.create()
    validateActions(actions)
    const invoke = async ({ data }: MessageEvent) => {
      if (data?.type !== 'invoke' && data?.type !== 'badge') return
      port.removeEventListener('message', invoke)
      try {
        const action = actions.find(({ id }) => id === data.actionId)
        if (data.type === 'badge') {
          if (!action?.badge)
            throw new PluginError('invalid-input', [
              { path: 'badge', message: 'Missing badge provider' },
            ])
          const value = parseActionBadgeResult(await action.badge(data.input))
          port.postMessage({ type: 'badge-result', value })
          return
        }
        const client = createPluginClient(port, data.state)
        if (!action || action.ui) {
          client.close()
          return
        }
        await action.run(client.context)
        port.postMessage({ type: 'complete', ok: true })
      } catch (error) {
        const issues = structuredIssues(error) ?? [
          { path: 'action', message: 'Action execution failed' },
        ]
        const display = localizedText(2048).safeParse(
          error instanceof Error && 'displayMessage' in error ? error.displayMessage : undefined,
        )
        const safe = new PluginError(
          pluginErrorCode(error),
          issues,
          display.success ? display.data : undefined,
        )
        port.postMessage({
          type: 'complete',
          ok: false,
          error: {
            code: safe.code,
            issues: safe.issues,
            ...(safe.displayMessage ? { displayMessage: safe.displayMessage } : {}),
          },
        })
      }
    }
    port.addEventListener('message', invoke)
    port.start()
    port.postMessage({
      type: 'contribution',
      value: parseContribution(
        'actions',
        actions.map(({ id, label, icon, ui, badge }) => ({
          id,
          label,
          ...(icon !== undefined ? { icon } : {}),
          ...(ui ? { ui: true } : {}),
          ...(badge ? { badge: true } : {}),
        })),
      ),
    })
  } catch (error) {
    const issues = structuredIssues(error)
    port.postMessage({
      type: 'close',
      reason: issues
        ? new PluginError('invalid-input', issues).message.slice(0, 2048)
        : failureMessage(error, 'Action initialization failed'),
    })
    port.close()
  }
}
self.addEventListener('message', bootstrap)

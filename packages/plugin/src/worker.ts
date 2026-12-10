import {
  createPluginClient,
  parseContribution,
  PluginError,
  type ExtensionContributions,
} from './runtime.ts'
import { failureMessage, pluginErrorCode } from './errors.ts'
import { localizedText } from './i18n.ts'
import { describeExtension, validateExtension } from './module.ts'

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
      create: () => ExtensionContributions | Promise<ExtensionContributions>
    } = await import(event.data.entry)
    const contributions = await module.create()
    validateExtension(contributions)
    const invoke = async ({ data }: MessageEvent) => {
      if (data?.type !== 'invoke') return
      port.removeEventListener('message', invoke)
      try {
        const command = contributions.commands?.find(({ id }) => id === data.contributionId)
        const client = createPluginClient(port, data)
        if (!command) {
          client.close()
          return
        }
        await command.run(client.context)
        port.postMessage({ type: 'complete', ok: true })
      } catch (error) {
        const issues = structuredIssues(error) ?? [
          { path: 'command', message: 'Command execution failed' },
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
      value: parseContribution('extension', describeExtension(contributions)),
    })
  } catch (error) {
    const issues = structuredIssues(error)
    port.postMessage({
      type: 'close',
      reason: issues
        ? new PluginError('invalid-input', issues).message.slice(0, 2048)
        : failureMessage(error, 'Extension initialization failed'),
    })
    port.close()
  }
}
self.addEventListener('message', bootstrap)

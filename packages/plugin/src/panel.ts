import { createPluginClient, PluginError, type ExtensionContributions } from './runtime.ts'
import { contributionIdsOf, importEntry, validateExtension } from './module.ts'
import { failureMessage } from './errors.ts'

const runtime: string = JSON.parse(
  document.querySelector<HTMLScriptElement>('#react-imports')!.textContent!,
).imports['nesso:react']
const load = (entry: string) =>
  Promise.all([
    importEntry(entry) as Promise<{
      create: () => ExtensionContributions | Promise<ExtensionContributions>
    }>,
    import(runtime) as Promise<typeof import('./react.ts')>,
  ])
let modules: ReturnType<typeof load> | undefined
let cleanup: (() => void) | undefined
const bootstrap = (event: MessageEvent) => {
  if (event.source !== parent) return
  const fail = (error: unknown) =>
    parent.postMessage(
      { type: 'worker-failed', token: event.data.token, message: failureMessage(error) },
      '*',
    )
  if (event.data?.type === 'prepare' && !modules) {
    window.addEventListener('error', fail)
    window.addEventListener('unhandledrejection', fail)
    modules = load(event.data.entry)
    void modules
      .then(() => parent.postMessage({ type: 'worker-ready', token: event.data.token }, '*'))
      .catch(fail)
    return
  }
  if (event.data?.type !== 'bootstrap' || event.ports.length !== 1) return
  cleanup?.()
  const port = event.ports[0]
  let client: ReturnType<typeof createPluginClient> | undefined
  let root: import('react-dom/client').Root | undefined
  const unmount = () => {
    root?.unmount()
    root = undefined
  }
  const dispose = () => {
    client?.close()
    unmount()
  }
  cleanup = dispose
  const close = (error: unknown) =>
    port.postMessage({ type: 'close', reason: failureMessage(error) })
  port.addEventListener('message', async ({ data }) => {
    if (data?.type !== 'invoke' || client) return
    try {
      client = createPluginClient(port, data)
      const applyTheme = () => {
        const { theme, colorScheme, locale } = client!.getPresentation()
        document.documentElement.lang = locale
        document.documentElement.style.colorScheme = colorScheme
        for (const [token, value] of Object.entries(theme))
          document.documentElement.style.setProperty(`--${token}`, value)
      }
      applyTheme()
      client.context.document.subscribe(applyTheme)
      client.context.signal.addEventListener('abort', unmount, { once: true })
      const [module, { React, ReactDOM, ReactDOMClient }] = await modules!
      if (client.context.signal.aborted) return
      const contributions = await module.create()
      validateExtension(contributions)
      if (client.context.signal.aborted) return
      const panel = contributions.panels?.find(({ id }) => id === data.contributionId)
      if (!panel)
        throw new PluginError('invalid-input', [{ path: 'panel', message: 'Missing panel' }])
      port.postMessage({ type: 'panel-mounting', value: contributionIdsOf(contributions) })
      let rendered = true
      root = ReactDOMClient.createRoot(document.getElementById('root')!, {
        onUncaughtError: (error) => {
          rendered = false
          close(error)
        },
      })
      ReactDOM.flushSync(() => root!.render(React.createElement(panel.component, client!.context)))
      if (rendered && !client.context.signal.aborted) port.postMessage({ type: 'panel-ready' })
    } catch (error) {
      if (cleanup === dispose && !client?.context.signal.aborted) close(error)
    }
  })
  port.start()
  port.postMessage({ type: 'panel-ready' })
}
window.addEventListener('pagehide', () => cleanup?.(), { once: true })
window.addEventListener('message', bootstrap)

import '@/error-reports'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { defaultLocale } from '@nesso-how/i18n'
import {
  getThemePresentation,
  initializeBundledPlugins,
  initializeExternalPlugins,
  preloadPluginPanels,
  stopPluginContributions,
} from '@/plugins'
import { notifications } from '@/notifications'
import { host, startAutosave } from '@/store'
import { connectTheme, resolveColorScheme, syncAppearance } from '@/theme'
import { translate } from '@/i18n'
import { aiPlugins, chat, documentation } from '@/ai'
import { connectMcpHost, mcpIssueText } from '@/ai/mcp'
import { createAiApproval, createAiHistoryApproval } from '@/ai/approval'
import './index.css'
import App from './App'
import { Splash } from '@/components/app/Splash'
import { ErrorBoundary } from '@/components/app/ErrorBoundary'

const systemDark = matchMedia(import.meta.env.DEV ? 'not all' : '(prefers-color-scheme: dark)')
document.documentElement.style.colorScheme = document.documentElement.dataset.colorScheme =
  resolveColorScheme(host, systemDark)
const appearance = window.nessoAppearance
const stopAppearance = appearance ? syncAppearance(host, appearance.set) : () => {}
const root = createRoot(document.getElementById('root')!)
const animate =
  (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)
    ?.type !== 'reload'
const showApp = (loading = false, ready = false) =>
  root.render(
    <StrictMode>
      <div key="app" className="contents" inert={loading} aria-hidden={loading}>
        <ErrorBoundary save={persistence.save}>
          <App persistence={persistence} loading={loading} />
        </ErrorBoundary>
      </div>
      {loading && <Splash key="splash" ready={ready} animate={animate} onDone={showApp} />}
    </StrictMode>,
  )
root.render(
  <StrictMode>
    <Splash key="splash" ready={false} animate={animate} onDone={showApp} />
  </StrictMode>,
)

const framePolicy = document.createElement('meta')
framePolicy.httpEquiv = 'Content-Security-Policy'
framePolicy.content = `frame-src ${['commands', 'panel'].map((name) => new URL(`plugin-runner/${name}.html`, document.baseURI).href).join(' ')}`
document.head.append(framePolicy)

const showPluginRecovery = (message: string, label: string, action: () => void) => {
  root.render(
    <div role="alert" className="startup-recovery">
      <p>{message}</p>
      <button onClick={action}>{label}</button>
    </div>,
  )
}

try {
  await initializeBundledPlugins()
} catch (error) {
  const t = translate(host.store.getState().preferences.locale ?? defaultLocale)
  showPluginRecovery(t('pluginsFailed'), t('pluginsRetry'), () => location.reload())
  throw error
}
const stopTheme = connectTheme(host, systemDark, (definition, scheme) => {
  const theme = getThemePresentation(definition.id)!
  for (const [key, value] of Object.entries(theme.tokens[scheme]))
    document.documentElement.style.setProperty(`--${key}`, value)
  document.documentElement.style.colorScheme = document.documentElement.dataset.colorScheme = scheme
  document.documentElement.setAttribute('data-theme', definition.id)
})
const externalStartup = new AbortController()
const stopExternalPlugins = await initializeExternalPlugins(externalStartup.signal)
const persistence = startAutosave(stopPluginContributions)
const stopChat = () => chat?.stop()
const getTranslation = () => translate(host.store.getState().preferences.locale ?? defaultLocale)
const stopMcp = window.nessoMcp
  ? connectMcpHost(
      window.nessoMcp,
      host,
      createAiApproval(notifications.api, getTranslation, 'mcpApproval'),
      createAiHistoryApproval(notifications.api, getTranslation),
      () => !!chat && chat.getSnapshot().phase !== 'idle',
      documentation,
      (message) =>
        notifications.api.notify({
          tone: 'warning',
          title: getTranslation()('mcpFailure'),
          description: mcpIssueText(message, getTranslation()),
        }),
      aiPlugins,
    )
  : () => {}
window.addEventListener('pagehide', stopChat)
window.addEventListener('pagehide', stopMcp)
window.addEventListener('pagehide', stopPluginContributions)
window.addEventListener('pagehide', stopExternalPlugins)
import.meta.hot?.dispose(() => {
  stopTheme()
  stopAppearance()
  persistence.dispose()
  chat?.dispose()
  stopMcp()
  stopPluginContributions()
  stopExternalPlugins()
  window.removeEventListener('pagehide', stopChat)
  window.removeEventListener('pagehide', stopMcp)
  window.removeEventListener('pagehide', stopPluginContributions)
  window.removeEventListener('pagehide', stopExternalPlugins)
})

const panels = preloadPluginPanels()
showApp(true)
await panels
showApp(true, true)
window.nessoUpdater?.startupComplete()

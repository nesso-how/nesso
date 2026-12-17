import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { openBundledPanel, pluginPanel } from '@/plugins'
import { nessoStore, useNessoStore } from '@/store'

type WorkspaceView = { mapId: string | null; panelId: string | null }
type Route =
  | { kind: 'home' }
  | { kind: 'workspace'; view: WorkspaceView }
  | { kind: 'settings'; page: string }
// A workspace snapshot lets Settings keep its background across a reload.
// On `/`, it also gives Back a concrete view without changing what a fresh visit restores.
type Entry = { workspace?: WorkspaceView; settingsDepth?: number }
type SettingsDismissal = 'direct' | 'workspace'

const web = !window.nessoPersistence

function route(): Route {
  const { pathname, search } = location
  const path = pathname.replace(/\/$/, '')
  const panelId = new URLSearchParams(search).get('panel')
  if (path === '/graph') return { kind: 'workspace', view: { mapId: null, panelId } }
  const settings = /^\/settings(?:\/(general|plugins|plugin-find|shortcuts|about))?$/.exec(path)
  if (settings) return { kind: 'settings', page: settings[1] ?? 'general' }
  try {
    const map = /^\/maps\/([^/]+)$/.exec(path)?.[1]
    if (map)
      return {
        kind: 'workspace',
        view: {
          mapId: map === '~.' || map === '~..' ? map.slice(1) : decodeURIComponent(map),
          panelId,
        },
      }
    const detail = /^\/settings\/plugins\/([^/]+(?:\/[^/]+)?)$/.exec(path)?.[1]
    if (detail) return { kind: 'settings', page: `plugin:${decodeURIComponent(detail)}` }
  } catch {
    // An address with malformed percent encoding is not an app route.
  }
  return { kind: 'home' }
}

export const hasWebDeepLink = () => web && route().kind !== 'home'

const readWorkspace = (): WorkspaceView => ({
  mapId: nessoStore.getState().workspace.activeMapId,
  panelId: pluginPanel.getSnapshot()?.contributionId ?? null,
})

const workspacePath = ({ mapId, panelId }: WorkspaceView) => {
  const query = panelId ? `?panel=${encodeURIComponent(panelId)}` : ''
  if (mapId === null) return `/graph${query}`
  // Browsers normalize dot-only segments, even when percent-encoded.
  const segment =
    mapId === '.' || mapId === '..' ? `~${mapId}` : encodeURIComponent(mapId).replace(/^~/, '%7E')
  return `/maps/${segment}${query}`
}

const entry = (): Entry => history.state ?? {}
const mapAvailable = (id: string | null) =>
  id === null || nessoStore.getState().workspace.maps.some((map) => map.id === id)

export function useWebNavigation(loading: boolean, introOpen: boolean, panelId: string | null) {
  const mapId = useNessoStore((state) => state.workspace.activeMapId)
  const [settingsPage, setSettingsPage] = useState<string | null>(null)
  const [missingMap, setMissingMap] = useState(false)
  const [exploring, setExploring] = useState(true)
  const lastWorkspace = useRef(readWorkspace())
  const dismissing = useRef<SettingsDismissal | null>(null)
  const leavingPage = useRef(false)

  const restore = useCallback((view: WorkspaceView, explore = false) => {
    if (pluginPanel.getSnapshot()?.contributionId !== view.panelId) pluginPanel.close()
    nessoStore.setMap(view.mapId)
    // Direct links open only bundled panels; a panel that is already open stays open.
    if (view.panelId && pluginPanel.getSnapshot()?.contributionId !== view.panelId)
      openBundledPanel(view.panelId)
    setExploring(explore)
    lastWorkspace.current = readWorkspace()
  }, [])

  const closeDirectSettings = useCallback(() => {
    const view = readWorkspace()
    history.replaceState(null, '', workspacePath(view))
    restore(view)
    setSettingsPage(null)
  }, [restore])

  useLayoutEffect(() => {
    if (!web || loading) return
    const apply = (traversal: boolean) => {
      const dismissal = dismissing.current
      dismissing.current = null
      if (dismissal === 'direct') {
        closeDirectSettings()
        return
      }
      const current = route()
      const saved = traversal || current.kind === 'settings' ? entry().workspace : undefined
      setSettingsPage(current.kind === 'settings' ? current.page : null)
      const requested = saved ?? (current.kind === 'workspace' ? current.view : undefined)
      const available = !!requested && mapAvailable(requested.mapId)
      setMissingMap(current.kind === 'workspace' && !available)
      if (available) restore(requested, current.kind === 'home')
      else if (current.kind === 'home') restore(readWorkspace(), true)
    }
    const onPopState = () => apply(true)
    const onPageHide = () => {
      leavingPage.current = true
    }
    const onPageShow = (event: PageTransitionEvent) => {
      leavingPage.current = false
      if (event.persisted) apply(true)
    }
    apply(false)
    window.addEventListener('popstate', onPopState)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      window.removeEventListener('popstate', onPopState)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [loading, restore, closeDirectSettings])

  const visitWorkspace = useCallback(() => {
    if (!web || loading || introOpen || leavingPage.current) return
    const previous = lastWorkspace.current
    const current = readWorkspace()
    lastWorkspace.current = current
    const locationRoute = route()
    if (locationRoute.kind === 'settings') return
    const path = workspacePath(current)
    if (path === `${location.pathname}${location.search}`) return
    if (locationRoute.kind === 'home')
      history.replaceState({ workspace: previous } satisfies Entry, '')
    history.pushState(null, '', path)
  }, [introOpen, loading])

  useLayoutEffect(() => {
    if (!web) return
    // Store and panel changes from one interaction are reflected in a single history entry.
    // Restoring an existing entry sets the same baseline without adding another entry.
    const previous = lastWorkspace.current
    const current = readWorkspace()
    if (current.mapId === previous.mapId && current.panelId === previous.panelId) return
    if (introOpen) lastWorkspace.current = current
    else visitWorkspace()
  }, [introOpen, mapId, panelId, visitWorkspace])

  const openSettings = useCallback((page: string) => {
    if (web) {
      const path = page.startsWith('plugin:')
        ? `/settings/plugins/${page.slice(7).split('/').map(encodeURIComponent).join('/').replace(/^%40/, '@')}`
        : `/settings/${page}`
      const current = route()
      if (current.kind !== 'settings') {
        const workspace = readWorkspace()
        history.replaceState({ workspace } satisfies Entry, '')
        history.pushState({ workspace, settingsDepth: 1 } satisfies Entry, '', path)
      } else if (current.page !== page) {
        const { workspace, settingsDepth = 0 } = entry()
        history.pushState({ workspace, settingsDepth: settingsDepth + 1 } satisfies Entry, '', path)
      }
    }
    setSettingsPage(page)
  }, [])

  const closeSettings = useCallback(() => {
    if (!web) return setSettingsPage(null)
    if (dismissing.current || route().kind !== 'settings') return
    const { workspace, settingsDepth = 0 } = entry()
    if (!settingsDepth) return closeDirectSettings()
    dismissing.current = workspace ? 'workspace' : 'direct'
    history.go(-settingsDepth)
  }, [closeDirectSettings])

  return {
    settingsPage,
    openSettings,
    closeSettings,
    missingMap,
    openGraph: () => {
      history.replaceState(null, '', '/graph')
      restore({ mapId: null, panelId: null })
      setMissingMap(false)
    },
    exploring,
    setExploring: (explore: boolean) => {
      setExploring(explore)
      if (!explore) visitWorkspace()
    },
    visitWorkspace,
  }
}

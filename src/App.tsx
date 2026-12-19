import { lazy, Suspense, useCallback, useRef, useState, useEffect, type RefObject } from 'react'
import { cn } from 'cn'
import type { ConceptMapHandle } from '@nesso-how/concept-map'
import type { WorkspaceMap } from '@nesso-how/core'
import { defaultLocale } from '@nesso-how/i18n'
import { Inspector } from '@/components/app/Inspector'
import { ToastsHost } from '@/components/app/Toasts'
import { PersistenceBanner } from '@/components/app/PersistenceBanner'
import { AppSidebar } from '@/components/app/Sidebar'
import { McpStatusButton } from '@/components/app/McpStatusButton'
import { SettingsDialog } from '@/components/app/SettingsDialog'
import { pluginDetailsPage } from '@/components/app/PluginSettings'
import { Dialog, SidePanel, useMediaQuery } from '@nesso-how/ui'
import { SidebarInset, SidebarProvider } from '@/components/app/SidebarLayout'
import { usePanelRoom } from '@/components/app/panel-room'
import { host, useNessoStore, type startAutosave } from '@/store'
import { panelLimits } from '@/store/settings'
import { translate } from '@/i18n'
import { DataTransferDialog } from '@/components/app/LocalDataSettings'
import { Intro } from '@/components/app/Intro'
import { completeIntro } from '@/store/intro'
import { DeleteMapDialog } from '@/components/app/DeleteMapDialog'
import { UnavailableMapDialog } from '@/components/app/UnavailableMapDialog'
import { DeleteConceptsDialog } from '@/components/app/DeleteConceptsDialog'
import { GraphWorkspace } from '@/components/app/GraphWorkspace'
import { useAppCommands } from '@/app-commands'
import { PluginApprovalDialog } from '@/components/app/PluginApprovalDialog'
import { UpdateBar } from '@/components/app/UpdateBar'
import { useUpdateCheck } from '@/components/app/useUpdateCheck'
import { AboutUpdate } from '@/components/app/AboutUpdate'
import { PluginContent } from '@/components/app/PluginPanel'
import { pluginPanel as activePluginPanel, openCanvasTabAt, usePluginPanel } from '@/plugins'
import { pluginBridge } from '@/plugins/bridge'
import { MapHeader } from '@/components/app/MapHeader'
import { SearchDialog } from '@/components/app/SearchDialog'
import { addToActiveMap, openSearchResult } from '@/graph/search'
import { usePluginInstallNotifications } from '@/components/app/usePluginInstallNotifications'
import { WhatsNewBanner, WhatsNewDialog } from '@/components/app/WhatsNew'
import { compactQuery } from '@/layout'
import { useWhatsNew } from '@/whats-new'
import { hasWebDeepLink, useWebNavigation } from '@/web-navigation'

const CompactShell = lazy(() => import('@/compact/CompactShell'))
const CompactIntro = lazy(() =>
  import('@/compact/CompactIntro').then(({ CompactIntro }) => ({ default: CompactIntro })),
)

export default function App({
  persistence,
  loading,
  renderer,
}: {
  persistence: ReturnType<typeof startAutosave>
  loading: boolean
  renderer: RefObject<ConceptMapHandle | null>
}) {
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale)
  const t = translate(locale)
  const panels = useNessoStore((state) => state.preferences.panels)
  const inspectorWidth = panels.inspectorWidth
  const room = usePanelRoom({ sidebar: panels.explorerWidth, inspector: inspectorWidth })
  const detailsOpen = room.inspector.open
  const [actionsOpen, setActionsOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchScope, setSearchScope] = useState<'all' | 'here'>('all')
  const showSearch = useCallback(
    (scope: 'all' | 'here') => {
      setSearchScope(scope)
      setSearchOpen(true)
    },
    [setSearchOpen, setSearchScope],
  )
  const openSearch = useCallback(() => showSearch('all'), [showSearch])
  const [introOpen, setIntroOpen] = useState(
    () => !import.meta.env.DEV && !hasWebDeepLink() && !host.store.getState().preferences.introSeen,
  )
  const whatsNew = useWhatsNew(loading)
  const updateCheck = useUpdateCheck(window.nessoUpdater)
  const [deleting, setDeleting] = useState<WorkspaceMap | 'complete-graph' | null>(null)
  const [deletingConcepts, setDeletingConcepts] = useState(false)
  const canvas = useRef<HTMLDivElement>(null)
  const notesFocus = useRef<HTMLElement | null>(null)
  const { openHistory } = whatsNew
  const openWhatsNewFromMenu = useCallback(() => {
    const active = document.activeElement
    notesFocus.current = active instanceof HTMLElement && active !== document.body ? active : null
    openHistory()
  }, [openHistory])
  const pluginPanel = usePluginPanel()
  const {
    settingsPage,
    openSettings: openSettingsPage,
    closeSettings,
    missingMap,
    openGraph,
    exploring,
    setExploring,
    visitWorkspace,
  } = useWebNavigation(loading, introOpen, pluginPanel?.contributionId ?? null)
  const showPluginCommands = useCallback(() => {
    closeSettings()
    setActionsOpen(true)
  }, [closeSettings])
  usePluginInstallNotifications(showPluginCommands)
  const compact = useMediaQuery(compactQuery)
  const showSettings = settingsPage !== null && (!compact || !window.nessoPersistence)
  const notesDialog = { notes: whatsNew.openNotes, locale, onClose: whatsNew.close }
  const mapColumn = useRef<HTMLDivElement>(null)
  const workspace = useRef<HTMLDivElement>(null)
  const [sheetCover, setSheetCover] = useState(0)
  const [lastMapId, setLastMapId] = useState<string | null>(null)
  const deleteMap = () => {
    const { workspace } = host.store.getState()
    setDeleting(
      workspace.activeMapId === null
        ? 'complete-graph'
        : (workspace.maps.find((map) => map.id === workspace.activeMapId) ?? null),
    )
  }

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])
  useEffect(() => {
    const query = window.matchMedia(compactQuery)
    const clear = () => {
      if (query.matches) host.store.setSelection([])
    }
    query.addEventListener('change', clear)
    return () => query.removeEventListener('change', clear)
  }, [])
  useAppCommands({
    store: host.store,
    readonly: compact,
    introOpen: introOpen || loading,
    pluginPanel: !!pluginPanel,
    focusRef: canvas,
    openSettings: openSettingsPage,
    openSearch,
    openWhatsNew: openWhatsNewFromMenu,
    openTab: openCanvasTabAt,
    checkUpdates: updateCheck.check,
  })
  const finishIntro = (keepExample: boolean) => {
    activePluginPanel.close()
    completeIntro(host.store, { selectExample: !compact, keepExample })
    setIntroOpen(false)
    requestAnimationFrame(() => canvas.current?.focus())
  }

  return (
    <>
      <SidebarProvider open={room.sidebar.open} onOpenChange={room.sidebar.setOpen}>
        {introOpen &&
          (compact ? (
            <Suspense>
              <CompactIntro onFinish={() => finishIntro(true)} />
            </Suspense>
          ) : (
            <Intro onFinish={finishIntro} />
          ))}
        <div
          className="workspace-boot relative flex min-h-0 flex-1 overflow-hidden"
          style={{ display: introOpen ? 'none' : undefined }}
        >
          {!compact && (
            <AppSidebar
              onNavigate={visitWorkspace}
              onOpenSettings={() => openSettingsPage('general')}
              onOpenSearch={openSearch}
              status={
                window.nessoMcp && (
                  <McpStatusButton bridge={window.nessoMcp} onOpen={() => openSettingsPage('ai')} />
                )
              }
            />
          )}
          <SidebarInset className="relative min-w-0 overflow-hidden">
            <div className="flex min-h-0 flex-1">
              <div
                ref={mapColumn}
                id="canvas"
                className={cn(
                  'relative flex min-h-0 min-w-0 flex-1 flex-col',
                  compact && 'bg-canvas',
                )}
              >
                {compact ? (
                  <Suspense>
                    <CompactShell
                      introOpen={introOpen}
                      exploring={exploring}
                      onExploringChange={setExploring}
                      mapColumn={mapColumn}
                      workspace={workspace}
                      renderer={renderer}
                      canvas={canvas}
                      search={{
                        open: searchOpen,
                        scope: searchScope,
                        setOpen: setSearchOpen,
                        show: showSearch,
                      }}
                      cover={sheetCover}
                      onCover={setSheetCover}
                      lastMapId={lastMapId}
                      onLastMapChange={setLastMapId}
                    />
                  </Suspense>
                ) : (
                  <MapHeader
                    actionsOpen={actionsOpen}
                    onActionsOpenChange={setActionsOpen}
                    onPluginDetails={(id) => openSettingsPage(pluginDetailsPage(id))}
                  />
                )}
                <WhatsNewBanner
                  visible={whatsNew.newNotes.length > 0 && !(compact && exploring)}
                  onOpen={() => {
                    notesFocus.current = null
                    whatsNew.openLatest()
                  }}
                  onDismiss={() => {
                    whatsNew.dismiss()
                    canvas.current?.focus()
                  }}
                />
                <div
                  ref={workspace}
                  className="relative min-h-0 flex-1"
                  inert={compact && exploring}
                >
                  <div
                    className="graph-surface h-full"
                    style={{
                      contentVisibility: pluginPanel ? 'hidden' : undefined,
                      opacity: pluginPanel ? 0 : 1,
                    }}
                    inert={!!pluginPanel}
                  >
                    <GraphWorkspace
                      ref={renderer}
                      store={host.store}
                      readOnly={compact}
                      suspended={!!pluginPanel}
                      bottomInset={sheetCover}
                      floatingControls={compact}
                      showZoomLevel={!compact}
                      onDeleteMap={deleteMap}
                      onConfirmDelete={() => setDeletingConcepts(true)}
                      focusRef={canvas}
                    />
                  </div>
                  <PluginContent panel={pluginPanel} />
                </div>
              </div>
              {!compact && (
                <SidePanel
                  id="inspector-panel"
                  side="right"
                  open={detailsOpen}
                  size={inspectorWidth}
                  minSize={panelLimits.inspectorWidth.min}
                  maxSize="45%"
                  onToggle={() => room.inspector.setOpen(!detailsOpen)}
                  onSizeChange={(inspectorWidth) =>
                    host.store.setPanelSizes({
                      ...host.store.getState().preferences.panels,
                      inspectorWidth,
                    })
                  }
                  toggleLabel={t(detailsOpen ? 'collapseDetails' : 'expandDetails')}
                  resizeLabel={t('resizeInspector')}
                >
                  <Inspector renderer={renderer} />
                </SidePanel>
              )}
            </div>
          </SidebarInset>
        </div>
        <PersistenceBanner persistence={persistence} />
      </SidebarProvider>
      {!showSettings && <ToastsHost />}
      {!compact && (
        <SearchDialog
          store={host.store}
          open={!introOpen && searchOpen}
          scope={searchScope}
          onOpenChange={setSearchOpen}
          focusRef={canvas}
          onSelect={(result) => {
            activePluginPanel.close()
            openSearchResult(host.store, result)
            if (result.kind === 'concept') {
              room.inspector.setOpen(true)
              renderer.current?.focusConcept(result.id)
            } else visitWorkspace()
          }}
          onAdd={(id) => {
            activePluginPanel.close()
            addToActiveMap(host.store, renderer.current, id)
            renderer.current?.focusConcept(id)
          }}
        />
      )}
      {window.nessoUpdater && !showSettings && <UpdateBar updater={window.nessoUpdater} />}
      {!showSettings && (
        <WhatsNewDialog
          {...notesDialog}
          finalFocus={() => {
            const target = notesFocus.current
            return target?.getClientRects().length && !target.matches(':disabled')
              ? target
              : canvas.current
          }}
        />
      )}
      <Dialog.Root
        open={showSettings}
        onOpenChange={(open) => {
          if (!open) closeSettings()
        }}
      >
        {showSettings && (
          <SettingsDialog
            sync={persistence.sync}
            page={settingsPage}
            onPageChange={openSettingsPage}
            whatsNew={
              window.nessoWhatsNew && <WhatsNewDialog {...notesDialog} onOpen={openHistory} />
            }
            update={
              window.nessoUpdater && <AboutUpdate updater={window.nessoUpdater} {...updateCheck} />
            }
            onDiscover={() => {
              if (window.nessoPersistence) activePluginPanel.close()
              closeSettings()
              setIntroOpen(true)
            }}
          />
        )}
      </Dialog.Root>
      <UnavailableMapDialog open={missingMap} onOpenGraph={openGraph} />
      <PluginApprovalDialog bridge={pluginBridge} />
      {window.nessoDataLocation && <DataTransferDialog bridge={window.nessoDataLocation} />}
      <DeleteMapDialog
        target={deleting}
        onClose={() => setDeleting(null)}
        finalFocus={() => canvas.current}
      />
      <DeleteConceptsDialog
        store={host.store}
        open={deletingConcepts}
        onClose={() => setDeletingConcepts(false)}
        finalFocus={() => canvas.current}
      />
    </>
  )
}

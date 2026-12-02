import { lazy, Suspense, useCallback, useRef, useState, useEffect, useLayoutEffect } from 'react'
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
import { Dialog, SidePanel, useMediaQuery } from '@nesso-how/ui'
import { SidebarInset, SidebarProvider } from '@/components/app/SidebarLayout'
import { usePanelRoom } from '@/components/app/panel-room'
import { host, useNessoStore, type startAutosave } from '@/store'
import { resolveInspector } from '@/store/settings'
import { translate } from '@/i18n'
import { chat } from '@/ai'
import { AssistantPanel } from '@/components/app/AssistantPanel'
import { DataTransferDialog } from '@/components/app/LocalDataSettings'
import { Intro } from '@/components/app/Intro'
import { completeIntro } from '@/store/intro'
import { DeleteMapDialog } from '@/components/app/DeleteMapDialog'
import { DeleteConceptsDialog } from '@/components/app/DeleteConceptsDialog'
import { GraphWorkspace } from '@/components/app/GraphWorkspace'
import { useAppCommands } from '@/app-commands'
import { PluginApprovalDialog } from '@/components/app/PluginApprovalDialog'
import { UpdateBar } from '@/components/app/UpdateBar'
import { PluginContent } from '@/components/app/PluginPanel'
import { pluginPanel as activePluginPanel, openCanvasTabAt, usePluginPanel } from '@/plugins'
import { MapHeader } from '@/components/app/MapHeader'
import { SearchDialog } from '@/components/app/SearchDialog'
import { addToActiveMap, openSearchResult } from '@/graph/search'
import { usePluginInstallNotifications } from '@/components/app/usePluginInstallNotifications'
import { WhatsNewBanner, WhatsNewDialog } from '@/components/app/WhatsNew'
import { compactQuery } from '@/layout'
import { useWhatsNew } from '@/whats-new'

import { useShortcutBindings, ShortcutContext } from './shortcut-bindings'

const CompactShell = lazy(() => import('@/compact/CompactShell'))
const CompactIntro = lazy(() =>
  import('@/compact/CompactIntro').then(({ CompactIntro }) => ({ default: CompactIntro })),
)

export default function App({
  persistence,
  loading,
}: {
  persistence: ReturnType<typeof startAutosave>
  loading: boolean
}) {
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale)
  const t = translate(locale)
  const panels = useNessoStore((state) => state.preferences.panels)
  const { width: inspectorWidth, minWidth: inspectorMinWidth } = resolveInspector(panels, !!chat)
  const room = usePanelRoom({ sidebar: panels.explorerWidth, inspector: inspectorWidth })
  const detailsOpen = room.inspector.open
  const relationInput = useRef<HTMLInputElement>(null)
  const [relationFocusRequest, requestRelationFocus] = useState(0)
  useLayoutEffect(() => {
    if (!relationFocusRequest || !detailsOpen) return
    relationInput.current?.focus()
    relationInput.current?.select()
    requestRelationFocus(0)
  }, [detailsOpen, relationFocusRequest])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [actionsOpen, setActionsOpen] = useState(false)
  const showPluginCommands = useCallback(() => {
    setSettingsOpen(false)
    setActionsOpen(true)
  }, [setActionsOpen, setSettingsOpen])
  usePluginInstallNotifications(showPluginCommands)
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
  const [exploring, setExploring] = useState(true)
  const [introOpen, setIntroOpen] = useState(
    () => !import.meta.env.DEV && !host.store.getState().preferences.introSeen,
  )
  const whatsNew = useWhatsNew(loading)
  const [settingsPage, setSettingsPage] = useState('general')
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
  const renderer = useRef<ConceptMapHandle>(null)
  const pluginPanel = usePluginPanel()
  const compact = useMediaQuery(compactQuery)
  const showSettings = !compact && settingsOpen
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
  const openSettingsPage = useCallback(
    (page: string) => {
      setSettingsPage(page)
      setSettingsOpen(true)
    },
    [setSettingsPage, setSettingsOpen],
  )
  const shortcuts = useShortcutBindings()
  useAppCommands({
    bindings: shortcuts.bindings,
    store: host.store,
    readonly: compact,
    introOpen: introOpen || loading,
    pluginPanel: !!pluginPanel,
    focusRef: canvas,
    openSettings: openSettingsPage,
    openSearch,
    openWhatsNew: openWhatsNewFromMenu,
    openTab: openCanvasTabAt,
  })
  const finishIntro = (keepExample: boolean) => {
    completeIntro(host.store, { selectExample: !compact, keepExample })
    setIntroOpen(false)
    requestAnimationFrame(() => canvas.current?.focus())
  }

  return (
    <ShortcutContext.Provider value={shortcuts}>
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
                  <MapHeader actionsOpen={actionsOpen} onActionsOpenChange={setActionsOpen} />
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
                      onInspectRelation={() => {
                        host.store.applyOperations([
                          { kind: 'preferences.inspectorTab', value: 'details' },
                        ])
                        room.inspector.setOpen(true)
                        requestRelationFocus((request) => request + 1)
                      }}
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
                  minSize={inspectorMinWidth}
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
                  {chat ? (
                    <AssistantPanel
                      chat={chat}
                      onClose={() => room.inspector.setOpen(false)}
                      onOpenSettings={() => openSettingsPage('ai')}
                      settingsOpen={settingsOpen}
                      renderer={renderer}
                      relationInputRef={relationInput}
                    />
                  ) : (
                    <Inspector renderer={renderer} relationInputRef={relationInput} />
                  )}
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
            }
          }}
          onAdd={(id) => {
            activePluginPanel.close()
            addToActiveMap(host.store, renderer.current, id)
            renderer.current?.focusConcept(id)
          }}
        />
      )}
      {window.nessoUpdater && <UpdateBar updater={window.nessoUpdater} />}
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
      <Dialog.Root open={showSettings} onOpenChange={setSettingsOpen}>
        {showSettings && (
          <SettingsDialog
            page={settingsPage}
            onPageChange={setSettingsPage}
            whatsNew={
              window.nessoWhatsNew && <WhatsNewDialog {...notesDialog} onOpen={openHistory} />
            }
            onDiscover={() => {
              activePluginPanel.close()
              setSettingsOpen(false)
              setIntroOpen(true)
            }}
          />
        )}
      </Dialog.Root>
      {window.nessoPlugins && <PluginApprovalDialog bridge={window.nessoPlugins} />}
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
    </ShortcutContext.Provider>
  )
}

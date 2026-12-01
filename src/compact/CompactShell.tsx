import { useEffect, useRef, type RefObject } from 'react'
import type { ConceptMapHandle } from '@nesso-how/concept-map'
import { openConcept, openSearchResult } from '@/graph/search'
import { pluginPanel as activePluginPanel, usePluginPanel } from '@/plugins'
import { host, useNessoStore } from '@/store'
import { MapBar, PanelBar } from './CompactNavigation'
import { ConceptSheet } from './ConceptSheet'
import { useMapDetailsSheet } from './map-details'
import { MapDetailsSheet } from './MapDetailsSheet'
import { Explore } from './Explore'
import { useRouteMotion } from './route-motion'
import { CompactSearch } from './search'
import './compact.css'

export default function CompactShell({
  introOpen,
  exploring,
  onExploringChange,
  mapColumn,
  workspace,
  canvas,
  renderer,
  search,
  cover,
  onCover,
  lastMapId,
  onLastMapChange,
}: {
  introOpen: boolean
  exploring: boolean
  onExploringChange: (exploring: boolean) => void
  mapColumn: RefObject<HTMLDivElement | null>
  workspace: RefObject<HTMLDivElement | null>
  canvas: RefObject<HTMLDivElement | null>
  renderer: RefObject<ConceptMapHandle | null>
  search: {
    open: boolean
    scope: 'all' | 'here'
    setOpen: (open: boolean) => void
    show: (scope: 'all' | 'here') => void
  }
  cover: number
  onCover: (height: number) => void
  lastMapId: string | null
  onLastMapChange: (id: string) => void
}) {
  const pluginPanel = usePluginPanel()
  const exploreLayer = useRef<HTMLDivElement>(null)
  useRouteMotion(exploring, exploreLayer, mapColumn)
  const activeMapId = useNessoStore((state) => state.workspace.activeMapId)
  useEffect(() => {
    if (activeMapId !== null) onLastMapChange(activeMapId)
  }, [activeMapId, onLastMapChange])
  const focusedConcept = useNessoStore((state) =>
    state.selected.length === 1 && state.selected[0].kind === 'concept'
      ? state.selected[0].id
      : null,
  )
  const details = useMapDetailsSheet(workspace)
  useEffect(() => {
    if (focusedConcept && cover > 0) renderer.current?.focusConcept(focusedConcept)
  }, [focusedConcept, cover, activeMapId, renderer])

  return (
    <>
      {exploring ? null : pluginPanel ? (
        <PanelBar title={pluginPanel.title} />
      ) : (
        <>
          <MapBar
            onExplore={() => {
              details.close()
              host.store.setSelection([])
              onExploringChange(true)
            }}
            onSearch={() => search.show('here')}
            onDetails={details.show}
          />
          <MapDetailsSheet open={details.open && !introOpen} onClose={details.close} />
        </>
      )}
      {exploring && (
        <div ref={exploreLayer} className="absolute inset-0 z-30">
          <Explore
            lastMapId={activeMapId ?? lastMapId}
            onOpen={() => onExploringChange(false)}
            onSearch={() => search.show('all')}
          />
        </div>
      )}
      {!introOpen && !exploring && <ConceptSheet canvas={workspace} onCover={onCover} />}
      <CompactSearch
        store={host.store}
        open={!introOpen && search.open}
        scope={search.scope}
        onOpenChange={search.setOpen}
        focusRef={canvas}
        onSelect={(result) => {
          activePluginPanel.close()
          if (result.kind === 'concept') {
            openConcept(host.store, result.id)
            renderer.current?.focusConcept(result.id)
          } else openSearchResult(host.store, result)
          onExploringChange(false)
        }}
      />
    </>
  )
}

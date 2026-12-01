import { defaultLocale } from '@nesso-how/i18n'
import { relationKey } from '@nesso-how/schema'
import { BottomSheet, Button, MarkdownInput } from '@nesso-how/ui'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useLayoutEffect, useState, type RefObject } from 'react'
import { useTranslation } from '@/i18n'
import { usePluginPanel } from '@/plugins'
import { host, useNessoStore } from '@/store'
import { openNotesLink } from '@/components/app/notes-link'
import { CanvasIcon } from '@/components/app/CanvasIcon'
import { ConceptSwatch } from '@/components/app/ConceptSwatch'
import { conceptConnections } from '@/graph/connections'
import { conceptHomes } from '@/graph/search'
import { ConnectionArrow, RelationPhrase } from '@/components/app/RelationPhrase'
import { useConceptTrail } from '@/components/app/concept-trail'

export function ConceptSheet({
  canvas,
  onCover,
}: {
  canvas: RefObject<HTMLElement | null>
  onCover: (height: number) => void
}) {
  const t = useTranslation()
  const selected = useNessoStore((state) => state.selected)
  const graph = useNessoStore((state) => state.mapGraph)
  const pluginPanel = usePluginPanel()
  const item = selected.length === 1 && selected[0].kind === 'concept' ? selected[0] : undefined
  const concept = item && graph.concepts.find(({ id }) => id === item.id)
  const [shown, setShown] = useState(concept)
  if (concept && concept !== shown) setShown(concept)
  const open = !!concept && !pluginPanel
  const activeMapId = useNessoStore((state) => state.workspace.activeMapId)
  const trail = useConceptTrail(concept?.id, activeMapId)
  const previous = graph.concepts.find(({ id }) => id === trail.previous)
  const [visible, setVisible] = useState(0)

  useLayoutEffect(() => {
    const element = canvas.current
    if (!open || !visible || !element) {
      onCover(0)
      return
    }
    const measure = () => {
      const bounds = element.getBoundingClientRect()
      onCover(Math.min(bounds.height, Math.max(0, visible - (window.innerHeight - bounds.bottom))))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => {
      observer.disconnect()
      onCover(0)
    }
  }, [open, visible, canvas, onCover])

  const select = (id: string) => host.store.setSelection([{ kind: 'concept', id }])
  const follow = (id: string) => {
    trail.follow(id)
    select(id)
  }
  const back = () => {
    const id = trail.back()
    if (id === undefined) return
    select(id)
  }
  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) host.store.setSelection([])
      }}
      onVisibleHeightChange={setVisible}
      closeLabel={t('close')}
      expandLabel={t('expandSheet')}
      collapseLabel={t('collapseSheet')}
      leading={previous && <BackButton label={previous.label} onClick={back} />}
      title={shown?.label}
    >
      {shown && (
        <div key={shown.id} ref={scrollToTop} className="concept-sheet-page flex flex-col gap-6">
          <SheetMaps conceptId={shown.id} canvas={canvas} />
          {shown.notes && <SheetNotes notes={shown.notes} />}
          <SheetConnections conceptId={shown.id} onFollow={follow} />
        </div>
      )}
    </BottomSheet>
  )
}

function scrollToTop(page: HTMLElement | null) {
  page?.closest('.nesso-scroll')?.scrollTo({ top: 0 })
}

function SheetMaps({
  conceptId,
  canvas,
}: {
  conceptId: string
  canvas: RefObject<HTMLElement | null>
}) {
  const maps = useNessoStore((state) => state.workspace.maps)
  const activeMapId = useNessoStore((state) => state.workspace.activeMapId)
  const containing = conceptHomes(maps, conceptId).homes
  if (containing.length === 0) return null
  return (
    <div className="-mt-1 flex flex-wrap gap-1.5">
      {containing.map((map) => (
        <button
          key={map.id}
          type="button"
          aria-current={map.id === activeMapId ? 'page' : undefined}
          className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full bg-sidebar px-2.5 text-[13px] text-foreground active:bg-pressed aria-[current]:pointer-events-none"
          onClick={() => {
            host.store.applyOperations([
              { kind: 'map.activate', id: map.id },
              { kind: 'selection.set', value: [{ kind: 'concept', id: conceptId }] },
            ])
            canvas.current?.animate([{ opacity: 0 }, { opacity: 1 }], {
              duration: 250,
              easing: 'ease-out',
            })
          }}
        >
          <CanvasIcon map className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{map.name}</span>
        </button>
      ))}
    </div>
  )
}

export function SheetNotes({ notes }: { notes: string }) {
  const t = useTranslation()
  return (
    <MarkdownInput
      aria-label={t('notes')}
      className="concept-sheet-notes min-h-0 overflow-visible border-0 bg-transparent p-0"
      value={notes}
      onChange={() => {}}
      readOnly
      tasks
      history={false}
      onOpenLink={(url) => openNotesLink(url, t('notesLinkOpenFailed'))}
    />
  )
}

function SheetConnections({
  conceptId,
  onFollow,
}: {
  conceptId: string
  onFollow: (id: string) => void
}) {
  const t = useTranslation()
  const graph = useNessoStore((state) => state.mapGraph)
  const vocabs = useNessoStore((state) => state.vocabs)
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale)
  const connections = conceptConnections(graph, conceptId, vocabs, locale)
  const list = (
    <ul className="explore-group">
      {connections.map(({ relation, outgoing, otherId, label, color, type }) => (
        <li key={relationKey(relation)}>
          <button
            type="button"
            className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left active:bg-muted"
            onClick={() => onFollow(otherId)}
          >
            <ConnectionArrow
              outgoing={outgoing}
              label={t(outgoing ? 'outgoingRelation' : 'incomingRelation')}
              className="-mr-1 size-4"
            />
            <ConceptSwatch color={color} />
            <span className="min-w-0 flex-1 text-base leading-[22px] break-words">
              <RelationPhrase outgoing={outgoing} type={type} label={label} />
            </span>
            <ChevronRight
              aria-hidden="true"
              className="size-[18px] shrink-0 text-muted-foreground"
            />
          </button>
        </li>
      ))}
    </ul>
  )
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="explore-heading">{t('connectionsInMap')}</h2>
      {connections.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noConnectionsInMap')}</p>
      ) : (
        list
      )}
    </section>
  )
}

function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
  const t = useTranslation()
  return (
    <Button
      variant="ghost"
      className="min-h-11 max-w-full gap-1 pr-2.5 pl-1.5 text-base"
      aria-label={t('backTo', { name: label })}
      onClick={onClick}
    >
      <ChevronLeft className="size-5" />
      <span className="truncate">{label}</span>
    </Button>
  )
}

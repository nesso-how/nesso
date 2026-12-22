import {
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type RefObject,
} from 'react'
import { Button, Combobox, ComboboxItem, Dialog, DialogPopup, Kbd } from '@nesso-how/ui'
import { matchesShortcut, type WorkspaceMap } from '@nesso-how/core'
import { CornerDownLeft, Plus, Search, Workflow, X } from 'lucide-react'
import { useNessoStore } from '@/store'
import { useTranslation } from '@/i18n'
import { noteExcerpt, searchGraph, type SearchResult } from '@/graph/search'
import type { HostStore } from '@/store/types'
import { ConceptSwatch } from './ConceptSwatch'

type SearchFilter = 'all' | 'here' | SearchResult['kind']

export type SearchResultProps = {
  result: SearchResult
  excerpt?: ReactNode
  highlight: (label: string) => ReactNode
  onAdd?: () => void
}

export type SearchLook = {
  readonly classes: Readonly<
    Record<
      | 'popup'
      | 'bar'
      | 'field'
      | 'icon'
      | 'input'
      | 'filters'
      | 'chips'
      | 'chip'
      | 'status'
      | 'list'
      | 'label'
      | 'group',
      string
    >
  >
  readonly order: readonly SearchResult['kind'][]
  readonly filterKinds: (scope: 'all' | 'here', inMap: boolean) => readonly SearchFilter[]
  readonly counts?: boolean
  readonly clearable?: boolean
  readonly expand?: (results: SearchResult[], maps: readonly WorkspaceMap[]) => SearchResult[]
  readonly Result: ComponentType<SearchResultProps>
  readonly End: ComponentType
  readonly Empty: ComponentType<{ query: string; onClear: () => void }>
  readonly Footer?: ComponentType<{ inMap: boolean }>
}

function DesktopResult({ result, excerpt, highlight, onAdd }: SearchResultProps) {
  const t = useTranslation()
  return (
    <ComboboxItem value={result} className="group flex min-h-11 items-center gap-3 px-3 py-2.5">
      <span className="flex w-5 shrink-0 justify-center text-muted-foreground">
        {result.kind === 'map' ? (
          <Workflow className="size-4" />
        ) : (
          <ConceptSwatch color={result.color} />
        )}
      </span>
      <span className="min-w-0 flex-1 text-[13px] leading-[18px]">
        <span className="block truncate">{highlight(result.label || t('concept'))}</span>
        {excerpt && <span className="block truncate text-muted-foreground">{excerpt}</span>}
      </span>
      {result.kind === 'map' && (
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
          {t('conceptCount', { count: result.count })}
        </span>
      )}
      {onAdd && (
        <Button
          variant="ghost"
          size="sm"
          tabIndex={-1}
          className="h-6 shrink-0 gap-1 px-1.5 text-[11px] text-muted-foreground opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100"
          onClick={(event) => {
            event.stopPropagation()
            onAdd()
          }}
        >
          <Plus className="size-3" />
          {t('addToMap')}
        </Button>
      )}
      <CornerDownLeft className="size-3.5 shrink-0 text-muted-foreground opacity-0 group-data-highlighted:opacity-100" />
    </ComboboxItem>
  )
}

function DesktopEnd() {
  const t = useTranslation()
  return (
    <Dialog.Close render={<Button variant="ghost" size="icon-sm" aria-label={t('close')} />}>
      <Kbd className="h-5 min-w-0 px-1 text-[9px]">Esc</Kbd>
    </Dialog.Close>
  )
}

function DesktopEmpty({ query, onClear }: { query: string; onClear: () => void }) {
  const t = useTranslation()
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <Search className="mb-2 size-6 text-muted-foreground" />
      <p className="max-w-full text-sm wrap-anywhere">{t('searchNoResults', { query })}</p>
      <p className="text-xs text-muted-foreground">{t('searchTryAgain')}</p>
      <Button variant="outline" className="mt-2 text-xs" onClick={onClear}>
        {t('searchClear')}
      </Button>
    </div>
  )
}

function DesktopFooter({ inMap }: { inMap: boolean }) {
  const t = useTranslation()
  return (
    <footer className="flex shrink-0 items-center gap-4 border-t px-5 py-3 text-[10px] text-muted-foreground [&_kbd]:h-[17px] [&_kbd]:min-w-4 [&_kbd]:px-1 [&_kbd]:text-[10px]">
      <span className="flex items-center gap-1">
        <Kbd>↑</Kbd>
        <Kbd>↓</Kbd>
        {t('searchNavigate')}
      </span>
      <span className="flex items-center gap-1">
        <Kbd>↵</Kbd>
        {t('searchOpen')}
      </span>
      {inMap && (
        <span className="flex items-center gap-1">
          <Kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'}</Kbd>
          <Kbd>↵</Kbd>
          {t('searchAdd')}
        </span>
      )}
    </footer>
  )
}

const regularLook: SearchLook = {
  classes: {
    popup:
      'search-popup flex max-h-[min(580px,calc(100dvh-64px))] w-[min(580px,calc(100vw-32px))] flex-col overflow-hidden p-0',
    bar: 'flex min-h-16 shrink-0 items-center gap-3 border-b px-5',
    field: 'contents',
    icon: 'size-[19px] shrink-0 text-muted-foreground',
    input:
      'min-w-0 flex-1 bg-transparent py-5 text-[15px] outline-none placeholder:text-muted-foreground',
    filters: 'flex shrink-0 items-center justify-between gap-3 px-4 pt-3 pb-1.5',
    chips: 'flex gap-1',
    chip: 'px-2.5 text-[11px] aria-pressed:bg-pressed',
    status: 'text-[11px] text-muted-foreground',
    list: 'nesso-scroll min-h-0 overflow-y-auto px-2 pb-3',
    label: 'px-3 pt-3 pb-1.5 text-xs text-muted-foreground',
    group: 'contents',
  },
  order: ['map', 'concept'],
  filterKinds: (_, inMap) =>
    inMap ? ['all', 'here', 'map', 'concept'] : ['all', 'map', 'concept'],
  Result: DesktopResult,
  End: DesktopEnd,
  Empty: DesktopEmpty,
  Footer: DesktopFooter,
}

const filterLabels = {
  all: 'searchAll',
  here: 'searchInThisMap',
  map: 'maps',
  concept: 'concepts',
} as const

export function SearchDialog({
  store,
  open,
  scope = 'all',
  onOpenChange,
  onSelect,
  onAdd,
  focusRef,
  look = regularLook,
}: {
  store: HostStore
  open: boolean
  scope?: 'all' | 'here'
  onOpenChange: (open: boolean) => void
  onSelect: (result: SearchResult) => void
  onAdd?: (id: string) => void
  focusRef: RefObject<HTMLElement | null>
  look?: SearchLook
}) {
  const t = useTranslation(store)
  const graph = useNessoStore((state) => state.graph, store)
  const maps = useNessoStore((state) => state.workspace.maps, store)
  const activeMapId = useNessoStore((state) => state.workspace.activeMapId, store)
  const [query, setQuery] = useState('')
  const { classes, Result, End, Empty, Footer } = look
  const [filter, setFilter] = useState<SearchFilter>(scope)
  const [opened, setOpened] = useState(open)
  if (opened !== open) {
    setOpened(open)
    if (open) setFilter(scope)
  }
  const input = useRef<HTMLInputElement>(null)
  const navigating = useRef(false)
  const highlighted = useRef<SearchResult | undefined>(undefined)
  const graphLabel = t('completeGraph')
  const members = useMemo(
    () => new Set(maps.find(({ id }) => id === activeMapId)?.members.map(({ id }) => id)),
    [maps, activeMapId],
  )
  const outside = (result?: SearchResult) =>
    !!onAdd && activeMapId !== null && result?.kind === 'concept' && !members.has(result.id)
  const filters = look.filterKinds(scope, activeMapId !== null)
  const current = filters.includes(filter) ? filter : 'all'
  const suggestHere = current === 'here' && !query.trim()
  const found = useMemo(() => {
    if (!open) return []
    const source = suggestHere
      ? { ...graph, concepts: graph.concepts.filter(({ id }) => members.has(id)) }
      : graph
    const results = searchGraph(source, maps, query, graphLabel, activeMapId)
    return look.expand && query.trim() ? look.expand(results, maps) : results
  }, [open, graph, maps, query, graphLabel, activeMapId, look, suggestHere, members])
  const matches = (kind: SearchFilter) => (result: SearchResult) =>
    kind === 'here'
      ? result.kind === 'concept' && members.has(result.id)
      : kind === 'all' || result.kind === kind
  const results = found.filter(matches(current))
  const choose = (result: SearchResult, add: boolean) => {
    navigating.current = true
    if (add && result.kind === 'concept') onAdd?.(result.id)
    else onSelect(result)
    onOpenChange(false)
  }
  const placeholder = t('searchPlaceholder')
  const groups = look.order
    .map((kind) => ({ kind, items: results.filter((result) => result.kind === kind) }))
    .filter((group) => group.items.length > 0)
  const highlight = (label: string) => {
    const text = query.trim()
    const index = label.toLowerCase().indexOf(text.toLowerCase())
    if (!text || index < 0) return label
    return (
      <>
        {label.slice(0, index)}
        <strong className="font-semibold">{label.slice(index, index + text.length)}</strong>
        {label.slice(index + text.length)}
      </>
    )
  }

  const clear = () => {
    setQuery('')
    input.current?.focus()
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Combobox.Root<SearchResult>
        inline
        open={open}
        onOpenChange={onOpenChange}
        items={groups}
        filter={null}
        autoHighlight
        value={null}
        itemToStringLabel={(result) => result.label}
        inputValue={query}
        onInputValueChange={(value, details) => {
          if (details.reason === 'input-change') setQuery(value)
        }}
        onItemHighlighted={(result) => {
          highlighted.current = result
        }}
        onValueChange={(result) => {
          if (result) choose(result, false)
        }}
      >
        <DialogPopup
          className={classes.popup}
          initialFocus={() => {
            navigating.current = false
            input.current?.select()
            return input.current
          }}
          finalFocus={() => (navigating.current ? focusRef.current : undefined)}
        >
          <Dialog.Title className="sr-only">{placeholder}</Dialog.Title>
          <Dialog.Description className="sr-only">{t('searchScope')}</Dialog.Description>
          <div className={classes.bar}>
            <div className={classes.field}>
              <Search className={classes.icon} />
              <Combobox.Input
                ref={input}
                aria-label={placeholder}
                placeholder={placeholder}
                className={classes.input}
                onKeyDown={(event) => {
                  if (
                    !event.nativeEvent.isComposing &&
                    (event.metaKey || event.ctrlKey) &&
                    event.key === 'Enter' &&
                    outside(highlighted.current)
                  ) {
                    event.preventDefault()
                    event.preventBaseUIHandler()
                    choose(highlighted.current!, true)
                    return
                  }
                  if (
                    !event.nativeEvent.isComposing &&
                    matchesShortcut(
                      event.nativeEvent,
                      store.getState().preferences.shortcuts,
                      'search',
                    )
                  ) {
                    event.preventDefault()
                    event.currentTarget.select()
                  }
                }}
              />
              {look.clearable && query && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="-mr-1.5 text-muted-foreground"
                  aria-label={t('searchClear')}
                  onClick={clear}
                >
                  <X />
                </Button>
              )}
            </div>
            <End />
          </div>
          <div className={classes.filters}>
            <div className={classes.chips} role="group" aria-label={t('search')}>
              {filters.map((kind) => (
                <Button
                  key={kind}
                  variant="ghost"
                  size="sm"
                  className={classes.chip}
                  aria-pressed={current === kind}
                  onClick={() => {
                    setFilter(kind)
                    input.current?.focus()
                  }}
                >
                  {t(filterLabels[kind])}
                  {look.counts && kind !== 'all' && query.trim()
                    ? ` · ${found.filter(matches(kind)).length}`
                    : ''}
                </Button>
              ))}
            </div>
            <span role="status" className={classes.status}>
              {query.trim()
                ? t('searchResultCount', { count: results.length })
                : t('searchSuggested')}
            </span>
          </div>
          <Combobox.List className={classes.list} aria-label={t('searchResults')}>
            {(group: (typeof groups)[number]) => (
              <Combobox.Group key={group.kind} items={group.items}>
                <Combobox.GroupLabel className={classes.label}>
                  {t(group.kind === 'map' ? 'maps' : 'concepts')}
                </Combobox.GroupLabel>
                <div className={classes.group}>
                  <Combobox.Collection>
                    {(result: SearchResult) => {
                      const excerpt = noteExcerpt(result.label, result.notes, query)
                      return (
                        <Result
                          key={`${result.kind}:${result.id}`}
                          result={result}
                          excerpt={excerpt && highlight(excerpt)}
                          highlight={highlight}
                          onAdd={outside(result) ? () => choose(result, true) : undefined}
                        />
                      )
                    }}
                  </Combobox.Collection>
                </div>
              </Combobox.Group>
            )}
          </Combobox.List>
          {results.length === 0 && <Empty query={query.trim()} onClear={clear} />}
          {Footer && <Footer inMap={activeMapId !== null} />}
        </DialogPopup>
      </Combobox.Root>
    </Dialog.Root>
  )
}

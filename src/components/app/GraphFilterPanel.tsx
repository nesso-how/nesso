import type { GraphFilterTerm, WorkspaceMap } from '@nesso-how/core'
import { IconButton } from '@nesso-how/ui'
import { cn } from 'cn'
import { Check, ChevronDown, Eye, EyeOff } from 'lucide-react'
import { useEffect } from 'react'
import { useNessoStore } from '@/store'
import { filterTerms, graphOverlay, termState, toggleTerm } from '@/store/graph-filter'
import type { HostStore } from '@/store/types'
import { useTranslation } from '@/i18n'
import { mapSections } from './map-sections'

const setTerms = (store: HostStore, terms: readonly GraphFilterTerm[]) =>
  store.applyOperations([{ kind: 'graph-filter.set', terms }])

function HideButton({
  store,
  name,
  hidden,
  onClick,
}: {
  store: HostStore
  name: string
  hidden: boolean
  onClick: () => void
}) {
  const t = useTranslation(store)
  const label = t(hidden ? 'graphFilterShow' : 'graphFilterHide', { name })
  return (
    <IconButton
      className={cn(
        'size-5 [&_svg]:size-3.5',
        !hidden &&
          'opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 pointer-coarse:opacity-100',
      )}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {hidden ? <EyeOff /> : <Eye />}
    </IconButton>
  )
}

function FilterRow({
  store,
  term: { kind, id },
  name,
  count,
  color,
  hiddenByGroup = false,
  pointed = false,
  className,
}: {
  store: HostStore
  term: Omit<GraphFilterTerm, 'exclude'>
  name: string
  count?: number
  color?: string
  hiddenByGroup?: boolean
  /** The concept under the pointer in the graph belongs here. */
  pointed?: boolean
  className?: string
}) {
  const t = useTranslation(store)
  const terms = useNessoStore((state) => filterTerms(state.workspace), store)
  const state = termState(terms, kind, id)
  const hidden = state === 'exclude'
  const highlight = (on: boolean) =>
    ({ kind: 'graph-filter.highlight', term: on ? { kind, id } : null }) as const
  // A row can vanish under the pointer, for example once its last term is cleared.
  useEffect(
    () => () => {
      const current = store.getState().graphHighlight
      if (current?.kind === kind && current.id === id)
        store.applyOperations([{ kind: 'graph-filter.highlight', term: null }])
    },
    [store, kind, id],
  )
  const preview = (on: boolean) => () =>
    (!on || !(hidden || hiddenByGroup)) && store.applyOperations([highlight(on)])
  const toggle = (exclude: boolean) =>
    store.applyOperations([
      { kind: 'graph-filter.set', terms: toggleTerm(terms, { kind, id, exclude }) },
      highlight(!hiddenByGroup && (!exclude || hidden)),
    ])
  return (
    <div
      className={cn(
        'group flex min-h-6 min-w-0 flex-1 items-center rounded-sm text-xs hover:bg-accent hover:text-foreground has-[:focus-visible]:bg-accent',
        className,
        pointed && 'bg-accent text-foreground',
      )}
      data-state={state}
      onPointerEnter={preview(true)}
      onPointerLeave={preview(false)}
      onFocus={preview(true)}
      onBlur={preview(false)}
    >
      <button
        type="button"
        title={t('graphFilterToggle', { name })}
        aria-label={[
          name,
          state && t(hidden ? 'graphFilterHidden' : 'graphFilterIncluded'),
          count !== undefined && t('conceptCount', { count }),
        ]
          .filter(Boolean)
          .join(', ')}
        className="flex min-h-6 min-w-0 flex-1 items-center gap-1.5 px-1 text-left outline-none"
        onClick={() => toggle(false)}
      >
        <span
          className={cn(
            'min-w-0 flex-1 break-words',
            (hidden || hiddenByGroup) && 'text-muted-foreground opacity-60',
          )}
        >
          {name}
        </span>
        {color && <span className="size-2 shrink-0 rounded-full" style={{ background: color }} />}
        {state === 'include' && <Check className="size-3.5 shrink-0 text-foreground" />}
      </button>
      <HideButton store={store} name={name} hidden={hidden} onClick={() => toggle(true)} />
    </div>
  )
}

type Group = { id: string | null; name: string; maps: readonly WorkspaceMap[] }

function FilterGroup({
  store,
  group: { id, name, maps },
  controls,
  colors,
  pointed,
}: {
  store: HostStore
  group: Group
  controls: string
  colors: ReadonlyMap<string, string>
  pointed: ReadonlySet<string>
}) {
  const t = useTranslation(store)
  const open = useNessoStore(
    (state) => !state.workspace.collapsedFilterGroupIds?.includes(id),
    store,
  )
  const hidden = useNessoStore(
    (state) => termState(filterTerms(state.workspace), 'group', id) === 'exclude',
    store,
  )
  const expandable = id !== null || maps.length > 0
  return (
    <li>
      <div className="flex items-center gap-1">
        {expandable && (
          <IconButton
            className="size-4"
            aria-expanded={open}
            aria-controls={controls}
            aria-label={name}
            onClick={() =>
              store.applyOperations([{ kind: 'graph-filter.setGroupOpen', id, open: !open }])
            }
          >
            <ChevronDown className={open ? '' : '-rotate-90'} />
          </IconButton>
        )}
        <FilterRow
          store={store}
          term={{ kind: 'group', id }}
          name={name}
          pointed={!open && maps.some((map) => pointed.has(map.id))}
          className={cn('text-muted-foreground', !expandable && 'pl-5')}
        />
      </div>
      {expandable && (
        <ul id={controls} hidden={!open} className="space-y-0.5 pl-5">
          {!maps.length && (
            <li className="pl-1 text-xs text-muted-foreground">{t('noMapsInGroup')}</li>
          )}
          {maps.map((item) => (
            <li key={item.id}>
              <FilterRow
                store={store}
                term={{ kind: 'map', id: item.id }}
                name={item.name}
                count={item.members.length}
                color={colors.get(item.id)}
                hiddenByGroup={hidden}
                pointed={pointed.has(item.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

export function GraphFilterPanel({ store }: { store: HostStore }) {
  const t = useTranslation(store)
  const workspace = useNessoStore((state) => state.workspace, store)
  const terms = filterTerms(workspace)
  const overlay = useNessoStore(graphOverlay, store)
  const hoveredId = useNessoStore((state) => state.hoveredConceptId, store)
  const pointed = new Set(
    hoveredId === null
      ? []
      : workspace.maps.flatMap((map) =>
          map.members.some((member) => member.id === hoveredId) ? [map.id] : [],
        ),
  )
  const unmapped = overlay.unmapped.size
  const { outlines } = overlay
  const colors = new Map(outlines.map(({ id, color }) => [id, color]))
  const sections = mapSections(workspace, workspace.maps)
  const groups: Group[] = [
    ...sections.groups,
    ...(sections.ungrouped.length || termState(terms, 'group', null)
      ? [{ id: null, name: t('ungroupedMaps'), maps: sections.ungrouped }]
      : []),
  ]

  return (
    <section aria-labelledby="graph-filter-heading" className="flex flex-col gap-1">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 id="graph-filter-heading" className="text-xs font-medium">
          {t('maps')}
        </h3>
        {terms.length > 0 && (
          <button
            type="button"
            className="min-h-6 rounded-sm px-1.5 text-xs hover:bg-accent"
            onClick={() => setTerms(store, [])}
          >
            {t('graphFilterClear')}
          </button>
        )}
      </div>
      <ul className="space-y-0.5">
        {groups.map((group, index) => (
          <FilterGroup
            key={group.id ?? ''}
            store={store}
            group={group}
            controls={`graph-filter-group-${index}`}
            colors={colors}
            pointed={pointed}
          />
        ))}
        {(unmapped > 0 || termState(terms, 'map', null)) && (
          <li>
            <FilterRow
              store={store}
              term={{ kind: 'map', id: null }}
              name={t('unmappedConcepts')}
              count={unmapped}
              pointed={hoveredId !== null && overlay.unmapped.has(hoveredId)}
              className="pl-5 text-muted-foreground"
            />
          </li>
        )}
      </ul>
    </section>
  )
}

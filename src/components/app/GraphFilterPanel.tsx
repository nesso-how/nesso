import type { GraphFilterTerm, WorkspaceMap } from '@nesso-how/core'
import { IconButton } from '@nesso-how/ui'
import { cn } from 'cn'
import { Check, ChevronDown, CircleSlash } from 'lucide-react'
import { useNessoStore } from '@/store'
import { cycleTerm, filterTerms, graphOverlay, termState } from '@/store/graph-filter'
import type { HostStore } from '@/store/types'
import { useTranslation } from '@/i18n'
import { mapSections } from './map-sections'

const setTerms = (store: HostStore, terms: readonly GraphFilterTerm[]) =>
  store.applyOperations([{ kind: 'graph-filter.set', terms }])

function FilterRow({
  store,
  term: { kind, id },
  name,
  count,
  color,
  className,
}: {
  store: HostStore
  term: Omit<GraphFilterTerm, 'exclude'>
  name: string
  count?: number
  color?: string
  className?: string
}) {
  const t = useTranslation(store)
  const terms = useNessoStore((state) => filterTerms(state.workspace), store)
  const state = termState(terms, kind, id)
  const highlight = (mapId: string | null) =>
    kind === 'map' && id !== null
      ? () => store.applyOperations([{ kind: 'graph-filter.highlight', mapId }])
      : undefined
  return (
    <button
      type="button"
      title={t('graphFilterToggle', { name })}
      aria-label={[
        name,
        state && t(state === 'include' ? 'graphFilterIncluded' : 'graphFilterExcluded'),
        count !== undefined && t('conceptCount', { count }),
      ]
        .filter(Boolean)
        .join(', ')}
      className={cn(
        'flex min-h-6 w-full min-w-0 items-center gap-1.5 rounded-sm px-1 text-left text-xs hover:bg-accent hover:text-foreground data-[state=exclude]:text-muted-foreground',
        className,
      )}
      data-state={state}
      onClick={() => setTerms(store, cycleTerm(terms, kind, id))}
      onPointerEnter={highlight(id)}
      onPointerLeave={highlight(null)}
      onFocus={highlight(id)}
      onBlur={highlight(null)}
    >
      <span className="min-w-0 flex-1 break-words in-data-[state=exclude]:line-through">
        {name}
      </span>
      {color && <span className="size-2 shrink-0 rounded-full" style={{ background: color }} />}
      <span className="flex size-3.5 shrink-0 items-center [&_svg]:size-3.5">
        {state === 'include' && <Check className="text-foreground" />}
        {state === 'exclude' && <CircleSlash className="text-muted-foreground" />}
      </span>
    </button>
  )
}

type Group = { id: string | null; name: string; maps: readonly WorkspaceMap[] }

function FilterGroup({
  store,
  group: { id, name, maps },
  controls,
  colors,
}: {
  store: HostStore
  group: Group
  controls: string
  colors: ReadonlyMap<string, string>
}) {
  const t = useTranslation(store)
  const open = useNessoStore(
    (state) => id === null || !state.workspace.collapsedFilterGroupIds?.includes(id),
    store,
  )
  return (
    <li>
      <div className="flex items-center gap-1">
        {id !== null && (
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
          className={cn('text-muted-foreground', id === null && 'pl-5')}
        />
      </div>
      {(id !== null || maps.length > 0) && (
        <ul id={controls} hidden={!open} className="space-y-0.5 pl-4">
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
          />
        ))}
        {(unmapped > 0 || termState(terms, 'map', null)) && (
          <li>
            <FilterRow
              store={store}
              term={{ kind: 'map', id: null }}
              name={t('unmappedConcepts')}
              count={unmapped}
              className="pl-5"
            />
          </li>
        )}
      </ul>
    </section>
  )
}

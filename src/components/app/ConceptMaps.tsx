import { Combobox, ComboboxItem, ComboboxPopup, IconButton, Input } from '@nesso-how/ui'
import { Plus } from 'lucide-react'
import { CanvasIcon } from './CanvasIcon'
import type { WorkspaceMap } from '@nesso-how/core'
import type { ConceptMapHandle } from '@nesso-how/concept-map'
import { useRef, useState, type RefObject } from 'react'
import { nessoStore, useNessoStore } from '@/store'
import type { HostStore } from '@/store/types'
import { maxMapNameLength } from '@/store/settings'
import { useTranslation } from '@/i18n'
import { mapSections } from './map-sections'

type Option = { readonly id: string; readonly name: string; readonly create?: true }

export function ConceptMaps({
  store = nessoStore,
  conceptIds,
  readonly = false,
  renderer,
}: {
  store?: HostStore
  conceptIds: readonly string[]
  readonly?: boolean
  renderer?: RefObject<ConceptMapHandle | null>
}) {
  const t = useTranslation(store)
  const workspace = useNessoStore((state) => state.workspace, store)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const row = useRef<HTMLDivElement>(null)
  const coverage = (map: WorkspaceMap) =>
    conceptIds.filter((id) => map.members.some((member) => member.id === id)).length
  const listed = workspace.maps.filter((map) => coverage(map) > 0)
  const others = workspace.maps.filter((map) => coverage(map) === 0)
  const name = query.trim()
  const { pinned, groups, ungrouped } = mapSections(workspace, others)
  const options: { id: string; label?: string; items: readonly Option[] }[] = [
    { id: 'pinned', label: t('pinnedMaps'), items: pinned.map(({ id, name }) => ({ id, name })) },
    ...groups.map((group) => ({ id: `group:${group.id}`, label: group.name, items: group.maps })),
    { id: 'ungrouped', label: t(groups.length ? 'ungroupedMaps' : 'maps'), items: ungrouped },
    {
      id: 'create',
      items:
        name && !workspace.maps.some((map) => map.name === name)
          ? [{ id: '', name, create: true as const }]
          : [],
    },
  ].filter((group) => group.items.length > 0)
  const focus = () => {
    if (conceptIds.length === 1) renderer?.current?.focusConcept(conceptIds[0])
  }
  const addTo = (mapId: string) =>
    store.applyOperations([
      ...conceptIds.map((conceptId) => ({
        kind: 'map.membership' as const,
        mapId,
        conceptId,
        included: true,
      })),
      { kind: 'map.activate', id: mapId },
    ])

  return (
    <div ref={row} className="mt-1 flex flex-wrap gap-1.5">
      {listed.map((map) => {
        const count = coverage(map)
        return (
          <span
            key={map.id}
            className="inline-flex h-6 max-w-full items-center rounded-full bg-sidebar has-[[aria-current]]:bg-accent"
          >
            <button
              type="button"
              className="inline-flex h-full min-w-0 items-center gap-1 rounded-full px-2 text-xs hover:bg-accent aria-[current]:font-medium"
              onClick={() => {
                store.setMap(map.id)
                focus()
              }}
              aria-current={map.id === workspace.activeMapId ? 'page' : undefined}
            >
              <CanvasIcon map className="size-3 shrink-0 text-muted-foreground" />
              <span className="truncate">{map.name}</span>
              {conceptIds.length > 1 && (
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {count}/{conceptIds.length}
                </span>
              )}
            </button>
            {count < conceptIds.length && (
              <IconButton
                disabled={readonly}
                className="-ml-1 size-6 rounded-full"
                aria-label={t('addSelectionToMap', { name: map.name })}
                onClick={() => addTo(map.id)}
              >
                <Plus />
              </IconButton>
            )}
          </span>
        )
      })}
      <Combobox.Root<Option>
        disabled={readonly}
        items={options}
        itemToStringLabel={(option) => option.name}
        value={null}
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (next) setQuery('')
        }}
        inputValue={query}
        onInputValueChange={(next, details) => {
          if (details.reason !== 'item-press') setQuery(next)
        }}
        onValueChange={(option) => {
          if (!option) return
          if (option.create) store.createMap(option.name, conceptIds)
          else addTo(option.id)
          focus()
          setOpen(false)
        }}
      >
        <Combobox.Trigger
          ref={trigger}
          aria-label={t('otherMaps')}
          render={
            <button
              type="button"
              className="inline-flex h-6 items-center gap-1 rounded-full border border-dashed border-border px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
            />
          }
        >
          <Plus aria-hidden="true" className="size-3" />
          {t('otherMaps')}
          {others.length > 0 && <span className="text-[11px] tabular-nums">{others.length}</span>}
        </Combobox.Trigger>
        <ComboboxPopup anchor={row} aria-label={t('otherMaps')} finalFocus={trigger}>
          <div className="p-1">
            <Combobox.Input
              aria-label={t('findMap')}
              placeholder={t('findOrCreateMap')}
              maxLength={maxMapNameLength}
              render={<Input className="h-8 text-xs" />}
            />
          </div>
          <Combobox.List className="nesso-scroll max-h-60 overflow-y-auto">
            {(group: (typeof options)[number]) => (
              <Combobox.Group key={group.id} items={group.items}>
                {group.label && (
                  <Combobox.GroupLabel className="px-2.5 pt-2 pb-1 text-xs leading-4 break-words text-muted-foreground">
                    {group.label}
                  </Combobox.GroupLabel>
                )}
                <Combobox.Collection>
                  {(option: Option) => (
                    <ComboboxItem
                      key={option.id || 'create'}
                      value={option}
                      className={`break-words ${option.create ? 'flex items-center gap-2 [&_svg]:size-3.5' : ''}`}
                    >
                      {option.create ? (
                        <>
                          <Plus />
                          {t('newMapNamed', { name: option.name })}
                        </>
                      ) : (
                        option.name
                      )}
                    </ComboboxItem>
                  )}
                </Combobox.Collection>
              </Combobox.Group>
            )}
          </Combobox.List>
          <Combobox.Empty>
            <p className="px-2.5 py-2 text-xs text-muted-foreground">
              {t(name ? 'noMatchingMaps' : 'createMapHint')}
            </p>
          </Combobox.Empty>
        </ComboboxPopup>
      </Combobox.Root>
    </div>
  )
}

import type { WorkspaceMap } from '@nesso-how/core'
import { Button, ContextLabel, Input, Label } from '@nesso-how/ui'
import { Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { nessoStore, useNessoStore } from '@/store'
import type { HostStore } from '@/store/types'
import { ConceptColor } from './ConceptColor'
import { DeleteMapDialog } from './DeleteMapDialog'
import { MapVisibility } from './MapVisibility'
import { NotesField } from './NotesField'
import { maxMapNameLength } from '@/store/settings'
import { useTranslation } from '@/i18n'

function MapName({
  store,
  map,
  readonly,
}: {
  store: HostStore
  map: WorkspaceMap
  readonly: boolean
}) {
  const t = useTranslation(store)
  const [name, setName] = useState(map.name)

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="map-name">{t('name')}</Label>
      <Input
        id="map-name"
        readOnly={readonly}
        value={name}
        maxLength={maxMapNameLength}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => {
          if (readonly) return
          const value = name.trim()
          if (value && value !== map.name) store.renameMap(map.id, value)
          setName(value || map.name)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
        }}
      />
    </div>
  )
}

export function MapDetails({
  store = nessoStore,
  readonly = false,
}: {
  store?: HostStore
  readonly?: boolean
}) {
  const t = useTranslation(store)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const deleteTrigger = useRef<HTMLButtonElement>(null)
  const workspace = useNessoStore((state) => state.workspace, store)
  const mapGraph = useNessoStore((state) => state.mapGraph, store)
  const map = workspace.maps.find((map) => map.id === workspace.activeMapId)

  const groupName = useNessoStore(
    (s) => s.workspace.mapGroups?.find((g) => g.id === s.groupGraphId)?.name,
    store,
  )
  if (groupName)
    return (
      <>
        <ContextLabel>{groupName}</ContextLabel>
        <MapVisibility store={store} />
      </>
    )
  return (
    <>
      <ContextLabel>{t(map ? 'activeMap' : 'completeGraph')}</ContextLabel>
      {map && <MapName key={`${map.id}:${map.name}`} store={store} map={map} readonly={readonly} />}
      {map && (
        <NotesField
          key={`notes:${map.id}`}
          store={store}
          id="map-notes"
          value={map.notes ?? ''}
          placeholder={t('mapNotesPlaceholder')}
          readonly={readonly}
          onChange={(value, group) => store.setMapNotes(map.id, value, group)}
        />
      )}
      {map && (
        <ConceptColor
          key={map.id}
          store={store}
          concepts={mapGraph.concepts}
          readonly={readonly || mapGraph.concepts.length === 0}
        />
      )}
      {!map && <MapVisibility store={store} />}
      <Button
        ref={deleteTrigger}
        disabled={readonly}
        variant="outline"
        className="w-full justify-start"
        onClick={() => setConfirmingDelete(true)}
      >
        <Trash2 />
        {t('deleteMap')}
      </Button>
      <DeleteMapDialog
        target={confirmingDelete ? (map ?? 'complete-graph') : null}
        onClose={() => setConfirmingDelete(false)}
        finalFocus={() => deleteTrigger.current}
      />
    </>
  )
}

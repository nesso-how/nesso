import { newIri, relationKey, type RelationType } from '@nesso-how/schema'
import { resolveRelationTypeLabel } from '@nesso-how/core'
import { defaultLocale } from '@nesso-how/i18n'
import { maxConceptLabelLength, maxRelationLabelLength } from '@/store/settings'
import { useId, useMemo, useRef, useState, type RefObject } from 'react'
import type { ConceptMapHandle } from '@nesso-how/concept-map'
import {
  Autocomplete,
  AutocompleteClear,
  AutocompleteItem,
  AutocompletePopup,
  Button,
  CharacterLimitHint,
  ContextLabel,
  Input,
  Label,
  MarkdownInput,
} from '@nesso-how/ui'
import { ArrowUpDown, ChevronLeft, Trash2 } from 'lucide-react'
import { MapDetails } from './MapDetails'
import { ConceptMaps } from './ConceptMaps'
import { ConceptConnections } from './ConceptConnections'
import { ConnectionArrow } from './RelationPhrase'
import { showConcept, useConceptTrail } from './concept-trail'
import { ConceptColor } from './ConceptColor'
import { DeleteConceptsDialog } from './DeleteConceptsDialog'
import { nessoStore, useNessoStore } from '@/store'
import type { HostStore } from '@/store/types'
import { useTranslation } from '@/i18n'
import { openNotesLink } from './notes-link'
import { relationSelection, relationTypeOperations } from '@/graph/relation-selection'
import { deleteOperations, deletionNeedsConfirmation } from '@/graph/commands'

function RelationInput({
  typeId,
  label,
  defaultTypeId,
  relationTypes,
  taken,
  onSave,
  onCreate,
  readonly,
  autoFocus,
}: {
  typeId: string
  label: string
  defaultTypeId: string | undefined
  relationTypes: readonly Readonly<RelationType>[]
  taken: ReadonlySet<string>
  onSave: (typeId: string) => void
  onCreate: (label: string) => void
  readonly: boolean
  autoFocus?: boolean
}) {
  const t = useTranslation()
  const hintId = useId()
  const [value, setValue] = useState(label)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState(false)
  const highlighted = useRef<Readonly<RelationType> | undefined>(undefined)
  const query = value.trim().toLowerCase()
  const visible = relationTypes.filter(
    (item) => item.id !== typeId && !taken.has(item.id) && item.label.toLowerCase().includes(query),
  )
  const suggesting = !readonly && open && visible.length > 0
  const hint = !readonly && (
    <CharacterLimitHint
      id={hintId}
      length={value.length}
      maxLength={maxRelationLabelLength}
      remainingText={(count) => t('labelCharactersRemaining', { count })}
      limitText={t('relationLabelLengthLimitReached', { limit: maxRelationLabelLength })}
      className={suggesting ? 'sticky top-0 z-10 bg-popover px-2.5 py-1.5' : undefined}
    />
  )
  const choose = (id: string, next: string) => {
    if (taken.has(id)) {
      setValue(label)
      return
    }
    onSave(id)
    setValue(next)
  }

  const save = (raw: string) => {
    if (readonly) return
    const trimmed = raw.trim()
    if (trimmed.toLowerCase() === label.trim().toLowerCase()) return
    if (!trimmed) {
      if (defaultTypeId) choose(defaultTypeId, '')
      return
    }
    const matches = relationTypes.filter(
      (item) => item.label.toLowerCase() === trimmed.toLowerCase(),
    )
    if (matches.length > 1) {
      setError(true)
      setOpen(true)
      return
    }
    if (matches.length === 1) {
      choose(matches[0].id, matches[0].label)
      return
    }
    onCreate(trimmed)
    setValue(trimmed)
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="relation-label">{t('name')}</Label>
      <Autocomplete.Root
        items={relationTypes}
        filteredItems={visible}
        itemToStringValue={(item) => item.label}
        value={value}
        open={suggesting}
        onOpenChange={setOpen}
        onValueChange={(next, details) => {
          if (readonly) return
          setValue(next)
          setError(false)
          if (details.reason === 'clear-press' && defaultTypeId) choose(defaultTypeId, '')
        }}
        onItemHighlighted={(item) => {
          highlighted.current = item
        }}
        openOnInputClick={!readonly}
      >
        <div className="relative">
          <Autocomplete.Input
            id="relation-label"
            autoFocus={autoFocus}
            readOnly={readonly}
            maxLength={maxRelationLabelLength}
            aria-describedby={readonly ? undefined : hintId}
            aria-invalid={Boolean(error)}
            render={<Input className="pr-7" />}
            onBlur={(event) => save(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !highlighted.current) save(event.currentTarget.value)
            }}
            placeholder={t('relationPlaceholder')}
          />
          <AutocompleteClear disabled={readonly} aria-label={t('clearRelation')} />
        </div>
        <AutocompletePopup>
          {suggesting && hint}
          <Autocomplete.List>
            {(item: Readonly<RelationType>) => (
              <AutocompleteItem
                key={item.id}
                value={item}
                onClick={() => choose(item.id, item.label)}
              >
                {item.label}
                {relationTypes.some(
                  (type) =>
                    type.id !== item.id && type.label.toLowerCase() === item.label.toLowerCase(),
                ) && <span className="ml-2 text-xs text-muted-foreground">{item.id}</span>}
              </AutocompleteItem>
            )}
          </Autocomplete.List>
        </AutocompletePopup>
      </Autocomplete.Root>
      {!suggesting && hint}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {t('ambiguousRelation')}
        </p>
      )}
    </div>
  )
}

export function Inspector({
  store = nessoStore,
  readonly = false,
  relationTypeOnly = false,
  focusRelation = false,
  renderer,
}: {
  store?: HostStore
  readonly?: boolean
  relationTypeOnly?: boolean
  focusRelation?: boolean
  renderer?: RefObject<ConceptMapHandle | null>
}) {
  const t = useTranslation(store)
  const conceptLabelHintId = useId()
  const labelGroup = useRef<string | undefined>(undefined)
  const notesGroup = useRef<string | undefined>(undefined)
  const [confirming, setConfirming] = useState(false)
  const graph = useNessoStore((state) => state.graph, store)
  const selected = useNessoStore((state) => state.selected, store)
  const mapGraph = useNessoStore((state) => state.mapGraph, store)
  const vocabs = useNessoStore((state) => state.vocabs, store)
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale, store)
  const activeVocabId = useNessoStore((state) => state.preferences.activeVocabId, store)
  const activeVocab = vocabs.find((vocab) => vocab.id === activeVocabId)
  const offered = new Map<string, Readonly<RelationType>>()
  for (const type of [...graph.relationTypes, ...(activeVocab?.relationTypes ?? [])]) {
    if (type.id !== activeVocab?.defaultTypeId && !offered.has(type.id)) offered.set(type.id, type)
  }
  const relationTypes = [...offered.values()].map((type) => ({
    id: type.id,
    label: resolveRelationTypeLabel(type, vocabs, locale),
  }))
  const item = selected.length === 1 ? selected[0] : undefined
  const conceptIds = selected.filter((item) => item.kind === 'concept').map((item) => item.id)
  const relationCount = selected.length - conceptIds.length
  const visibleIds = useMemo(
    () => new Set(mapGraph.concepts.map((concept) => concept.id)),
    [mapGraph.concepts],
  )
  const outsideCount = conceptIds.filter((id) => !visibleIds.has(id)).length
  const styled = mapGraph.concepts.filter(
    (concept) => concept.position && conceptIds.includes(concept.id),
  )
  const concept =
    item?.kind === 'concept' ? graph.concepts.find((concept) => concept.id === item.id) : undefined
  const activeMapId = useNessoStore((state) => state.workspace.activeMapId, store)
  const trail = useConceptTrail(concept?.id, activeMapId)
  const back = () => {
    const id = trail.back()
    if (id !== undefined) showConcept(store, id, renderer)
  }
  const previous =
    trail.previous === undefined
      ? undefined
      : graph.concepts.find((concept) => concept.id === trail.previous)
  const selectedEdges = relationSelection(graph, selected)
  const selectedEdge = selectedEdges[0]
  const conceptName = (id: string) =>
    graph.concepts.find((concept) => concept.id === id)?.label || t('concept')
  const selectedRelationId = selectedEdge?.predicate
  const selectedRelationLabel =
    selectedRelationId === activeVocab?.defaultTypeId
      ? ''
      : (relationTypes.find((item) => item.id === selectedRelationId)?.label ?? '')
  const parallelTypes = new Set(
    selectedEdge
      ? graph.relations
          .filter(
            (relation) =>
              !selectedEdges.includes(relation) &&
              selectedEdges.some(
                (edge) => relation.source === edge.source && relation.target === edge.target,
              ),
          )
          .map((relation) => relation.predicate)
      : [],
  )
  const invertedExists = selectedEdge
    ? graph.relations.some((relation) =>
        selectedEdges.some(
          (edge) =>
            relation.source === edge.target &&
            relation.target === edge.source &&
            relation.predicate === edge.predicate,
        ),
      )
    : false

  return (
    <aside
      id="details-panel"
      aria-label={t('details')}
      className="nesso-scroll flex h-full flex-col gap-[26px] overflow-y-auto bg-background px-5 py-6 text-sm"
    >
      {selected.length > 0 && (
        <div className="-my-2 flex min-h-8 items-center gap-2">
          {previous ? (
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2 min-w-0 pl-1"
              aria-label={t('backTo', { name: previous.label })}
              onClick={back}
            >
              <ChevronLeft />
              <span className="truncate">{previous.label}</span>
            </Button>
          ) : (
            <ContextLabel>
              {t(selectedEdge ? 'relation' : item ? item.kind : 'selection')}
            </ContextLabel>
          )}
        </div>
      )}
      {selected.length === 0 ? (
        <MapDetails store={store} readonly={readonly} />
      ) : selected.length > 1 && !selectedEdge ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">
            {[
              conceptIds.length > 0 ? t('conceptCount', { count: conceptIds.length }) : '',
              relationCount > 0 ? t('relationCount', { count: relationCount }) : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p className="text-xs text-muted-foreground">{t('singleSelectionHint')}</p>
          {outsideCount > 0 && (
            <p className="text-xs text-muted-foreground">
              {t('outsideConceptCount', { count: outsideCount })}
            </p>
          )}
        </div>
      ) : concept ? (
        <section className="flex flex-col gap-[26px]">
          {outsideCount > 0 && (
            <p className="text-xs text-muted-foreground">{t('outsideConcept')}</p>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="concept-label">{t('name')}</Label>
            <Input
              key={concept.id}
              id="concept-label"
              className="h-9 text-[15px] font-medium"
              maxLength={maxConceptLabelLength}
              aria-describedby={readonly ? undefined : conceptLabelHintId}
              data-document-edit
              value={concept.label}
              readOnly={readonly}
              onFocus={() => {
                labelGroup.current = newIri()
              }}
              onBlur={() => {
                labelGroup.current = undefined
              }}
              onChange={(event) => {
                if (!readonly)
                  store.setConceptLabel(
                    concept.id,
                    event.target.value,
                    (labelGroup.current ??= newIri()),
                  )
              }}
            />
            {!readonly && (
              <CharacterLimitHint
                id={conceptLabelHintId}
                length={concept.label.length}
                maxLength={maxConceptLabelLength}
                remainingText={(count) => t('labelCharactersRemaining', { count })}
                limitText={t('labelLengthLimitReached', { limit: maxConceptLabelLength })}
              />
            )}
            <ConceptMaps
              key={`maps:${concept.id}`}
              store={store}
              conceptIds={conceptIds}
              readonly={readonly}
              renderer={renderer}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="concept-notes">{t('notes')}</Label>
            <MarkdownInput
              key={concept.id}
              id="concept-notes"
              className="max-h-[50vh]"
              aria-label={t('notes')}
              placeholder={t('notesPlaceholder')}
              toolbar={{
                label: t('notesFormatting'),
                bold: t('notesBold'),
                italic: t('notesItalic'),
                code: t('notesInlineCode'),
                bullet: t('notesBulletList'),
                numbered: t('notesNumberedList'),
                task: t('notesTaskList'),
              }}
              compactToolbar
              value={concept.notes ?? ''}
              readOnly={readonly}
              history="focus"
              onFocus={() => {
                notesGroup.current = newIri()
              }}
              onBlur={() => {
                notesGroup.current = undefined
              }}
              onOpenLink={(url) => openNotesLink(url, t('notesLinkOpenFailed'))}
              onChange={(value) => {
                if (!readonly)
                  store.setConceptNotes(concept.id, value, (notesGroup.current ??= newIri()))
              }}
            />
          </div>
        </section>
      ) : selectedEdge ? (
        <section className="flex flex-col gap-[26px]">
          <RelationInput
            key={`${selectedEdges.map(relationKey).join('|')}:${selectedRelationLabel}`}
            typeId={selectedEdge.predicate}
            label={selectedRelationLabel}
            defaultTypeId={activeVocab?.defaultTypeId}
            relationTypes={relationTypes}
            taken={parallelTypes}
            onSave={(typeId) =>
              store.applyOperations(relationTypeOperations(selectedEdges, { id: typeId }))
            }
            onCreate={(label) =>
              store.applyOperations(relationTypeOperations(selectedEdges, { label }))
            }
            readonly={readonly}
            autoFocus={focusRelation}
          />
          <div className="space-y-3">
            <dl className="flex flex-col gap-1.5">
              <dt className="text-xs leading-4 text-muted-foreground">{t('concepts')}</dt>
              {selectedEdges.map((edge) => (
                <dd
                  key={relationKey(edge)}
                  className="flex items-start gap-2 text-[13px] leading-[19px]"
                >
                  <span className="min-w-0 wrap-anywhere">{conceptName(edge.source)}</span>
                  <ConnectionArrow outgoing label={t('to')} className="mt-[3.5px] size-3" />
                  <span className="min-w-0 wrap-anywhere">{conceptName(edge.target)}</span>
                </dd>
              ))}
            </dl>
            <Button
              variant="outline"
              className="w-full justify-start"
              disabled={readonly || relationTypeOnly || invertedExists}
              onClick={() => {
                store.applyOperations(
                  selectedEdges.map((edge) => ({
                    kind: 'relation.reconnect',
                    id: relationKey(edge),
                    source: edge.target,
                    target: edge.source,
                  })),
                )
              }}
            >
              <ArrowUpDown />
              {t('invertRelation')}
            </Button>
          </div>
        </section>
      ) : null}
      {conceptIds.length > 0 && styled.length === conceptIds.length && (
        <ConceptColor
          key={`color:${JSON.stringify(conceptIds)}`}
          store={store}
          concepts={styled}
          readonly={readonly}
        />
      )}
      {concept && (
        <ConceptConnections
          key={`connections:${concept.id}`}
          store={store}
          conceptId={concept.id}
          readonly={readonly}
          renderer={renderer}
          onFollow={trail.follow}
        />
      )}
      {!concept && conceptIds.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <ContextLabel>{t('maps')}</ContextLabel>
          <ConceptMaps
            key={JSON.stringify(conceptIds)}
            store={store}
            conceptIds={conceptIds}
            readonly={readonly}
            renderer={renderer}
          />
        </section>
      )}
      {concept && (
        <Button
          variant="outline"
          className="w-full justify-start"
          disabled={readonly || graph.concepts.length <= 1}
          onClick={() => {
            const state = store.getState()
            if (deletionNeedsConfirmation(state)) setConfirming(true)
            else store.applyOperations(deleteOperations(state))
          }}
        >
          <Trash2 />
          {t('deleteConcept')}
        </Button>
      )}
      <DeleteConceptsDialog store={store} open={confirming} onClose={() => setConfirming(false)} />
      {selectedEdge && (
        <Button
          disabled={readonly || relationTypeOnly}
          variant="outline"
          className="w-full justify-start"
          onClick={() =>
            store.applyOperations(
              selectedEdges.map((edge) => ({ kind: 'relation.remove', id: relationKey(edge) })),
            )
          }
        >
          <Trash2 />
          {t('deleteRelation')}
        </Button>
      )}
    </aside>
  )
}

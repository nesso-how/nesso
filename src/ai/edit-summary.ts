import { resolveRelationTypeLabel } from '@nesso-how/core'
import { defaultLocale } from '@nesso-how/i18n'
import type { ToastItem } from '@nesso-how/ui'
import {
  Ellipsis,
  Folder,
  Map as MapIcon,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Spline,
  Tag,
  Trash2,
} from 'lucide-react'
import type { translate } from '../i18n/index.ts'
import { indexOf, sameMapMetadata, type MapChange } from '../store/delta.ts'
import type { HostState } from '../store/types.ts'
import { relationEdits } from './effects.ts'

const icons = {
  aiConceptsDeleted: Trash2,
  aiRelationsDeleted: Trash2,
  aiMapsDeleted: Trash2,
  aiGroupsDeleted: Trash2,
  aiConceptsAdded: Plus,
  aiRelationsAdded: Spline,
  aiConceptsRenamed: Pencil,
  aiConceptsEdited: Pencil,
  aiRelationsEdited: Spline,
  aiTypesAdded: Tag,
  aiMapsAdded: MapIcon,
  aiMapsRenamed: MapIcon,
  aiMapsEdited: MapIcon,
  aiMapsPinned: Pin,
  aiMapsUnpinned: PinOff,
  aiGroupsAdded: Folder,
  aiGroupsRenamed: Folder,
  aiConceptsPlaced: MapIcon,
  aiConceptsRemovedFromMaps: MapIcon,
} as const

type Kind = keyof typeof icons
export type EditSummary = ReadonlyMap<Kind, ReadonlyMap<string, string>>
type RecordChange = (kind: Kind, id: string, name: string) => void
type Preview = Parameters<typeof relationEdits>[0] & { readonly base: HostState }
type ConceptChanges = ReadonlyMap<string, Preview['delta']['concepts'][number]>
type Relation = HostState['graph']['relations'][number]
type Translation = ReturnType<typeof translate>

const segmenter = new Intl.Segmenter()
const labelLimit = 24
const shortLabel = (label: string) => {
  const clean = label
    .replace(/\s+/gu, ' ')
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, '')
    .trim()
  let count = 0
  for (const { index, segment } of segmenter.segment(clean)) {
    if (count === labelLimit || index + segment.length > labelLimit * 2)
      return `${clean.slice(0, index)}…`
    count++
  }
  return clean
}

const pair = (first: string, second: string) => (first && second ? `${first} → ${second}` : '')
const withContext = (label: string, context: string) =>
  label && context ? `${label} (${context})` : label

const find = <T extends { readonly id: string }>(items: readonly T[], id: string) =>
  items[indexOf(items, (item) => item.id).get(id) ?? -1]

const conceptLabel = (state: HostState, id: string) =>
  shortLabel(find(state.graph.concepts, id)?.label ?? '')

const typeLabel = (state: HostState, id: string) => {
  const type = find(state.graph.relationTypes, id)
  return type
    ? shortLabel(
        resolveRelationTypeLabel(type, state.vocabs, state.preferences.locale ?? defaultLocale),
      )
    : ''
}

const relationLabel = (state: HostState, { source, target, predicate }: Relation) => {
  const defaultTypeId = state.vocabs.find(
    ({ id }) => id === state.preferences.activeVocabId,
  )?.defaultTypeId
  const endpoints = pair(conceptLabel(state, source), conceptLabel(state, target))
  return predicate === defaultTypeId
    ? endpoints
    : withContext(endpoints, typeLabel(state, predicate))
}

const summarizeConcepts = (changes: ConceptChanges, add: RecordChange) => {
  for (const { id, before, after } of changes.values()) {
    const old = shortLabel(before?.value.label ?? '')
    const name = shortLabel(after?.value.label ?? '')
    if (!before) add('aiConceptsAdded', id, name)
    else if (!after) add('aiConceptsDeleted', id, old)
    else if (before.value.label !== after.value.label) add('aiConceptsRenamed', id, pair(old, name))
    else add('aiConceptsEdited', id, name)
  }
}

const summarizeRelations = (preview: Preview, add: RecordChange) => {
  const { base, next, delta } = preview
  const changedRelations = new Set<string>()
  const usedTypes = new Set<string>()
  for (const { id, previousId, before, after } of relationEdits(preview)) {
    changedRelations.add(id)
    if (previousId !== undefined) changedRelations.add(previousId)
    if (!after) add('aiRelationsDeleted', id, relationLabel(base, before!))
    else {
      usedTypes.add(after.predicate)
      add(before ? 'aiRelationsEdited' : 'aiRelationsAdded', id, relationLabel(next, after))
    }
  }
  for (const { id, before, after } of delta.relationTypes) {
    if (!before && after && !usedTypes.has(id)) add('aiTypesAdded', id, typeLabel(next, id))
  }
  return changedRelations
}

const summarizeMembers = (
  { base, next }: Preview,
  { id: mapId, before, after, members }: MapChange,
  concepts: ConceptChanges,
  add: RecordChange,
) => {
  const name = shortLabel((after ?? before)!.value.name)
  for (const { id, before: old, after: current } of members) {
    if (old && current) {
      if (!concepts.has(id)) add('aiConceptsEdited', id, conceptLabel(next, id))
      continue
    }
    const other = current ? base : next
    if (!find(other.graph.concepts, id)) continue
    add(
      current ? 'aiConceptsPlaced' : 'aiConceptsRemovedFromMaps',
      JSON.stringify([mapId, id]),
      withContext(conceptLabel(current ? next : base, id), name),
    )
  }
}

const summarizeBends = (
  next: HostState,
  { members, relationBends }: MapChange,
  changedRelations: ReadonlySet<string>,
  add: RecordChange,
) => {
  if (!relationBends.length) return
  const removedMembers = new Set(members.filter(({ after }) => !after).map(({ id }) => id))
  for (const bend of relationBends) {
    if (changedRelations.has(bend.id)) continue
    const relation = (bend.after ?? bend.before)!.value
    if (removedMembers.has(relation.source) || removedMembers.has(relation.target)) continue
    add('aiRelationsEdited', bend.id, relationLabel(next, relation))
  }
}

const summarizeMap = (
  { id, before, after }: MapChange,
  removedGroups: ReadonlySet<string>,
  add: RecordChange,
) => {
  const name = shortLabel((after ?? before)!.value.name)
  if (!before || !after) add(after ? 'aiMapsAdded' : 'aiMapsDeleted', id, name)
  else if (before.value.name !== after.value.name)
    add('aiMapsRenamed', id, pair(shortLabel(before.value.name), name))
  else {
    const { groupId } = before.value
    const detached =
      groupId !== undefined && after.value.groupId === undefined && removedGroups.has(groupId)
    const previous = detached ? { ...before.value, groupId: undefined } : before.value
    if (!sameMapMetadata(previous, after.value)) add('aiMapsEdited', id, name)
  }
}

const summarizeMapOrganization = ({ next, delta }: Preview, add: RecordChange) => {
  for (const { id, before, after } of delta.pinnedMapIds) {
    const map = find(next.workspace.maps, id)
    if (map && (!before || !after))
      add(after ? 'aiMapsPinned' : 'aiMapsUnpinned', id, shortLabel(map.name))
  }
  for (const { id, before, after } of delta.mapGroups) {
    if (!after) add('aiGroupsDeleted', id, shortLabel(before!.value.name))
    else if (!before) add('aiGroupsAdded', id, shortLabel(after.value.name))
    else
      add('aiGroupsRenamed', id, pair(shortLabel(before.value.name), shortLabel(after.value.name)))
  }
}

export function summarizeEdit(preview: Preview): EditSummary {
  const summary = new Map<Kind, Map<string, string>>()
  const add: RecordChange = (kind, id, name) => {
    const items = summary.get(kind)
    if (items) items.set(id, name)
    else summary.set(kind, new Map([[id, name]]))
  }
  const concepts = new Map(preview.delta.concepts.map((change) => [change.id, change]))
  summarizeConcepts(concepts, add)
  const relations = summarizeRelations(preview, add)
  const removedGroups = new Set(
    preview.delta.mapGroups.filter(({ after }) => !after).map(({ id }) => id),
  )
  for (const map of preview.delta.maps) {
    summarizeMap(map, removedGroups, add)
    if (!map.after) continue
    summarizeMembers(preview, map, concepts, add)
    summarizeBends(preview.next, map, relations, add)
  }
  summarizeMapOrganization(preview, add)
  return summary
}

const rowLimit = 4
const nameLimit = 2
const kinds = Object.keys(icons) as Kind[]

const itemsOfKind = (summaries: readonly EditSummary[], kind: Kind) => {
  const items = new Map<string, string>()
  for (const summary of summaries) {
    for (const [id, name] of summary.get(kind) ?? []) items.set(id, name)
  }
  return items
}

export function editDetails(
  summaries: readonly EditSummary[],
  t: Translation,
): NonNullable<ToastItem['details']> {
  const groups = []
  const separator = t('aiChangeNameSeparator')
  for (const kind of kinds) {
    const items = itemsOfKind(summaries, kind)
    const count = items.size
    if (!count) continue
    const summary = t(kind, { count })
    const names = [...items.values()].filter(Boolean)
    const inline = count <= nameLimit && names.length > 0
    groups.push({
      count,
      icon: icons[kind],
      text: inline ? t('aiChangeNames', { summary, names: names.join(separator) }) : summary,
      names: inline ? [] : names,
    })
  }
  const preview = groups.slice(0, rowLimit).map(({ icon, text }) => ({ icon, text }))
  const more = groups.slice(rowLimit).reduce((total, { count }) => total + count, 0)
  if (more) preview.push({ icon: Ellipsis, text: t('aiMoreChanges', { count: more }) })
  const hidden = more > 0 || groups.some(({ names }) => names.length)
  return {
    preview,
    disclosure: hidden
      ? {
          listLabel: t('details'),
          showLabel: t('aiShowAllChanges'),
          hideLabel: t('aiShowSummary'),
          rows: groups,
        }
      : undefined,
  }
}

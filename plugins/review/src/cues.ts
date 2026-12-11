import { resolveRelationTypeLabel, type ExtensionState } from '@nesso-how/plugin'

export function cues(
  conceptId: string,
  { mapGraph, activeVocab, locale }: Pick<ExtensionState, 'mapGraph' | 'activeVocab' | 'locale'>,
) {
  const vocabs = activeVocab ? [activeVocab] : []
  const types = new Map(
    mapGraph.relationTypes.map((type) => [type.id, resolveRelationTypeLabel(type, vocabs, locale)]),
  )
  const seen = new Map<string, { outgoing: boolean; label: string; others: Set<string> }>()
  for (const { source, predicate, target } of mapGraph.relations) {
    if (source !== conceptId && target !== conceptId) continue
    const outgoing = source === conceptId
    const key = JSON.stringify([outgoing, predicate])
    const cue = seen.get(key) ?? {
      outgoing,
      label: types.get(predicate) ?? predicate,
      others: new Set(),
    }
    cue.others.add(outgoing ? target : source)
    seen.set(key, cue)
  }
  return [...seen.entries()].map(([key, { others, ...cue }]) => ({
    key,
    ...cue,
    others: [...others],
  }))
}

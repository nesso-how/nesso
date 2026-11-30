import {
  resolveRelationTypeLabel,
  type MapGraphSnapshot,
  type VocabDefinition,
} from '@nesso-how/core'
import type { Locale } from '@nesso-how/i18n'

export function conceptConnections(
  graph: MapGraphSnapshot,
  conceptId: string,
  vocabs: readonly VocabDefinition[],
  locale: Locale,
) {
  return graph.relations
    .filter((relation) => relation.source === conceptId || relation.target === conceptId)
    .map((relation) => {
      const outgoing = relation.source === conceptId
      const otherId = outgoing ? relation.target : relation.source
      const other = graph.concepts.find(({ id }) => id === otherId)
      const type = graph.relationTypes.find(({ id }) => id === relation.predicate)
      return {
        relation,
        outgoing,
        otherId,
        label: other?.label ?? '',
        color: other?.color,
        type: type ? resolveRelationTypeLabel(type, vocabs, locale) : '',
      }
    })
    .sort(
      (a, b) =>
        Number(b.outgoing) - Number(a.outgoing) ||
        a.type.localeCompare(b.type, locale) ||
        a.label.localeCompare(b.label, locale),
    )
}

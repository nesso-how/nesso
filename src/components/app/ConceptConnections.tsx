import { IconButton, ListRow, ListRowButton, ListRowTitle } from '@nesso-how/ui'
import type { ConceptMapHandle } from '@nesso-how/concept-map'
import { defaultLocale } from '@nesso-how/i18n'
import { relationKey } from '@nesso-how/schema'
import { Plus } from 'lucide-react'
import type { RefObject } from 'react'
import { nessoStore, useNessoStore } from '@/store'
import type { HostStore } from '@/store/types'
import { conceptConnections } from '@/graph/connections'
import { ConceptSwatch } from './ConceptSwatch'
import { ConnectionArrow, RelationPhrase } from './RelationPhrase'
import { showConcept } from './concept-trail'
import { useTranslation } from '@/i18n'

export function ConceptConnections({
  store = nessoStore,
  conceptId,
  readonly = false,
  renderer,
  onFollow,
}: {
  store?: HostStore
  conceptId: string
  readonly?: boolean
  renderer?: RefObject<ConceptMapHandle | null>
  onFollow?: (id: string) => void
}) {
  const t = useTranslation(store)
  const graph = useNessoStore((state) => state.graph, store)
  const vocabs = useNessoStore((state) => state.vocabs, store)
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale, store)
  const mapGraph = useNessoStore((state) => state.mapGraph, store)
  const activeMapId = useNessoStore((state) => state.workspace.activeMapId, store)
  const colors = new Map(mapGraph.concepts.map(({ id, color }) => [id, color]))
  const connections = conceptConnections(graph, conceptId, vocabs, locale)
    .map((connection) => ({
      ...connection,
      color: colors.get(connection.otherId),
      included: activeMapId === null || colors.has(connection.otherId),
    }))
    .sort((a, b) => Number(b.included) - Number(a.included))
  if (connections.length === 0) return null

  const select = (id: string) => {
    onFollow?.(id)
    showConcept(store, id, renderer)
  }
  const add = (id: string) => {
    if (activeMapId === null) return
    if (renderer?.current) renderer.current.addToMap(id)
    else store.setMapMembership(activeMapId, id, true)
  }
  const row = ({
    relation,
    outgoing,
    otherId,
    label,
    type,
    color,
    included,
  }: (typeof connections)[number]) => {
    const content = (
      <>
        <ConnectionArrow
          outgoing={outgoing}
          label={t(outgoing ? 'outgoingRelation' : 'incomingRelation')}
          className="mt-[3.5px] size-3"
        />
        <ConceptSwatch color={color} className="mt-1 size-2.5 rounded-[2px]" />
        <ListRowTitle
          className={included ? 'min-w-0 flex-1' : 'min-w-0 flex-1 text-muted-foreground'}
        >
          <RelationPhrase outgoing={outgoing} type={type} label={label} />
          {!included && <span className="sr-only">, {t('notInMap')}</span>}
        </ListRowTitle>
      </>
    )
    return (
      <ListRow key={relationKey(relation)} className="min-h-0">
        {included ? (
          <ListRowButton
            className="flex items-start gap-2.5 py-1.5"
            onClick={() => select(otherId)}
          >
            {content}
          </ListRowButton>
        ) : (
          <>
            <div className="flex min-w-0 flex-1 items-start gap-2.5 px-2.5 py-1.5">{content}</div>
            <IconButton
              disabled={readonly}
              className="mr-1"
              title={t('addToCurrentMap')}
              aria-label={t('addConceptToCurrentMap', { name: label })}
              onClick={() => add(otherId)}
            >
              <Plus />
            </IconButton>
          </>
        )}
      </ListRow>
    )
  }
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="text-xs leading-4 text-muted-foreground">{t('connections')}</h2>
      <div className="flex flex-col gap-0.5">{connections.map(row)}</div>
    </section>
  )
}

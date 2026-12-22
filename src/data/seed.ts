import type { Locale } from '@nesso-how/i18n'
import type { WorkspaceState } from '@nesso-how/core'
import { parseGraph, type Graph } from '@nesso-how/schema'
import seed from './seed-graph.json' with { type: 'json' }
import seedMaps from './seed-maps.json' with { type: 'json' }
import es from './seed-translations/es.json' with { type: 'json' }
import it from './seed-translations/it.json' with { type: 'json' }
import ptBR from './seed-translations/pt-BR.json' with { type: 'json' }
import zhCN from './seed-translations/zh-CN.json' with { type: 'json' }

type SeedTranslation = Readonly<{
  conceptLabels: Readonly<Record<string, string>>
  conceptNotes: Readonly<Record<string, string>>
  relationTypeLabels: Readonly<Record<string, string>>
  mapNames: Readonly<Record<string, string>>
  mapNotes: Readonly<Record<string, string>>
}>

const translations: Readonly<Partial<Record<Locale, SeedTranslation>>> = {
  es,
  it,
  'pt-BR': ptBR,
  'zh-CN': zhCN,
}

export function createSeedDocument(locale: Locale): { graph: Graph; workspace: WorkspaceState } {
  const { graph } = parseGraph(seed)
  const translation = translations[locale]
  return {
    graph: {
      ...graph,
      concepts: graph.concepts.map((concept) => ({
        ...concept,
        label: translation?.conceptLabels[concept.id] ?? concept.label,
        notes: translation?.conceptNotes[concept.id] ?? concept.notes,
      })),
      relationTypes: graph.relationTypes.map((type) => ({
        ...type,
        label: translation?.relationTypeLabels[type.id] ?? type.label,
      })),
    },
    workspace: {
      activeMapId: seedMaps[0].id,
      pinnedMapIds: [],
      mapGroups: [],
      maps: seedMaps.map((map) => ({
        ...map,
        name: translation?.mapNames[map.id] ?? map.name,
        notes: translation?.mapNotes[map.id] ?? map.notes,
        members: structuredClone(map.members),
      })),
      viewports: {},
    },
  }
}

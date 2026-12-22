import { z } from 'zod'
import { positionSchema } from '@nesso-how/schema'

export type Position = { readonly x: number; readonly y: number }

export type PluginLocale = 'en' | 'es' | 'it' | 'pt-BR' | 'zh-CN' | (string & {})

export type ConceptSnapshot = {
  readonly id: string
  readonly label: string
  readonly notes?: string
  readonly position?: Position
  readonly color?: string
  readonly bold?: boolean
  readonly italic?: boolean
  readonly strikethrough?: boolean
}

export type RelationSnapshot = {
  readonly id: string
  readonly source: string
  readonly predicate: string
  readonly target: string
  readonly bend?: number
}

export type RelationTypeSnapshot = { readonly id: string; readonly label: string }

export type MapGraphSnapshot = {
  readonly concepts: readonly ConceptSnapshot[]
  readonly relations: readonly RelationSnapshot[]
  readonly relationTypes: readonly RelationTypeSnapshot[]
}

export type MapSnapshot = {
  readonly id: string
  readonly name: string
  readonly notes?: string
  readonly pinned: boolean
}

export type Selection = readonly {
  readonly kind: 'concept' | 'relation' | (string & {})
  readonly id: string
}[]

export type SelectionUpdate = readonly {
  readonly kind: 'concept' | 'relation'
  readonly id: string
}[]

export type PluginOperation =
  | { readonly kind: 'concept.label'; readonly id: string; readonly value: string }
  | { readonly kind: 'concept.notes'; readonly id: string; readonly value: string }
  | { readonly kind: 'concept.color'; readonly id: string; readonly value: string }
  | { readonly kind: 'concept.bold'; readonly id: string; readonly value: boolean }
  | { readonly kind: 'concept.italic'; readonly id: string; readonly value: boolean }
  | { readonly kind: 'concept.strikethrough'; readonly id: string; readonly value: boolean }
  | { readonly kind: 'concept.position'; readonly id: string; readonly value: Position }
  | {
      readonly kind: 'concept.positions'
      readonly updates: readonly { readonly id: string; readonly position: Position }[]
    }
  | { readonly kind: 'concept.add'; readonly id: string; readonly position?: Position }
  | { readonly kind: 'concept.delete'; readonly id: string }
  | {
      readonly kind: 'relation.connect'
      readonly source: string
      readonly target: string
      readonly type?: RelationTypeSnapshot
      readonly bend?: number
    }
  | {
      readonly kind: 'relation.reconnect'
      readonly id: string
      readonly source: string
      readonly target: string
    }
  | { readonly kind: 'relation.type'; readonly id: string; readonly typeId: string }
  | {
      readonly kind: 'relation.type.create'
      readonly id: string
      readonly typeId: string
      readonly label: string
    }
  | { readonly kind: 'relation.remove'; readonly id: string }
  | { readonly kind: 'relation.bend'; readonly id: string; readonly value: number }
  | { readonly kind: 'selection.set'; readonly value: SelectionUpdate }
  | {
      readonly kind: 'map.create'
      readonly id: string
      readonly name: string
      readonly conceptIds: readonly string[]
    }
  | { readonly kind: 'map.notes'; readonly id: string; readonly value: string }
  | {
      readonly kind: 'map.membership'
      readonly mapId: string
      readonly conceptId: string
      readonly included: boolean
    }

export const pluginWriteKinds = [
  'concept.label',
  'concept.notes',
  'concept.color',
  'concept.bold',
  'concept.italic',
  'concept.strikethrough',
  'concept.position',
  'concept.positions',
  'concept.add',
  'concept.delete',
  'relation.connect',
  'relation.reconnect',
  'relation.type',
  'relation.type.create',
  'relation.remove',
  'relation.bend',
  'selection.set',
  'map.create',
  'map.notes',
  'map.membership',
] as const satisfies readonly PluginOperation['kind'][]

export const entityId = z.string().min(1)
const id = entityId
const position = positionSchema
const relationType = z.strictObject({ id, label: z.string() })
export const selectionSchema = z.array(z.strictObject({ kind: z.string().min(1), id }))
const selectionUpdate = z.array(z.strictObject({ kind: z.enum(['concept', 'relation']), id }))

export const pluginOperation = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('concept.label'), id, value: z.string() }),
  z.strictObject({ kind: z.literal('concept.notes'), id, value: z.string() }),
  z.strictObject({ kind: z.literal('concept.color'), id, value: z.string() }),
  z.strictObject({ kind: z.literal('concept.bold'), id, value: z.boolean() }),
  z.strictObject({ kind: z.literal('concept.italic'), id, value: z.boolean() }),
  z.strictObject({ kind: z.literal('concept.strikethrough'), id, value: z.boolean() }),
  z.strictObject({ kind: z.literal('concept.position'), id, value: position }),
  z.strictObject({
    kind: z.literal('concept.positions'),
    updates: z.array(z.strictObject({ id, position })),
  }),
  z.strictObject({ kind: z.literal('concept.add'), id, position: position.optional() }),
  z.strictObject({ kind: z.literal('concept.delete'), id }),
  z.strictObject({
    kind: z.literal('relation.connect'),
    source: id,
    target: id,
    type: relationType.optional(),
    bend: z.number().optional(),
  }),
  z.strictObject({ kind: z.literal('relation.reconnect'), id, source: id, target: id }),
  z.strictObject({ kind: z.literal('relation.type'), id, typeId: id }),
  z.strictObject({ kind: z.literal('relation.type.create'), id, typeId: id, label: z.string() }),
  z.strictObject({ kind: z.literal('relation.remove'), id }),
  z.strictObject({ kind: z.literal('relation.bend'), id, value: z.number() }),
  z.strictObject({ kind: z.literal('selection.set'), value: selectionUpdate }),
  z.strictObject({ kind: z.literal('map.create'), id, name: z.string(), conceptIds: z.array(id) }),
  z.strictObject({ kind: z.literal('map.notes'), id, value: z.string() }),
  z.strictObject({
    kind: z.literal('map.membership'),
    mapId: id,
    conceptId: id,
    included: z.boolean(),
  }),
]) satisfies z.ZodType<PluginOperation>

export const mapGraphSnapshot = z.strictObject({
  concepts: z.array(
    z.strictObject({
      id,
      label: z.string(),
      notes: z.string().optional(),
      position: position.optional(),
      color: z.string().optional(),
      bold: z.boolean().optional(),
      italic: z.boolean().optional(),
      strikethrough: z.boolean().optional(),
    }),
  ),
  relations: z.array(
    z.strictObject({ id, source: id, predicate: id, target: id, bend: z.number().optional() }),
  ),
  relationTypes: z.array(relationType),
})

export const createId = () => `urn:uuid:${crypto.randomUUID()}`

export type PluginWrites = {
  readonly setSelection: (value: SelectionUpdate) => Promise<void>
  readonly addConcept: (position?: Position, historyGroup?: string) => Promise<string>
  readonly deleteConcept: (id: string) => Promise<void>
  readonly setConceptLabel: (id: string, value: string, historyGroup?: string) => Promise<void>
  readonly setConceptNotes: (id: string, value: string, historyGroup?: string) => Promise<void>
  readonly setConceptColor: (id: string, value: string, historyGroup?: string) => Promise<void>
  readonly setConceptBold: (id: string, value: boolean, historyGroup?: string) => Promise<void>
  readonly setConceptItalic: (id: string, value: boolean, historyGroup?: string) => Promise<void>
  readonly setConceptStrikethrough: (
    id: string,
    value: boolean,
    historyGroup?: string,
  ) => Promise<void>
  readonly setConceptPosition: (id: string, value: Position, historyGroup?: string) => Promise<void>
  readonly setConceptPositions: (
    updates: readonly { readonly id: string; readonly position: Position }[],
    historyGroup?: string,
  ) => Promise<void>
  readonly connect: (source: string, target: string) => Promise<void>
  readonly reconnectRelation: (id: string, source: string, target: string) => Promise<void>
  readonly setRelationType: (id: string, typeId: string) => Promise<void>
  readonly createRelationType: (id: string, label: string) => Promise<void>
  readonly removeRelation: (id: string) => Promise<void>
  readonly setRelationBend: (id: string, value: number, historyGroup?: string) => Promise<void>
  readonly createMap: (name: string, conceptIds: readonly string[]) => Promise<string>
  readonly setMapNotes: (id: string, value: string, historyGroup?: string) => Promise<void>
  readonly setMapMembership: (mapId: string, conceptId: string, included: boolean) => Promise<void>
}

export function createPluginWrites(
  apply: (
    operations: readonly PluginOperation[],
    options?: { readonly historyGroup?: string },
  ) => Promise<unknown>,
): PluginWrites {
  const write = async (operation: PluginOperation, historyGroup?: string) => {
    await apply([operation], historyGroup ? { historyGroup } : undefined)
  }
  return {
    setSelection: (value) => write({ kind: 'selection.set', value }),
    addConcept: async (position, historyGroup) => {
      const id = createId()
      await write({ kind: 'concept.add', id, ...(position ? { position } : {}) }, historyGroup)
      return id
    },
    deleteConcept: (id) => write({ kind: 'concept.delete', id }),
    setConceptLabel: (id, value, group) => write({ kind: 'concept.label', id, value }, group),
    setConceptNotes: (id, value, group) => write({ kind: 'concept.notes', id, value }, group),
    setConceptColor: (id, value, group) => write({ kind: 'concept.color', id, value }, group),
    setConceptBold: (id, value, group) => write({ kind: 'concept.bold', id, value }, group),
    setConceptItalic: (id, value, group) => write({ kind: 'concept.italic', id, value }, group),
    setConceptStrikethrough: (id, value, group) =>
      write({ kind: 'concept.strikethrough', id, value }, group),
    setConceptPosition: (id, value, group) => write({ kind: 'concept.position', id, value }, group),
    setConceptPositions: (updates, group) => write({ kind: 'concept.positions', updates }, group),
    connect: (source, target) => write({ kind: 'relation.connect', source, target }),
    reconnectRelation: (id, source, target) =>
      write({ kind: 'relation.reconnect', id, source, target }),
    setRelationType: (id, typeId) => write({ kind: 'relation.type', id, typeId }),
    createRelationType: (id, label) =>
      write({ kind: 'relation.type.create', id, typeId: createId(), label }),
    removeRelation: (id) => write({ kind: 'relation.remove', id }),
    setRelationBend: (id, value, group) => write({ kind: 'relation.bend', id, value }, group),
    createMap: async (name, conceptIds) => {
      const id = createId()
      await write({ kind: 'map.create', id, name, conceptIds })
      return id
    },
    setMapNotes: (id, value, group) => write({ kind: 'map.notes', id, value }, group),
    setMapMembership: (mapId, conceptId, included) =>
      write({ kind: 'map.membership', mapId, conceptId, included }),
  }
}

import { z } from 'zod'
import {
  conceptSchema,
  graphSchema,
  iriSchema,
  presentationSchema,
  relationBendSchema,
  relationTypeSchema,
} from '@nesso-how/schema'
import { orderSchema } from './order.ts'
import { joinProgress, type Progress } from './clock.ts'

const workspaceId = z.string().min(1)
const name = z.string().min(1)
const concept = z.strictObject({ kind: z.literal('concept'), id: iriSchema })
const map = z.strictObject({ kind: z.literal('map'), id: workspaceId })
const edge = graphSchema.shape.relations.element.shape
const plugin = z.strictObject({
  kind: z.literal('plugin'),
  pluginId: z.string().min(1).max(214),
  local: z.boolean(),
  scope: z.discriminatedUnion('kind', [concept, map]).optional(),
  key: z.string().min(1).max(128),
})

export const noteTargetSchema = z.discriminatedUnion('kind', [concept, map])
export const targetSchema = z.discriminatedUnion('kind', [
  concept,
  map,
  z.strictObject({ kind: z.literal('type'), id: relationTypeSchema.shape.id }),
  z.strictObject({ kind: z.literal('relation'), ...edge }),
  z.strictObject({ kind: z.literal('group'), id: workspaceId }),
  z.strictObject({ kind: z.literal('pin'), mapId: workspaceId }),
  z.strictObject({ kind: z.literal('member'), mapId: workspaceId, id: iriSchema }),
  z
    .strictObject({ kind: z.literal('bend'), mapId: workspaceId, ...edge })
    .refine(({ source, target }) => source !== target, 'Self-relations cannot be bent'),
  plugin,
])
export type Target = z.infer<typeof targetSchema>
type NoteTarget = z.infer<typeof noteTargetSchema>

export const isNoteTarget = (target: Target): target is NoteTarget =>
  target.kind === 'concept' || target.kind === 'map'

export function targetKey(target: Target): string {
  switch (target.kind) {
    case 'relation':
    case 'bend':
      return JSON.stringify([
        target.kind,
        'mapId' in target ? target.mapId : null,
        target.source,
        target.predicate,
        target.target,
      ])
    case 'member':
      return JSON.stringify([target.kind, target.mapId, target.id])
    case 'pin':
      return JSON.stringify([target.kind, target.mapId])
    case 'plugin':
      return JSON.stringify([
        target.kind,
        target.pluginId,
        target.local,
        target.scope?.kind ?? null,
        target.scope?.id ?? null,
        target.key,
      ])
    default:
      return JSON.stringify([target.kind, target.id])
  }
}

export const notesSchema = z.string().nullable()

export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json }
const isJsonScalar = (value: unknown) =>
  value === null ||
  typeof value === 'string' ||
  typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value))

const isJson = (value: unknown, depth = 0): value is Json => {
  if (depth > 26) return false
  if (value === null || typeof value !== 'object') return isJsonScalar(value)
  const array = Array.isArray(value)
  if (!array && Object.getPrototypeOf(value) !== Object.prototype) return false
  const children: unknown[] = array ? Array.from(value) : Object.values(value)
  const keyCount = children.length + Number(array)
  return (
    Reflect.ownKeys(value).length === keyCount && children.every((item) => isJson(item, depth + 1))
  )
}
export const jsonSchema = z
  .custom<Json>(isJson, 'Expected bounded JSON data')
  .transform((value) => JSON.parse(JSON.stringify(value)) as Json)

const presentation = presentationSchema.shape
export const fieldSchemas = {
  concept: z.strictObject({ label: conceptSchema.shape.label, notes: notesSchema.optional() }),
  type: z.strictObject({ label: relationTypeSchema.shape.label }),
  relation: z.strictObject({}),
  map: z.strictObject({
    name,
    order: orderSchema,
    groupId: workspaceId.nullable().optional(),
    notes: notesSchema.optional(),
  }),
  group: z.strictObject({ name, order: orderSchema }),
  pin: z.strictObject({ order: orderSchema }),
  member: z.strictObject({
    position: presentation.position,
    color: presentation.color.unwrap().nullable().optional(),
    bold: presentation.bold.unwrap().nullable().optional(),
    italic: presentation.italic.unwrap().nullable().optional(),
    strikethrough: presentation.strikethrough.unwrap().nullable().optional(),
  }),
  bend: z.strictObject({ bend: relationBendSchema.shape.bend }),
  plugin: z.strictObject({ value: z.strictObject({ data: jsonSchema }).nullable() }),
}
const patchSchemas = {
  concept: fieldSchemas.concept.partial(),
  type: fieldSchemas.type.partial(),
  relation: fieldSchemas.relation,
  map: fieldSchemas.map.partial(),
  group: fieldSchemas.group.partial(),
  pin: fieldSchemas.pin.partial(),
  member: fieldSchemas.member.partial(),
  bend: fieldSchemas.bend.partial(),
  plugin: fieldSchemas.plugin,
}

export const validFields = (target: Target, fields: unknown, create = false): boolean =>
  (create ? fieldSchemas : patchSchemas)[target.kind].safeParse(fields).success

function dependencies(target: Target): Target[] {
  switch (target.kind) {
    case 'plugin':
      return target.scope ? [target.scope] : []
    case 'pin':
      return [{ kind: 'map', id: target.mapId }]
    case 'member':
      return [
        { kind: 'map', id: target.mapId },
        { kind: 'concept', id: target.id },
      ]
    case 'relation':
      return [
        { kind: 'concept', id: target.source },
        { kind: 'concept', id: target.target },
        { kind: 'type', id: target.predicate },
      ]
    case 'bend': {
      const { source, predicate, target: end, mapId } = target
      return [
        { kind: 'relation', source, predicate, target: end },
        { kind: 'member', mapId, id: source },
        { kind: 'member', mapId, id: end },
        { kind: 'map', id: mapId },
        { kind: 'type', id: predicate },
        { kind: 'concept', id: source },
        { kind: 'concept', id: end },
      ]
    }
    default:
      return []
  }
}

export const epochOf = (target: Target, deleted: (key: string) => Progress | undefined): Progress =>
  dependencies(target).reduce(
    (epoch, parent) => joinProgress(epoch, deleted(targetKey(parent)) ?? {}),
    deleted(targetKey(target)) ?? {},
  )

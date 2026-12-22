import { z } from 'zod'
import { parsePluginStorageRecord } from '@nesso-how/plugin/runtime'
import type { Operation, Target } from '@nesso-how/sync'
import { pluginIdSchema } from '../store/plugin-storage.ts'
import {
  maxConceptLabelLength,
  maxRelationLabelLength,
  workspaceFieldsSchema,
} from '../store/settings.ts'

const name = workspaceFieldsSchema.shape.mapGroups.element.shape.name

// Store limits that the merge engine's own field schemas do not enforce.
const limits: Partial<Record<Target['kind'], Record<string, z.ZodType>>> = {
  concept: { label: z.string().max(maxConceptLabelLength) },
  type: { label: z.string().max(maxRelationLabelLength) },
  map: { name },
  group: { name },
}

const validPluginValue = (target: Extract<Target, { kind: 'plugin' }>, value: unknown) => {
  if (!pluginIdSchema.safeParse(target.pluginId).success) return false
  if (value === null) return true
  try {
    parsePluginStorageRecord({
      key: target.key,
      ...(target.scope && { scope: target.scope }),
      value: (value as { data: unknown }).data,
    })
    return true
  } catch {
    return false
  }
}

// Whether a parsed operation from another device holds only values the store accepts.
export function validRemoteOperation(operation: Operation): boolean {
  return operation.payload.changes.every((change) => {
    if (change.action !== 'create' && change.action !== 'patch') return true
    const { target, fields } = change
    if (target.kind === 'plugin') return validPluginValue(target, fields.value)
    return Object.entries(limits[target.kind] ?? {}).every(
      ([field, schema]) => !(field in fields) || schema.safeParse(fields[field]).success,
    )
  })
}

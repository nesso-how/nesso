import { z } from 'zod'
import {
  isActionShortcut,
  shortcutActions,
  type PanelSizes,
  type Preferences,
  type ShortcutAction,
  textLimits,
  type WorkspaceState,
} from '@nesso-how/core'
import { isLocale } from '@nesso-how/i18n'
import { NessoError, validationIssues } from '@nesso-how/errors'
import { relationBendSchema, conceptMapMemberSchema } from '@nesso-how/schema'
import { sectionIds } from './types.ts'
import { appearances } from '../../shared/appearance.ts'

export const defaultPanels: PanelSizes = { explorerWidth: 180, inspectorWidth: 210 }
export const defaultCanvasTabOrder: readonly string[] = ['@nesso-how/review:review']
export const panelLimits = {
  explorerWidth: { min: 180, max: 480 },
  inspectorWidth: { min: 200 },
} as const
export const maxMapNameLength = textLimits.mapName
export const maxConceptLabelLength = textLimits.conceptLabel
export const maxRelationLabelLength = textLimits.relationLabel

export const fail = (path: string, message: string): never => {
  throw new NessoError([{ path, message }])
}

export function parseSettings<T extends z.ZodType>(
  schema: T,
  value: unknown,
  prefix = '',
): z.output<T> {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new NessoError(validationIssues(parsed.error.issues, prefix))
  return parsed.data
}

const viewportSchema = z.strictObject({ x: z.number(), y: z.number(), zoom: z.number().positive() })
const mapSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(maxMapNameLength),
  notes: z.string().optional(),
  members: z
    .array(conceptMapMemberSchema)
    .refine(
      (members) => new Set(members.map(({ id }) => id)).size === members.length,
      'Duplicate concept id',
    ),
  groupId: z.string().min(1).optional(),
  relationBends: z.array(relationBendSchema).optional(),
})
export const workspaceFieldsSchema = z.strictObject({
  activeMapId: z.string().nullable(),
  maps: z.array(mapSchema),
  pinnedMapIds: z
    .array(mapSchema.shape.id)
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate map id'),
  mapGroups: z.array(z.strictObject({ id: mapSchema.shape.id, name: mapSchema.shape.name })),
  collapsedMapGroupIds: z
    .array(mapSchema.shape.id)
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate group id')
    .optional(),
  graphFilterTerms: z
    .array(
      z.strictObject({
        kind: z.enum(['map', 'group']),
        id: mapSchema.shape.id.nullable(),
        exclude: z.boolean(),
      }),
    )
    .min(1)
    .refine(
      (terms) =>
        new Set(terms.map(({ kind, id }) => JSON.stringify([kind, id]))).size === terms.length,
      'Duplicate filter term',
    )
    .optional(),
  collapsedFilterGroupIds: z
    .array(mapSchema.shape.id.nullable())
    .min(1)
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate group id')
    .optional(),
  viewports: z.record(z.string().min(1), viewportSchema),
})

type Report = (path: (string | number)[], message: string) => void

const checkKnown = (
  report: Report,
  known: ReadonlySet<string>,
  message: string,
  path: string,
  ids: readonly (string | null)[] = [],
) => {
  for (const [index, id] of ids.entries())
    if (id !== null && !known.has(id)) report([path, index], message)
}

const checkFilterTerms = (
  report: Report,
  maps: ReadonlySet<string>,
  groups: ReadonlySet<string>,
  terms: WorkspaceState['graphFilterTerms'] = [],
) => {
  for (const [index, { kind, id }] of terms.entries()) {
    const map = kind === 'map'
    if (id !== null && !(map ? maps : groups).has(id))
      report(['graphFilterTerms', index, 'id'], map ? 'Unknown map' : 'Unknown group')
  }
}

const checkReferences = (workspace: WorkspaceState, report: Report): void => {
  const groupIds = new Set<string>()
  for (const [index, group] of workspace.mapGroups.entries()) {
    if (groupIds.has(group.id)) report(['mapGroups', index, 'id'], 'Duplicate group id')
    groupIds.add(group.id)
  }
  checkKnown(
    report,
    groupIds,
    'Unknown group',
    'collapsedMapGroupIds',
    workspace.collapsedMapGroupIds,
  )
  checkKnown(
    report,
    groupIds,
    'Unknown group',
    'collapsedFilterGroupIds',
    workspace.collapsedFilterGroupIds,
  )
  const ids = new Set<string>()
  for (const [index, map] of workspace.maps.entries()) {
    if (ids.has(map.id)) report(['maps', index, 'id'], 'Duplicate map id')
    ids.add(map.id)
    if (map.groupId !== undefined && !groupIds.has(map.groupId))
      report(['maps', index, 'groupId'], 'Unknown group')
  }
  if (workspace.activeMapId !== null && !ids.has(workspace.activeMapId))
    report(['activeMapId'], 'Unknown map')
  checkKnown(report, ids, 'Unknown map', 'pinnedMapIds', workspace.pinnedMapIds)
  checkFilterTerms(report, ids, groupIds, workspace.graphFilterTerms)
}

export const validReferences = (workspace: WorkspaceState): boolean => {
  let valid = true
  checkReferences(workspace, () => {
    valid = false
  })
  return valid
}

const workspaceSchema = workspaceFieldsSchema.superRefine((workspace, context) =>
  checkReferences(workspace, (path, message) =>
    context.addIssue({ code: 'custom', path, message }),
  ),
) satisfies z.ZodType<WorkspaceState>

export const preferencesSchema = z.strictObject({
  locale: z.custom<NonNullable<Preferences['locale']>>(isLocale, 'Unsupported locale').optional(),
  introSeen: z.boolean().optional(),
  mcpEnabled: z.boolean().optional(),
  disabledBundledExtensions: z
    .array(z.string().min(1))
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate plugin id')
    .optional(),
  canvasTabOrder: z
    .array(z.string().min(1))
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate tab id')
    .optional(),
  activeVocabId: z.string(),
  activeRendererId: z.string(),
  activeThemeId: z.string().default(''),
  panels: z.strictObject({
    explorerWidth: z.number().min(panelLimits.explorerWidth.min).max(panelLimits.explorerWidth.max),
    inspectorWidth: z.number().min(panelLimits.inspectorWidth.min),
  }),
  appearance: z.enum(appearances).optional(),
  relationGroups: z.boolean().optional(),
  collapsedSections: z
    .array(z.enum(sectionIds))
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate section id')
    .optional(),
  shortcuts: z
    .partialRecord(z.enum(shortcutActions), z.string())
    .superRefine((shortcuts, context) => {
      for (const [action, value] of Object.entries(shortcuts) as [ShortcutAction, string][])
        if (!isActionShortcut(action, value))
          context.addIssue({ code: 'custom', path: [action], message: 'Invalid shortcut' })
    })
    .optional(),
}) satisfies z.ZodType<Preferences>

export const parseWorkspace = (value: unknown): WorkspaceState =>
  parseSettings(workspaceSchema, value, 'workspace')

const sharedWorkspaceFields = { maps: true, pinnedMapIds: true, mapGroups: true } as const
const savedWorkspaceSchema = z
  .strictObject({
    workspace: workspaceFieldsSchema.pick(sharedWorkspaceFields),
    view: workspaceFieldsSchema.omit(sharedWorkspaceFields),
  })
  .superRefine(({ workspace, view }, context) =>
    checkReferences({ ...workspace, ...view }, (path, message) =>
      context.addIssue({
        code: 'custom',
        path: [String(path[0]) in sharedWorkspaceFields ? 'workspace' : 'view', ...path],
        message,
      }),
    ),
  )

// The document record keeps device-specific state in `view`, outside the workspace that sync shares.
export const splitWorkspace = ({ maps, pinnedMapIds, mapGroups, ...view }: WorkspaceState) => ({
  workspace: { maps, pinnedMapIds, mapGroups },
  view,
})

export const parseSavedWorkspace = (workspace: unknown, view: unknown): WorkspaceState => {
  const parsed = parseSettings(savedWorkspaceSchema, { workspace, view })
  return { ...parsed.workspace, ...parsed.view }
}
export const parsePreferences = (value: unknown): Preferences =>
  parseSettings(preferencesSchema, value, 'preferences')

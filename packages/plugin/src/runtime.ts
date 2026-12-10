import { z } from 'zod'
import {
  imageRenderOptions,
  renderedImage,
  type ImageRenderOptions,
  type RenderedImage,
} from './images.ts'
export type { ImageRenderOptions, RenderedImage } from './images.ts'
import { positionSchema, mapGraphSchema } from '@nesso-how/schema'
import type { ComponentType } from 'react'
import type {
  DeepReadonly,
  NessoOperation,
  Selection,
  WorkspaceMap,
  MapGraphSnapshot,
  VocabDefinition,
} from '@nesso-how/core'
import type { Locale } from '@nesso-how/i18n'
import { parseOrThrow, PluginError, pluginErrorCodes } from './errors.ts'
import {
  colorSchemes,
  parseDefinition,
  themeColors,
  vocabRelationType,
  type ColorScheme,
  type Definition,
} from './definitions.ts'
import {
  fileOpenOptions,
  fileOpenResult,
  fileSaveOptions,
  type FileOpenOptions,
  type FileOpenResult,
  type FileSaveOptions,
} from './files.ts'
import { createWriteCommands } from '@nesso-how/core'
import { localizedText, text, type LocalizedText } from './i18n.ts'
import { checkMessageSize } from './data.ts'
import {
  pluginStorageKey,
  pluginStorageRecord,
  pluginStorageRevision,
  pluginStorageSnapshot,
  type PluginStorage,
  type PluginStorageRecord,
} from './storage.ts'
export { checkMessageSize } from './data.ts'
export {
  parsePluginStorageKey,
  parsePluginStorageRecord,
  parsePluginStorageSnapshot,
  pluginStorageLimits,
} from './storage.ts'
export { resolvePluginText, type LocalizedText } from './i18n.ts'
export { parseOrThrow, PluginError } from './errors.ts'
export { parseDefinition, themeColors, type Definition } from './definitions.ts'
export {
  parseFileOptions,
  fileTextLimit,
  type FileOpenOptions,
  type FileSaveOptions,
  type FileOpenResult,
} from './files.ts'

export const runtimeLimits = {
  request: 32 * 1024 * 1024,
  snapshot: 64 * 1024 * 1024,
  pending: 64,
  deadline: 30_000,
  interaction: 300_000,
  initialization: 10_000,
  action: 120_000,
  heartbeat: 15_000,
} as const

export const badgeLimits = {
  value: 999_999,
  execution: 2_000,
  refresh: 15_000,
  rate: 1_000,
} as const

const actionBadgeResult = z.strictObject({
  value: z.number().int().min(0).max(badgeLimits.value).nullable(),
  refreshAt: z.number().int().min(0).max(8_640_000_000_000_000).optional(),
})

export type ActionBadgeInput = {
  readonly mapId: string | null
  readonly mapGraph: MapGraphSnapshot
  readonly records: readonly PluginStorageRecord[]
  readonly now: number
}
export type ActionBadgeResult = DeepReadonly<z.infer<typeof actionBadgeResult>>

export const parseActionBadgeResult = (value: unknown): ActionBadgeResult =>
  parseOrThrow(actionBadgeResult, value)
export const themeTokens = [
  ...themeColors,
  'font-sans',
  'font-mono',
  'radius-control',
  'radius-object',
  'duration-state',
] as const

const id = z.string().min(1).max(2048)
const position = positionSchema
const selection = z.array(z.strictObject({ kind: z.enum(['concept', 'relation']), id }))
const relationType = z.strictObject({ id, label: z.string() })
const locale = z.enum(['en', 'it', 'zh-CN'])
const operation = z.discriminatedUnion('kind', [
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
  z.strictObject({ kind: z.literal('concept.remove'), id }),
  z.strictObject({
    kind: z.literal('relation.connect'),
    source: id,
    target: id,
    type: relationType.optional(),
  }),
  z.strictObject({ kind: z.literal('relation.reconnect'), id, source: id, target: id }),
  z.strictObject({ kind: z.literal('relation.type'), id, typeId: id }),
  z.strictObject({ kind: z.literal('relation.type.create'), id, typeId: id, label: z.string() }),
  z.strictObject({ kind: z.literal('relation.remove'), id }),
  z.strictObject({ kind: z.literal('relation.bend'), id, value: z.number() }),
  z.strictObject({ kind: z.literal('document.reset'), id }),
  z.strictObject({ kind: z.literal('history.undo') }),
  z.strictObject({ kind: z.literal('history.redo') }),
  z.strictObject({ kind: z.literal('selection.set'), value: selection }),
  z.strictObject({ kind: z.literal('map.activate'), id: id.nullable() }),
  z.strictObject({ kind: z.literal('map.create'), id, name: z.string(), conceptIds: z.array(id) }),
  z.strictObject({ kind: z.literal('map.rename'), id, name: z.string() }),
  z.strictObject({ kind: z.literal('map.notes'), id, value: z.string() }),
  z.strictObject({ kind: z.literal('map.pin'), id, pinned: z.boolean() }),
  z.strictObject({
    kind: z.literal('map.membership'),
    mapId: id,
    conceptId: id,
    included: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('map.remove'), id }),
  ...(['vocab', 'theme'] as const).map((kind) =>
    z.strictObject({ kind: z.literal(`preferences.${kind}`), id }),
  ),
  z.strictObject({ kind: z.literal('preferences.locale'), value: locale }),
  z.strictObject({
    kind: z.literal('preferences.panels'),
    value: z.strictObject({ explorerWidth: z.number(), inspectorWidth: z.number() }),
  }),
  z.strictObject({
    kind: z.literal('preferences.section'),
    id: z.enum(['sidebar', 'sidebar.pinned-maps', 'sidebar.maps', 'inspector']),
    open: z.boolean(),
  }),
])

const options = z.strictObject({ historyGroup: id.optional() })
const metadata = z.strictObject({
  name: localizedText(128),
  description: localizedText(2048),
  documentation: localizedText(16_384),
})
const pluginI18n = z.object({ metadata }).catchall(localizedText(16_384))
export type PluginI18n = DeepReadonly<{
  metadata: z.infer<typeof metadata>
  [key: string]: LocalizedText | z.infer<typeof metadata>
}>

export function parsePluginI18n(value: unknown): PluginI18n {
  checkMessageSize(value, 64 * 1024)
  return parseOrThrow(pluginI18n, value, 'i18n.')
}

export const pluginApiVersion = '9.0'
const apiVersionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
const apiVersionParts = (value: string) => {
  const match = apiVersionPattern.exec(value)
  return match ? { major: Number(match[1]), minor: Number(match[2]) } : undefined
}

export function isPluginApiVersion(value: unknown): value is string {
  return typeof value === 'string' && apiVersionParts(value) !== undefined
}

export function supportsPluginApi(value: string, host: string = pluginApiVersion): boolean {
  const requested = apiVersionParts(value)
  const supported = apiVersionParts(host)!
  return (
    requested !== undefined &&
    requested.major === supported.major &&
    requested.minor <= supported.minor
  )
}

const manifestFields = {
  apiVersion: z
    .string()
    .regex(apiVersionPattern, 'Expected a "major.minor" plugin API version')
    .refine((value) => supportsPluginApi(value), {
      error: (issue) =>
        `Requires plugin API ${String(issue.input)}; this app supports plugin API ${pluginApiVersion}`,
    }),
}
const jsEntry = z
  .string()
  .max(240)
  .regex(/^(?:[\w-]+\/)*[\w-]+\.js$/)
const jsonEntry = z
  .string()
  .max(240)
  .regex(/^(?:[\w-]+\/)*[\w-]+\.json$/)
const pluginWriteKinds = [
  'concept.label',
  'concept.notes',
  'concept.color',
  'concept.bold',
  'concept.italic',
  'concept.strikethrough',
  'concept.position',
  'concept.positions',
  'concept.add',
  'concept.remove',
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
] as const
const operationDeclarations = z.array(z.enum(pluginWriteKinds))
const manifest = z
  .discriminatedUnion('kind', [
    z.strictObject({
      ...manifestFields,
      kind: z.literal('actions'),
      entry: jsEntry,
      writes: operationDeclarations,
      capabilities: z.array(z.enum(['files', 'images', 'notifications', 'storage', 'ui'])),
    }),
    ...(['theme', 'vocab'] as const).map((kind) =>
      z.strictObject({
        ...manifestFields,
        kind: z.literal(kind),
        entry: jsonEntry,
        writes: z.tuple([]),
        capabilities: z.tuple([]),
      }),
    ),
  ])
  .refine(
    (value) =>
      new Set(value.writes).size === value.writes.length &&
      new Set(value.capabilities).size === value.capabilities.length,
    'Declarations must be unique',
  )

export type PluginManifest = DeepReadonly<z.infer<typeof manifest>>

export function parsePluginManifest(value: unknown): z.infer<typeof manifest> {
  checkMessageSize(value, 64 * 1024)
  return parseOrThrow(manifest, value)
}
const envelope = { type: z.literal('request'), id: z.number().int().positive(), contextId: id }
const request = z.discriminatedUnion('method', [
  z.strictObject({
    ...envelope,
    method: z.literal('document.applyOperations'),
    params: z.strictObject({
      operations: z.array(operation).max(50_000),
      revision: z.number().int().nonnegative(),
      options: options.optional(),
    }),
  }),
  z.strictObject({
    ...envelope,
    method: z.literal('document.refresh'),
    params: z.strictObject({}),
  }),
  z.strictObject({ ...envelope, method: z.literal('storage.list'), params: z.strictObject({}) }),
  z.strictObject({
    ...envelope,
    method: z.literal('storage.set'),
    params: pluginStorageRecord.extend({ revision: pluginStorageRevision }),
  }),
  z.strictObject({
    ...envelope,
    method: z.literal('storage.delete'),
    params: pluginStorageKey.extend({ revision: pluginStorageRevision }),
  }),
  z.strictObject({
    ...envelope,
    method: z.literal('notifications.notify'),
    params: z.strictObject({
      tone: z.enum(['info', 'warning']),
      title: localizedText(256),
      description: localizedText(4096).optional(),
    }),
  }),
  z.strictObject({ ...envelope, method: z.literal('files.open'), params: fileOpenOptions }),
  z.strictObject({ ...envelope, method: z.literal('files.save'), params: fileSaveOptions }),
  z.strictObject({
    ...envelope,
    method: z.literal('images.renderCanvas'),
    params: imageRenderOptions,
  }),
])
const wireError = z.strictObject({
  code: z.enum(pluginErrorCodes),
  issues: z
    .array(z.strictObject({ path: text(256), message: text(2048) }))
    .min(1)
    .max(32),
  displayMessage: localizedText(2048).optional(),
})
const message = z.union([
  request,
  z.strictObject({ type: z.literal('panel-ready') }),
  z.strictObject({ type: z.literal('panel-mounting') }),
  z.strictObject({ type: z.literal('pong'), id: z.number().int().positive() }),
  z.strictObject({ type: z.literal('contribution'), value: z.unknown() }),
  z.strictObject({ type: z.literal('badge-result'), value: actionBadgeResult }),
  z.strictObject({ type: z.literal('close'), reason: z.string().max(2048) }),
  z.strictObject({ type: z.literal('complete'), ok: z.literal(true) }),
  z.strictObject({ type: z.literal('complete'), ok: z.literal(false), error: wireError }),
])
const actionDescriptor = z.strictObject({
  id: z
    .string()
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  label: localizedText(128),
  icon: z
    .string()
    .min(1)
    .max(32)
    .regex(/^[a-z]+(?:-[a-z]+)*$/)
    .optional(),
  ui: z.literal(true).optional(),
  badge: z.literal(true).optional(),
})
export const actionIconNames = [
  'arrow-right',
  'book-open',
  'clipboard-paste',
  'copy',
  'download',
  'file-down',
  'file-up',
  'folder',
  'glasses',
  'globe',
  'layers',
  'pencil',
  'play',
  'plus',
  'refresh',
  'repeat',
  'scissors',
  'search',
  'share',
  'sparkles',
  'upload',
  'zap',
] as const
export type ActionIconName = (typeof actionIconNames)[number]
const actionDescriptors = z
  .array(actionDescriptor)
  .min(1)
  .max(64)
  .refine(
    (value) => new Set(value.map(({ id }) => id)).size === value.length,
    'Action IDs must be unique',
  )
export type ActionDescriptor = DeepReadonly<z.infer<typeof actionDescriptor>>
export type ActionContribution = Omit<ActionDescriptor, 'ui' | 'badge'> & {
  readonly badge?: (input: ActionBadgeInput) => ActionBadgeResult | Promise<ActionBadgeResult>
} & (
    | { readonly ui: ComponentType<ActionContext>; readonly run?: never }
    | { readonly ui?: never; readonly run: (context: ActionContext) => void | Promise<void> }
  )

export function parseContribution(kind: 'theme' | 'vocab', value: unknown): Definition
export function parseContribution(kind: 'actions', value: unknown): readonly ActionDescriptor[]
export function parseContribution(
  kind: 'theme' | 'vocab' | 'actions',
  value: unknown,
): Definition | readonly ActionDescriptor[] {
  checkMessageSize(value, 1024 * 1024)
  if (kind === 'theme' || kind === 'vocab') return parseDefinition(kind, value)
  return parseOrThrow(actionDescriptors, value)
}

export type ActionState = {
  readonly revision: number
  readonly contextId: string
  readonly locale: Locale
  readonly theme: Readonly<Record<string, string>>
  readonly colorScheme: ColorScheme
  readonly conceptPlacementOffset: Readonly<{ x: number; y: number }>
  readonly mapGraph: MapGraphSnapshot
  readonly selected: Selection
  readonly workspace: {
    readonly activeMapId: string | null
    readonly maps: readonly (Pick<WorkspaceMap, 'id' | 'name' | 'notes'> & {
      readonly pinned: boolean
    })[]
  }
  readonly targetMapId: string | null
  readonly activeVocab: VocabDefinition | null
  readonly history: { readonly canUndo: boolean; readonly canRedo: boolean }
}

type WriteOptions = { readonly historyGroup?: string }
type PluginWrites = Omit<
  ReturnType<typeof createWriteCommands<Promise<void>, Promise<string>>>,
  | 'undo'
  | 'redo'
  | 'setMap'
  | 'setActiveVocab'
  | 'setActiveTheme'
  | 'setLocale'
  | 'setPanelSizes'
  | 'setSectionOpen'
  | 'createMap'
  | 'renameMap'
  | 'setMapPinned'
  | 'deleteMap'
>
export type ActionContext = {
  readonly mapId: string | null
  readonly document: PluginWrites & {
    readonly getState: () => ActionState
    readonly subscribe: (listener: () => void) => () => void
    readonly refresh: () => Promise<ActionState>
    readonly applyOperations: (
      operations: readonly NessoOperation[],
      options?: WriteOptions,
    ) => Promise<{ readonly revision: number; readonly changed: boolean }>
  }
  readonly notifications: {
    readonly notify: (value: {
      readonly tone: 'info' | 'warning'
      readonly title: LocalizedText
      readonly description?: LocalizedText
    }) => Promise<string>
  }
  readonly files: {
    readonly open: (options: FileOpenOptions) => Promise<FileOpenResult>
    readonly save: (options: FileSaveOptions) => Promise<{ readonly saved: boolean }>
  }
  readonly storage: PluginStorage
  readonly images: {
    readonly renderCanvas: (options: ImageRenderOptions) => Promise<RenderedImage>
  }
  readonly signal: AbortSignal
}

const actionStateSchema = z.strictObject({
  revision: z.number().int().nonnegative(),
  contextId: id,
  locale,
  theme: z.strictObject(
    Object.fromEntries(
      themeTokens.map((token) => [
        token,
        z
          .string()
          .max(512)
          .regex(/^[#\w\s.,()%/"'-]*$/),
      ]),
    ),
  ),
  colorScheme: z.enum(colorSchemes),
  conceptPlacementOffset: position,
  mapGraph: mapGraphSchema,
  selected: selection,
  targetMapId: id.nullable(),
  activeVocab: z
    .strictObject({ id, relationTypes: z.array(vocabRelationType), defaultTypeId: id })
    .nullable(),
  history: z.strictObject({ canUndo: z.boolean(), canRedo: z.boolean() }),
  workspace: z.strictObject({
    activeMapId: id.nullable(),
    maps: z.array(
      z.strictObject({ id, name: z.string(), notes: z.string().optional(), pinned: z.boolean() }),
    ),
  }),
})
const reply = z.union([
  z.strictObject({ type: z.literal('ping'), id: z.number().int().positive() }),
  z.strictObject({ type: z.literal('state'), state: actionStateSchema }),
  z.strictObject({
    type: z.literal('response'),
    id: z.number().int().positive(),
    ok: z.literal(true),
    value: z.unknown(),
  }),
  z.strictObject({
    type: z.literal('response'),
    id: z.number().int().positive(),
    ok: z.literal(false),
    error: wireError,
  }),
  z.strictObject({ type: z.literal('close'), reason: z.string().max(2048) }),
])
type RequestMethod = z.infer<typeof request>['method']
const results = {
  'document.applyOperations': z.strictObject({
    revision: z.number().int().nonnegative(),
    changed: z.boolean(),
  }),
  'document.refresh': z.null(),
  'storage.list': pluginStorageSnapshot,
  'storage.set': z.strictObject({ revision: pluginStorageRevision, changed: z.boolean() }),
  'storage.delete': z.strictObject({ revision: pluginStorageRevision, changed: z.boolean() }),
  'notifications.notify': id,
  'files.open': fileOpenResult,
  'files.save': z.strictObject({ saved: z.boolean() }),
  'images.renderCanvas': renderedImage,
} satisfies Record<RequestMethod, z.ZodType>

export function parsePluginMessage(value: unknown): z.infer<typeof message> {
  checkMessageSize(value, runtimeLimits.request)
  return parseOrThrow(message, value)
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function createPluginClient(port: MessagePort, initial: unknown) {
  let state: ActionState = parseOrThrow(actionStateSchema, initial)
  let readRevision = state.revision
  let storageRevision: number | undefined
  let sequence = 0
  const listeners = new Set<() => void>()
  const controller = new AbortController()
  const pending = new Map<
    number,
    {
      method: RequestMethod
      resolve: (value: unknown) => void
      reject: (error: PluginError) => void
      timer: ReturnType<typeof setTimeout>
    }
  >()
  const close = () => {
    if (controller.signal.aborted) return
    controller.abort()
    for (const request of pending.values()) {
      clearTimeout(request.timer)
      request.reject(
        new PluginError('closed', [
          {
            path: 'channel',
            message: 'Plugin channel closed; pending effects may already have completed',
          },
        ]),
      )
    }
    pending.clear()
    listeners.clear()
    port.postMessage({ type: 'close', reason: 'Plugin client closed' })
    port.close()
  }
  const call = async <T>(method: RequestMethod, params: unknown): Promise<T> => {
    if (controller.signal.aborted)
      return Promise.reject(
        new PluginError('closed', [{ path: 'channel', message: 'Plugin channel closed' }]),
      )
    if (pending.size >= runtimeLimits.pending)
      return Promise.reject(
        new PluginError('failed', [{ path: 'channel', message: 'Too many pending requests' }]),
      )
    const id = ++sequence
    const value = { type: 'request', id, contextId: state.contextId, method, params }
    parsePluginMessage(value)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        close,
        method.startsWith('files.') ? runtimeLimits.interaction : runtimeLimits.deadline,
      )
      pending.set(id, { method, resolve: (value) => resolve(value as T), reject, timer })
      port.postMessage(value)
    })
  }
  port.onmessage = ({ data: value, ports }) => {
    if (controller.signal.aborted) return
    if (ports.length) {
      close()
      return
    }
    const parsed = reply.safeParse(value)
    if (!parsed.success) {
      console.error(
        new PluginError(
          'invalid-input',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        ).message,
      )
      close()
      return
    }
    const data = parsed.data
    if (data.type === 'ping') {
      port.postMessage({ type: 'pong', id: data.id })
      return
    }
    if (data.type === 'close') {
      close()
      return
    }
    if (data.type === 'state' && data.state.revision > state.revision) {
      state = data.state
      for (const listener of listeners) {
        try {
          listener()
        } catch {
          console.error(
            new PluginError('failed', [
              { path: 'subscriber', message: 'Plugin state subscriber failed' },
            ]),
          )
        }
      }
    }
    if (data.type !== 'response') return
    const request = pending.get(data.id)
    if (!request) return
    if (data.ok && !results[request.method].safeParse(data.value).success) {
      close()
      return
    }
    pending.delete(data.id)
    clearTimeout(request.timer)
    if (data.ok) request.resolve(data.value)
    else
      request.reject(new PluginError(data.error.code, data.error.issues, data.error.displayMessage))
  }
  port.onmessageerror = close
  port.start()
  const getState = () => {
    readRevision = state.revision
    return state
  }
  const applyOperations: ActionContext['document']['applyOperations'] = async (
    operations,
    options,
  ) => {
    const result = await call<{ readonly revision: number; readonly changed: boolean }>(
      'document.applyOperations',
      { operations, revision: readRevision, ...(options ? { options } : {}) },
    )
    readRevision = Math.max(readRevision, result.revision)
    return result
  }
  const {
    undo: _undo,
    redo: _redo,
    setMap: _map,
    setActiveVocab: _vocab,
    setActiveTheme: _theme,
    setLocale: _locale,
    setPanelSizes: _panels,
    setSectionOpen: _section,
    createMap: _createMap,
    renameMap: _renameMap,
    setMapPinned: _pin,
    deleteMap: _deleteMap,
    ...writes
  } = createWriteCommands(
    async (operations, options) => {
      await applyOperations(operations, options)
    },
    async (id, committed) => {
      await committed
      return id
    },
  )
  const listStorage: PluginStorage['list'] = async () => {
    const snapshot = await call<z.infer<typeof pluginStorageSnapshot>>('storage.list', {})
    storageRevision = Math.max(storageRevision ?? 0, snapshot.revision)
    return snapshot.records
  }
  const mutateStorage = async (
    method: 'storage.set' | 'storage.delete',
    params: Omit<PluginStorageRecord, 'value'> & { readonly value?: unknown },
  ) => {
    if (storageRevision === undefined) await listStorage()
    const result = await call<{ readonly revision: number; readonly changed: boolean }>(method, {
      ...params,
      revision: storageRevision,
    })
    storageRevision = Math.max(storageRevision ?? 0, result.revision)
    return result.changed
  }
  const context: ActionContext = {
    mapId: state.targetMapId,
    document: {
      ...writes,
      getState,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      refresh: async () => {
        await call('document.refresh', {})
        return getState()
      },
      applyOperations,
    },
    notifications: { notify: (value) => call('notifications.notify', value) },
    images: { renderCanvas: (options) => call('images.renderCanvas', options) },
    files: {
      open: (options) => call('files.open', options),
      save: (options) => call('files.save', options),
    },
    storage: {
      list: listStorage,
      set: (key, value, scope) =>
        mutateStorage('storage.set', scope === undefined ? { key, value } : { key, value, scope }),
      delete: (key, scope) =>
        mutateStorage('storage.delete', scope === undefined ? { key } : { key, scope }),
    },
    signal: controller.signal,
  }
  return {
    context,
    close,
    getPresentation: (): Pick<ActionState, 'theme' | 'colorScheme' | 'locale'> => ({
      theme: state.theme,
      colorScheme: state.colorScheme,
      locale: state.locale,
    }),
  }
}

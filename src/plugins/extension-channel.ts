import {
  checkMessageSize,
  parseContribution,
  PluginError,
  resolvePluginText,
  runtimeLimits,
  type ExtensionDescriptors,
  type ExtensionState,
  type FileOpenOptions,
  type FileOpenResult,
  type FileSaveOptions,
  type ImageRenderOptions,
  type RenderedImage,
} from '@nesso-how/plugin/runtime'
import { relationKey } from '@nesso-how/schema'
import type { PluginOperation } from '@nesso-how/plugin'
import type { HostStore } from '../store/types.ts'
import { NessoError } from '@nesso-how/errors'
import { materialize } from '../store/operations.ts'
import { findPluginStorage } from '../store/plugin-storage.ts'
import { listenPluginPort, type PluginMessage } from './messages.ts'

type Grant = {
  readonly pluginId: string
  readonly local: boolean
  readonly writes: readonly PluginOperation['kind'][]
  readonly capabilities: readonly string[]
  readonly mode?: 'panel'
  readonly invocation?: {
    readonly contributionId: string
    readonly mapId: string | null
    readonly descriptors: ExtensionDescriptors
  }
}

const mapScopedKinds = new Set<PluginOperation['kind']>([
  'concept.delete',
  'concept.position',
  'concept.positions',
  'concept.color',
  'concept.bold',
  'concept.italic',
  'concept.strikethrough',
  'relation.bend',
])

export function connectExtensionChannel(
  port: MessagePort,
  store: HostStore,
  grant: Grant,
  base: { readonly contextId: string } & Pick<ExtensionState, 'locale' | 'theme' | 'colorScheme'>,
  effects: {
    files: {
      open: (options: FileOpenOptions) => Promise<FileOpenResult>
      save: (options: FileSaveOptions) => Promise<{ saved: boolean }>
    }
    notify: (value: { tone: 'info' | 'warning'; title: string; description?: string }) => string
    dismiss: (id: string) => void
    discovered: (descriptors: ExtensionDescriptors) => void
    activated: () => void
    unresponsive?: () => void
    complete: () => void
    failed: (error: PluginError) => void
    presentation?: () => Pick<ExtensionState, 'theme' | 'colorScheme'>
    renderImage?: (
      mapId: string | null,
      options: ImageRenderOptions,
      signal: AbortSignal,
    ) => Promise<RenderedImage>
  },
) {
  const controller = new AbortController()
  const allowed = new Set(grant.writes)
  const capabilities = new Set(grant.capabilities)
  const pending = new Set<ReturnType<typeof setTimeout>>()
  const notifications: { id: string; tone: 'info' | 'warning' }[] = []
  const instanceId = crypto.randomUUID()
  const target = grant.invocation?.mapId ?? null
  const documentId = store.getState().documentId
  let previous = store.getState()
  let revision = 0
  let registered = false
  let running = false
  let interaction = false
  let rendering = false
  let remaining = runtimeLimits.command as number
  let started = 0
  let waiting = 0
  let commandTimer: ReturnType<typeof setTimeout> | undefined
  let committing = false
  let release: (() => void) | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let ping = 0
  let pong = 0
  let phase: 'load' | 'mount' | 'runtime' = 'load'
  let notificationBudget = { start: Date.now(), count: 0 }
  function fail(code: string, message: string): never {
    throw new PluginError(code, [{ path: 'extension', message }])
  }
  const snapshot = (): ExtensionState => {
    const state = store.getState()
    const mapGraph = materialize(state.graph, { ...state.workspace, activeMapId: target })
    const concepts = new Set(mapGraph.concepts.map(({ id }) => id))
    const relations = mapGraph.relations.map((relation) => ({
      ...relation,
      id: relationKey(relation),
    }))
    const relationIds = new Set(relations.map(({ id }) => id))
    return {
      theme: base.theme,
      colorScheme: base.colorScheme,
      ...effects.presentation?.(),
      locale: state.preferences.locale ?? base.locale,
      workspace: {
        activeMapId: state.workspace.activeMapId,
        maps: state.workspace.maps.map(({ id, name, notes }) => ({
          id,
          name,
          ...(notes === undefined ? {} : { notes }),
          pinned: state.workspace.pinnedMapIds.includes(id),
        })),
      },
      targetMapId: target,
      mapGraph: { ...mapGraph, relations },
      selected: state.selected.filter(({ kind, id }) =>
        (kind === 'concept' ? concepts : relationIds).has(id),
      ),
      activeVocab: state.vocabs.find(({ id }) => id === state.preferences.activeVocabId) ?? null,
    }
  }
  const invocation = (state: ExtensionState) => ({ contextId: base.contextId, revision, state })
  const sendState = () => {
    const state = snapshot()
    checkMessageSize(state, runtimeLimits.snapshot)
    if (!controller.signal.aborted) port.postMessage({ type: 'state', revision, state })
  }
  const fields = (value: ReturnType<typeof store.getState>) => [
    value.graph,
    value.selected,
    value.workspace.activeMapId,
    value.workspace.maps,
    value.preferences.locale,
    value.preferences.activeVocabId,
    value.vocabs,
  ]
  const track = (state: ReturnType<typeof store.getState>) => {
    const before = fields(previous)
    const changed = fields(state).some((value, index) => value !== before[index])
    previous = state
    if (changed) revision++
    return changed
  }
  const unsubscribe = store.subscribe(() => {
    const state = store.getState()
    if (!grant.invocation) {
      previous = state
      return
    }
    if (
      state.documentEpoch !== previous.documentEpoch ||
      state.documentId !== documentId ||
      (target !== null && !state.workspace.maps.some(({ id }) => id === target))
    ) {
      failed(
        new PluginError('stale-context', [
          { path: 'extension', message: 'The extension document or target map changed' },
        ]),
      )
      return
    }
    if (track(state) && !controller.signal.aborted) {
      try {
        if (running) sendState()
      } catch {
        failed(
          new PluginError('failed', [
            { path: 'state', message: 'Could not deliver extension state' },
          ]),
        )
      }
    }
  })
  const close = (completed = false) => {
    if (controller.signal.aborted) return
    running = false
    controller.abort()
    unsubscribe()
    clearTimeout(initialization)
    clearTimeout(commandTimer)
    clearInterval(heartbeat)
    for (const timer of pending) clearTimeout(timer)
    pending.clear()
    for (const { id, tone } of notifications) if (!completed || tone !== 'info') effects.dismiss(id)
    const end = () => {
      port.postMessage({ type: 'close', reason: 'Extension instance closed' })
      port.close()
    }
    // A store subscriber can close a panel during a write from that panel. Send the reply first.
    if (committing) release = end
    else end()
  }
  const commit = (...args: Parameters<typeof store.applyOperations>) => {
    committing = true
    try {
      store.applyOperations(...args)
      track(store.getState())
    } finally {
      committing = false
    }
  }
  const failed = (error: PluginError) => {
    if (!controller.signal.aborted) {
      close()
      effects.failed(error)
    }
  }
  const initialization = setTimeout(
    () =>
      failed(
        new PluginError('timeout', [
          {
            path: 'extension',
            message: `Extension initialization timed out (${grant.pluginId})`,
          },
        ]),
      ),
    runtimeLimits.initialization,
  )
  const resume = () => {
    if (grant.mode === 'panel') return
    started = Date.now()
    commandTimer = setTimeout(
      () =>
        failed(
          new PluginError('timeout', [{ path: 'command', message: 'Command execution timed out' }]),
        ),
      Math.max(0, remaining),
    )
  }
  const assertCurrent = (context: string) => {
    if (controller.signal.aborted) fail('closed', 'Extension channel closed')
    if (!running) fail('denied', 'Extension effects are disabled')
    if (context !== base.contextId) fail('stale-context', 'Extension context changed')
  }
  const execute = async (message: Extract<PluginMessage, { type: 'request' }>) => {
    assertCurrent(message.contextId)
    if (message.method === 'document.refresh') {
      sendState()
      return null
    }
    if (message.method === 'document.applyOperations') {
      const { operations, revision: expectedRevision, options } = message.params
      if (operations.some(({ kind }) => !allowed.has(kind)))
        fail('denied', 'Operation not declared')
      if (expectedRevision !== revision) fail('stale-state', 'Snapshot changed before commit')
      if (
        store.getState().workspace.activeMapId !== target &&
        operations.some(
          (operation) =>
            mapScopedKinds.has(operation.kind) ||
            (operation.kind === 'relation.connect' && operation.bend !== undefined),
        )
      )
        fail('stale-context', 'The active map changed')
      const before = revision
      const scoped = operations.map((operation) =>
        operation.kind === 'concept.delete' ? { ...operation, mapId: target } : operation,
      )
      commit(scoped, {
        historyGroup: options?.historyGroup ? `${instanceId}:${options.historyGroup}` : undefined,
        useSelectionForNewConcepts: false,
      })
      if (before === revision) sendState()
      return { revision, changed: revision !== before }
    }
    if (
      message.method === 'storage.list' ||
      message.method === 'storage.set' ||
      message.method === 'storage.delete'
    ) {
      if (!capabilities.has('storage')) fail('denied', 'Capability not declared')
      const snapshot = () => {
        const entry = findPluginStorage(store.getState().pluginStorage, grant.pluginId, grant.local)
        return { revision: entry?.revision ?? 0, records: entry?.records ?? [] }
      }
      if (message.method === 'storage.list') return snapshot()
      const { pluginId, local } = grant
      const before = snapshot().revision
      if (message.method === 'storage.set') {
        const { revision, ...record } = message.params
        commit([{ kind: 'plugin-storage.set', pluginId, local, documentId, revision, record }])
      } else {
        const { revision, ...key } = message.params
        commit([{ kind: 'plugin-storage.delete', pluginId, local, documentId, revision, key }])
      }
      const revision = snapshot().revision
      return { revision, changed: revision !== before }
    }
    if (message.method === 'notifications.notify') {
      if (!capabilities.has('notifications')) fail('denied', 'Capability not declared')
      if (Date.now() - notificationBudget.start >= 60_000)
        notificationBudget = { start: Date.now(), count: 0 }
      if (++notificationBudget.count > 10) fail('denied', 'Notification rate limit exceeded')
      if (notifications.length === 5) effects.dismiss(notifications.shift()!.id)
      const locale = store.getState().preferences.locale ?? base.locale
      const { tone, title, description } = message.params
      const id = effects.notify({
        tone,
        title: resolvePluginText(title, locale),
        ...(description ? { description: resolvePluginText(description, locale) } : {}),
      })
      notifications.push({ id, tone: message.params.tone })
      return null
    }
    if (message.method === 'images.renderCanvas') {
      if (!capabilities.has('images')) fail('denied', 'Capability not declared')
      if (!effects.renderImage) fail('unavailable', 'Image rendering is unavailable')
      if (rendering) fail('unavailable', 'Another image render is pending')
      rendering = true
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(runtimeLimits.deadline),
      ])
      try {
        const result = await effects.renderImage!(target, message.params, signal)
        assertCurrent(message.contextId)
        return result
      } finally {
        rendering = false
      }
    }
    if (!capabilities.has('files')) fail('denied', 'Capability not declared')
    if (interaction) fail('unavailable', 'Another host interaction is pending')
    interaction = true
    if (grant.mode !== 'panel') remaining -= Date.now() - started
    clearTimeout(commandTimer)
    const began = Date.now()
    try {
      const result =
        message.method === 'files.open'
          ? await effects.files.open(message.params)
          : await effects.files.save(message.params)
      assertCurrent(message.contextId)
      return result
    } finally {
      waiting += Date.now() - began
      interaction = false
      if (!controller.signal.aborted) {
        if (grant.mode !== 'panel' && waiting > runtimeLimits.interaction)
          failed(
            new PluginError('timeout', [
              { path: 'command', message: 'Command host interaction budget exceeded' },
            ]),
          )
        else resume()
      }
    }
  }
  const handle = async (message: PluginMessage) => {
    if (message.type === 'pong') {
      if (grant.mode !== 'panel' || phase !== 'runtime' || message.id !== ping || pong === ping)
        fail('invalid-input', 'Unexpected heartbeat')
      pong = message.id
      return
    }
    if (message.type === 'panel-mounting') {
      if (grant.mode !== 'panel' || !running || phase !== 'load')
        fail('invalid-input', 'Unexpected panel mount')
      phase = 'mount'
      return
    }
    if (message.type === 'panel-ready') {
      if (
        grant.mode !== 'panel' ||
        !grant.invocation ||
        !capabilities.has('panels') ||
        !grant.invocation.descriptors.panels.some(
          ({ id }) => id === grant.invocation!.contributionId,
        )
      )
        fail('denied', 'Panel not authorized')
      if (!running) {
        running = true
        const state = snapshot()
        checkMessageSize(state, runtimeLimits.snapshot)
        port.postMessage({
          type: 'invoke',
          contributionId: grant.invocation.contributionId,
          ...invocation(state),
        })
      } else {
        if (phase !== 'mount') fail('invalid-input', 'Unexpected panel initialization')
        phase = 'runtime'
        clearTimeout(initialization)
        effects.activated()
        heartbeat = setInterval(() => {
          if (ping !== pong) {
            effects.unresponsive?.()
            failed(
              new PluginError('timeout', [
                { path: 'panel', message: 'Plugin panel stopped responding' },
              ]),
            )
            return
          }
          port.postMessage({ type: 'ping', id: ++ping })
        }, runtimeLimits.heartbeat)
      }
      return
    }
    if (message.type === 'contribution') {
      if (grant.mode === 'panel') fail('denied', 'Panel discovery is disabled')
      if (registered) fail('invalid-input', 'Repeated extension contribution')
      const descriptors = parseContribution('extension', message.value)
      if (descriptors.panels.length && !capabilities.has('panels'))
        fail('denied', 'Panels capability not declared')
      registered = true
      clearTimeout(initialization)
      if (!grant.invocation) {
        close(true)
        effects.discovered(descriptors)
        return
      }
      if (JSON.stringify(descriptors) !== JSON.stringify(grant.invocation.descriptors))
        fail('denied', 'Contributions changed after discovery')
      if (descriptors.panels.some(({ id }) => id === grant.invocation!.contributionId))
        fail('denied', 'Panels require a panel channel')
      if (!descriptors.commands.some(({ id }) => id === grant.invocation!.contributionId))
        fail('denied', 'Unknown command')
      running = true
      phase = 'runtime'
      effects.activated()
      resume()
      const state = snapshot()
      checkMessageSize(state, runtimeLimits.snapshot)
      port.postMessage({
        type: 'invoke',
        contributionId: grant.invocation.contributionId,
        ...invocation(state),
      })
      return
    }
    if (message.type === 'complete') {
      if (grant.mode === 'panel' || !running || !grant.invocation || pending.size)
        fail('invalid-input', 'Unexpected command completion')
      if (!message.ok) {
        failed(
          new PluginError(message.error.code, message.error.issues, message.error.displayMessage),
        )
        return
      }
      close(true)
      effects.complete()
      return
    }
    if (message.type === 'close') fail('failed', message.reason)
    if (message.type !== 'request') fail('invalid-input', 'Unexpected extension message')
    if (pending.size >= runtimeLimits.pending)
      fail('invalid-input', 'Pending request limit exceeded')
    const timer = setTimeout(
      () =>
        failed(
          new PluginError('timeout', [
            { path: 'extension', message: 'Extension request timed out' },
          ]),
        ),
      message.method.startsWith('files.')
        ? Math.max(0, runtimeLimits.interaction - (grant.mode === 'panel' ? 0 : waiting))
        : runtimeLimits.deadline,
    )
    pending.add(timer)
    let closing: (() => void) | undefined
    try {
      const result = execute(message)
      closing = release
      release = undefined
      const value = await result
      checkMessageSize(value, runtimeLimits.snapshot)
      if (!controller.signal.aborted || closing)
        port.postMessage({ type: 'response', id: message.id, ok: true, value })
    } catch (error) {
      const safe =
        error instanceof PluginError
          ? error
          : error instanceof NessoError
            ? new PluginError('invalid-input', error.issues)
            : new PluginError('failed', [
                { path: 'extension', message: 'Extension request failed' },
              ])
      if (!controller.signal.aborted || closing)
        port.postMessage({
          type: 'response',
          id: message.id,
          ok: false,
          error: { code: safe.code, issues: safe.issues },
        })
    } finally {
      clearTimeout(timer)
      pending.delete(timer)
      closing?.()
    }
  }
  listenPluginPort(port, () => controller.signal.aborted, handle, failed)
  return {
    close,
    signal: controller.signal,
    phase: () => phase,
    refreshTheme: () => {
      if (!running || controller.signal.aborted) return
      revision++
      try {
        sendState()
      } catch {
        failed(
          new PluginError('failed', [{ path: 'state', message: 'Could not deliver panel theme' }]),
        )
      }
    },
  }
}

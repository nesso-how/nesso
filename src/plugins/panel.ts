import { defaultLocale } from '@nesso-how/i18n'
import {
  PluginError,
  resolvePluginText,
  type ExtensionDescriptors,
} from '@nesso-how/plugin/runtime'
import type { Notifications } from '@nesso-how/core'
import type { FileBridge } from '../../shared/files.ts'
import type { HostStore } from '../store/types.ts'
import { loadExtension, type ExtensionPackage } from './extensions.ts'
import { createPluginFrame } from './frame.ts'

const retainedPlugins = ['@nesso-how/review']

type Invocation = {
  readonly contributionId: string
  readonly mapId: string | null
  readonly descriptors: ExtensionDescriptors
}
type Panel = {
  readonly id: string
  readonly frameId: string
  readonly contributionId: string
  readonly pluginName: string
  readonly title: string
  readonly mapName: string | null
  readonly status: 'loading' | 'ready' | 'failed'
}
type Frame = {
  id: string
  source: ExtensionPackage
  ready: Promise<void>
  warmed: () => void
  runtime?: ReturnType<typeof createPluginFrame>
}

export function createPluginPanel(
  store: HostStore,
  notifications: Notifications,
  bridge?: FileBridge,
  terminate?: (url: string) => void,
  failed?: (source: ExtensionPackage, contributionId: string, error: unknown) => void,
) {
  let current: Panel | null = null
  let session: { source: ExtensionPackage; start: () => void; close: () => void } | undefined
  let frames: Frame[] = []
  const listeners = new Set<() => void>()
  const publish = () => {
    for (const listener of listeners) listener()
  }
  const close = () => session?.close()
  const remove = (frame: Frame) => {
    frames = frames.filter((item) => item !== frame)
    frame.runtime?.close()
    frame.runtime = undefined
    frame.warmed()
    publish()
  }
  const invalidate = (name?: string) => {
    if (!name || session?.source.name === name) close()
    for (const frame of frames) if (!name || frame.source.name === name) remove(frame)
  }
  const prepare = (source: ExtensionPackage) => {
    const existing = frames.find((frame) => frame.source.name === source.name)
    if (existing?.source === source) return existing
    if (existing) remove(existing)
    let warmed!: () => void
    const ready = new Promise<void>((resolve) => {
      warmed = resolve
    })
    const frame: Frame = { id: crypto.randomUUID(), source, ready, warmed }
    frames = [...frames, frame]
    publish()
    return frame
  }
  let document = store.getState()
  store.subscribe(() => {
    const next = store.getState()
    if (next.documentId !== document.documentId || next.documentEpoch !== document.documentEpoch)
      invalidate()
    document = next
  })
  return {
    getSnapshot: () => current,
    getFrames: () => frames,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    close,
    invalidate,
    locate: (name: string, contentId: string) => {
      const source = session?.source
      if (!current || !source || source.name !== name || !source.local)
        throw new PluginError('unavailable', [
          { path: 'panel', message: `Ask the user to open a panel of the local plugin ${name}` },
        ])
      if (source.contentId !== contentId)
        throw new PluginError('stale-state', [
          {
            path: 'contentId',
            message:
              'The open panel runs a different build. Call plugins to read the installed content ID',
          },
        ])
      const frame = frames.find(({ id }) => id === current!.frameId)
      if (current.status !== 'ready' || !frame?.runtime)
        throw new PluginError('unavailable', [
          {
            path: 'panel',
            message:
              current.status === 'loading'
                ? 'The panel is still loading. Try again shortly'
                : 'The panel failed. Call plugins to read lastError',
          },
        ])
      return frame.runtime.element
    },
    preload: (sources: readonly ExtensionPackage[]) =>
      Promise.all(
        sources
          .filter(({ name }) => retainedPlugins.includes(name))
          .map((source) => prepare(source).ready),
      ),
    open: (source: ExtensionPackage, invocation: Invocation, signal: AbortSignal) => {
      close()
      if (signal.aborted) return Promise.resolve()
      const state = store.getState()
      const contribution = invocation.descriptors.panels.find(
        ({ id }) => id === invocation.contributionId,
      )
      if (!source.manifest.capabilities.includes('panels') || !contribution)
        throw new PluginError('denied', [{ path: 'panel', message: 'Panel not authorized' }])
      if (
        invocation.mapId !== null &&
        !state.workspace.maps.some(({ id }) => id === invocation.mapId)
      )
        throw new PluginError('stale-context', [
          { path: 'panel', message: 'Target map no longer exists' },
        ])
      return new Promise<void>((resolve) => {
        const id = crypto.randomUUID()
        let target = invocation
        let activeMapId = state.workspace.activeMapId
        let detach: (() => void) | undefined
        const end = () => {
          if (session?.close !== end) return
          session = undefined
          current = null
          signal.removeEventListener('abort', end)
          unsubscribe()
          detach?.()
          if (!retainedPlugins.includes(source.name))
            for (const frame of frames) if (frame.source === source) remove(frame)
          publish()
          resolve()
        }
        const mount = () => {
          detach?.()
          detach = undefined
          const next = store.getState()
          const locale = next.preferences.locale ?? defaultLocale
          const frame = prepare(source)
          current = {
            id,
            frameId: frame.id,
            contributionId: target.contributionId,
            pluginName: resolvePluginText(source.i18n.metadata.name, locale),
            title: resolvePluginText(contribution.label, locale),
            mapName: next.workspace.maps.find(({ id }) => id === target.mapId)?.name ?? null,
            status: 'loading',
          }
          publish()
          const runtime = frame.runtime
          if (!runtime) return
          const controller = new AbortController()
          const update = (status: Panel['status']) => {
            if (controller.signal.aborted || current?.id !== id) return
            current = { ...current, status }
            publish()
          }
          detach = () => controller.abort()
          void loadExtension(store, source, notifications, bridge, target, controller.signal, {
            frame: runtime,
            ready: () => update('ready'),
            unresponsive:
              terminate &&
              (() => {
                terminate(runtime.element.src)
                for (const item of frames) if (item !== frame) remove(item)
              }),
          }).catch((error: unknown) => {
            if (controller.signal.aborted || current?.id !== id) return
            update('failed')
            failed?.(source, target.contributionId, error)
          })
        }
        const unsubscribe = store.subscribe(() => {
          const next = store.getState()
          if (target.mapId !== null && !next.workspace.maps.some(({ id }) => id === target.mapId)) {
            end()
            return
          }
          if (next.workspace.activeMapId !== activeMapId) {
            activeMapId = next.workspace.activeMapId
            target = { ...target, mapId: activeMapId }
            mount()
          }
        })
        session = { source, start: mount, close: end }
        signal.addEventListener('abort', end, { once: true })
        mount()
      })
    },
    mount: (id: string, element: HTMLIFrameElement) => {
      const frame = frames.find((frame) => frame.id === id)
      if (!frame) return
      element.title = frame.source.name
      const runtime = createPluginFrame(element, frame.source.entry, true, () => remove(frame))
      frame.runtime = runtime
      void runtime.ready.then(frame.warmed, () => {})
      if (current?.frameId === id) session?.start()
      return () => {
        runtime.close()
        if (frame.runtime === runtime) frame.runtime = undefined
      }
    },
  }
}

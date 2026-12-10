import {
  PluginError,
  resolvePluginText,
  themeTokens,
  type ActionDescriptor,
} from '@nesso-how/plugin/runtime'
import { defaultLocale } from '@nesso-how/i18n'
import type { HostStore } from '../store/types.ts'
import type { Notifications } from '@nesso-how/core'
import type { PluginI18n, PluginManifest } from '@nesso-how/plugin'
import type { FileBridge } from '../../shared/files.ts'
import { conceptPlacementOffset } from '../store/operations.ts'
import { connectActionChannel } from './action-channel.ts'
import { createPluginFrame } from './frame.ts'
import { createPluginFiles } from './files.ts'
import { renderCanvasImage } from './images.ts'
import type { createPluginEntry } from './entry.ts'

export type ActionPackage = {
  readonly name: string
  readonly local: boolean
  readonly contentId?: string
  readonly entry: ReturnType<typeof createPluginEntry>
  readonly manifest: Extract<PluginManifest, { kind: 'actions' }>
  readonly i18n: PluginI18n
}

export class ActionFailure extends PluginError {
  readonly phase: 'load' | 'mount' | 'runtime'
  readonly stage: 'frame' | 'action-channel'
  constructor(error: PluginError, phase: ActionFailure['phase'], stage: ActionFailure['stage']) {
    super(error.code, error.issues, error.displayMessage)
    this.phase = phase
    this.stage = stage
  }
}

export function loadActions(
  store: HostStore,
  source: ActionPackage,
  notifications: Notifications,
  bridge?: FileBridge,
  invocation?: {
    actionId: string
    mapId: string | null
    descriptors: readonly ActionDescriptor[]
  },
  signal?: AbortSignal,
  panel?: {
    frame: ReturnType<typeof createPluginFrame>
    ready: () => void
    unresponsive?: () => void
  },
) {
  return new Promise<readonly ActionDescriptor[]>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new PluginError('cancelled', [{ path: 'action', message: 'Action cancelled' }]))
      return
    }
    const container =
      panel?.frame ?? createPluginFrame(document.createElement('iframe'), source.entry)
    const frame = container.element
    if (!panel) {
      frame.hidden = true
      frame.title = source.name
    }
    frame.sandbox.add('allow-scripts')
    frame.referrerPolicy = 'no-referrer'
    if (!panel) document.body.append(frame)
    let observer: MutationObserver | undefined
    let channel: ReturnType<typeof connectActionChannel> | undefined
    const cleanup = () => {
      signal?.removeEventListener('abort', cancel)
      observer?.disconnect()
      frameRuntime.close()
      if (!panel) {
        container.close()
        frame.remove()
      }
    }
    const cancel = () => {
      cleanup()
      reject(new PluginError('cancelled', [{ path: 'action', message: 'Action cancelled' }]))
    }
    const presentation = () => {
      const style = getComputedStyle(document.documentElement)
      return {
        theme: Object.fromEntries(
          themeTokens.map((token) => [token, style.getPropertyValue(`--${token}`).trim()]),
        ),
        colorScheme: style.colorScheme === 'dark' ? ('dark' as const) : ('light' as const),
      }
    }
    const frameRuntime = container.load(
      (port, failed) => {
        if (
          invocation?.mapId !== null &&
          invocation?.mapId !== undefined &&
          !store.getState().workspace.maps.some(({ id }) => id === invocation.mapId)
        )
          throw new PluginError('stale-context', [
            { path: 'action', message: 'The target map no longer exists' },
          ])
        let files: ReturnType<typeof createPluginFiles>
        const runtime = connectActionChannel(
          port,
          store,
          {
            ...source.manifest,
            pluginId: source.name,
            local: source.local,
            invocation,
            ...(panel ? { mode: 'panel' } : {}),
          },
          {
            contextId: crypto.randomUUID(),
            locale: store.getState().preferences.locale ?? defaultLocale,
            ...presentation(),
            conceptPlacementOffset,
          },
          {
            presentation: panel ? presentation : undefined,
            renderImage: (mapId, options, signal) =>
              renderCanvasImage(store, mapId, options, signal),
            files: {
              open: (options) => files.open(options),
              save: (options) => files.save(options),
            },
            notify: (value) =>
              notifications.notify({
                ...value,
                title: `${resolvePluginText(source.i18n.metadata.name, store.getState().preferences.locale ?? defaultLocale)}: ${value.title}`,
              }),
            dismiss: notifications.dismiss,
            discovered: (descriptors) => {
              cleanup()
              resolve(descriptors)
            },
            activated: () => panel?.ready(),
            unresponsive: panel?.unresponsive,
            complete: () => {
              cleanup()
              resolve(invocation!.descriptors)
            },
            failed,
          },
        )
        channel = runtime
        files = createPluginFiles(bridge, runtime.signal)
        if (panel) {
          observer = new MutationObserver(() => runtime.refreshTheme())
          observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['style', 'class'],
          })
        }
        return runtime
      },
      (error) => {
        cleanup()
        reject(
          new ActionFailure(
            error,
            channel?.phase() ?? 'load',
            channel ? 'action-channel' : 'frame',
          ),
        )
      },
    )
    signal?.addEventListener('abort', cancel, { once: true })
  })
}

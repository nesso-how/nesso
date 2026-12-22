import { NessoError } from '@nesso-how/errors'
import { isLocale } from '@nesso-how/i18n'
import { preparePluginPackage, type PluginPackageInput } from '@nesso-how/plugin/package'
import { PluginError, resolvePluginText } from '@nesso-how/plugin/runtime'
import {
  pluginIssues,
  type InstalledPlugin,
  type PluginBridge,
  type PluginResult,
} from '../plugins.ts'
import { createPluginApproval } from './approval.ts'
import { acquireNpmPlugin, latestNpmPlugin, searchNpmPlugins } from './npm.ts'
import type { PluginStorage } from './storage.ts'

type PluginEvent = Parameters<Parameters<PluginBridge['subscribe']>[0]>[0]
/** One app instance that runs installed plugins and receives installation events. */
export type PluginClient = {
  readonly send: (event: PluginEvent) => void
  readonly active: () => boolean
}

export const pluginFailure = (): PluginResult<never> => ({
  issues: [
    {
      path: 'plugins',
      message: 'Plugin installation or storage operation failed; no existing package was replaced',
    },
  ],
})
const contentId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

/** Platform-independent package installation: acquisition, approval, discovery and commit. */
export function createPluginService({
  storage,
  acquire = acquireNpmPlugin,
  beta = false,
  safeMode = false,
}: {
  storage: PluginStorage
  acquire?: typeof acquireNpmPlugin
  beta?: boolean
  safeMode?: boolean
}) {
  let pending:
    | {
        id: string
        owner: PluginClient
        package?: InstalledPlugin
        replacing?: string
        approval?: ReturnType<typeof createPluginApproval>
        discovering: boolean
        committing: boolean
        controller: AbortController
        cancel: () => void
        discover: () => Promise<void>
        finish: (result: PluginResult<InstalledPlugin | null>, cancel: boolean) => void
      }
    | undefined
  const lookup = async <T>(run: () => Promise<T>): Promise<PluginResult<T>> => {
    if (safeMode) return pluginFailure()
    try {
      return { value: await run() }
    } catch {
      return {
        issues: [
          {
            path: 'npm',
            message:
              'Could not load compatible npm packages. Check the connection and package compatibility, then try again. Installed plugins remain available offline.',
          },
        ],
      }
    }
  }
  const installed = async (name: string) =>
    (await storage.list()).packages.find((entry) => entry.name === name)
  return {
    list: async () => {
      try {
        return {
          value: {
            safeMode,
            ...(safeMode ? { packages: [], incompatible: [], issues: [] } : await storage.list()),
          },
        }
      } catch {
        return pluginFailure()
      }
    },
    search: (query: unknown, offset: unknown, signal: AbortSignal) =>
      lookup(() => searchNpmPlugins({ query, offset }, signal, undefined, beta)),
    latest: (name: unknown, signal: AbortSignal) =>
      lookup(async () => (await latestNpmPlugin(name, signal, undefined, beta)) ?? null),
    install: (
      client: PluginClient,
      source: 'development' | 'npm',
      id: unknown,
      input: unknown,
      locale: unknown,
      replacing: unknown,
    ): Promise<PluginResult<InstalledPlugin | null>> => {
      if (
        safeMode ||
        pending ||
        typeof id !== 'string' ||
        !/^[a-f0-9-]{36}$/.test(id) ||
        (replacing !== undefined && !contentId(replacing))
      )
        return Promise.resolve(pluginFailure())
      return new Promise((resolve) => {
        const controller = new AbortController()
        const cancel = (): void => {
          if (pending !== attempt) return
          if (!attempt.committing) {
            attempt.finish({ value: null }, true)
            return
          }
          controller.abort()
          client.send({ type: 'cancel', id })
        }
        const timer = setTimeout(cancel, 300_000)
        const current = () => pending === attempt && client.active()
        const attempt: NonNullable<typeof pending> = {
          id,
          owner: client,
          replacing,
          discovering: false,
          committing: false,
          controller,
          cancel,
          discover: async () => {
            if (!current() || !attempt.package || !attempt.approval || attempt.discovering) return
            const record = await storage.check(attempt.package, replacing)
            const previous = await installed(record.name)
            if (!current()) return
            if (!attempt.approval.authorized(record, previous))
              throw new PluginError('denied', [
                { path: 'plugins', message: 'Package authorization or installed content changed' },
              ])
            attempt.package = record
            attempt.discovering = true
            client.send({ type: 'install', id, package: record, replacing })
          },
          finish: (result, cancelled) => {
            if (pending !== attempt) return
            pending = undefined
            attempt.approval?.revoke()
            clearTimeout(timer)
            if (cancelled) {
              controller.abort()
              client.send({ type: 'cancel', id })
            }
            resolve(result)
          },
        }
        pending = attempt
        void (async () => {
          const prepared =
            source === 'npm'
              ? await acquire(input, controller.signal)
              : await preparePluginPackage(input as PluginPackageInput)
          if (!current()) return
          const record = await storage.check(prepared, replacing)
          if (!current()) return
          attempt.package = record
          const language = isLocale(locale) ? locale : 'en'
          const previous = await installed(record.name)
          if (!current()) return
          const approval = createPluginApproval(record, previous, source === 'npm', beta)
          attempt.approval = approval
          if (approval.challenge)
            client.send({
              type: 'approval',
              approval: {
                id,
                challenge: approval.challenge,
                name: record.name,
                version: record.version,
                description: resolvePluginText(prepared.i18n.metadata.description, language),
                access: approval.access,
                additional: approval.additional,
                updating: replacing !== undefined,
                local: !record.npmIntegrity,
              },
            })
          else await attempt.discover()
        })().catch((error: unknown) =>
          attempt.finish(
            error instanceof NessoError ? { issues: error.issues } : pluginFailure(),
            true,
          ),
        )
      })
    },
    approve: async (
      client: PluginClient,
      challenge: unknown,
      allow: unknown,
    ): Promise<PluginResult<null>> => {
      const attempt = pending
      if (!attempt || attempt.owner !== client || !attempt.approval?.respond(challenge, allow))
        return pluginFailure()
      if (allow === false) {
        attempt.cancel()
        return { value: null }
      }
      try {
        await attempt.discover()
        return { value: null }
      } catch {
        attempt.finish(pluginFailure(), true)
        return pluginFailure()
      }
    },
    /** Cancels the client's pending installation, or only the one with `id` when given. */
    cancel: (client: PluginClient, id?: unknown) => {
      if (pending?.owner === client && (id === undefined || pending.id === id)) pending.cancel()
    },
    settle: async (
      client: PluginClient,
      id: unknown,
      settled: unknown,
      valid: unknown,
      issues: unknown,
    ): Promise<PluginResult<null>> => {
      const attempt = pending
      if (
        !attempt ||
        attempt.owner !== client ||
        attempt.id !== id ||
        !attempt.discovering ||
        attempt.committing ||
        !attempt.package ||
        attempt.package.contentId !== settled
      )
        return pluginFailure()
      if (valid !== true) {
        const reported = pluginIssues.safeParse(issues)
        attempt.finish(reported.success ? { issues: reported.data } : pluginFailure(), true)
        return pluginFailure()
      }
      attempt.committing = true
      try {
        const previous = await installed(attempt.package.name)
        if (!attempt.approval?.authorized(attempt.package, previous))
          throw new PluginError('denied', [
            { path: 'plugins', message: 'Package authorization changed' },
          ])
        const record = await storage.install(
          attempt.package,
          () => pending === attempt && !attempt.controller.signal.aborted && client.active(),
          attempt.replacing,
        )
        attempt.finish({ value: record }, false)
        return { value: null }
      } catch {
        attempt.finish(attempt.controller.signal.aborted ? { value: null } : pluginFailure(), true)
        return pluginFailure()
      }
    },
    remove: async (target: unknown): Promise<PluginResult<null>> => {
      if (safeMode || !contentId(target)) return pluginFailure()
      if (pending?.replacing === target) pending.cancel()
      try {
        await storage.remove(target)
        return { value: null }
      } catch {
        return pluginFailure()
      }
    },
    setEnabled: async (
      target: unknown,
      enabled: unknown,
    ): Promise<PluginResult<InstalledPlugin>> => {
      if (safeMode || !contentId(target) || typeof enabled !== 'boolean') return pluginFailure()
      if (pending?.replacing === target) pending.cancel()
      try {
        return { value: await storage.setEnabled(target, enabled) }
      } catch {
        return pluginFailure()
      }
    },
  }
}

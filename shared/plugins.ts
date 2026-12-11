import type { Locale } from '@nesso-how/i18n'
import { z } from 'zod'
import type { PluginPackageInput, PreparedPlugin } from '@nesso-how/plugin/package'
import type { PluginManifest } from '@nesso-how/plugin/runtime'

type Issues = readonly { readonly path: string; readonly message: string }[]
export type PluginResult<T> = { readonly value: T } | { readonly issues: Issues }
export const pluginIssues = z
  .array(z.strictObject({ path: z.string().max(256), message: z.string().max(1024) }))
  .min(1)
  .max(16)
export const npmIntegrity = z.string().regex(/^sha512-[A-Za-z0-9+/]{86}==$/)
export type InstalledPlugin = PreparedPlugin & {
  readonly enabled: boolean
  readonly npmIntegrity?: string
}
export type IncompatiblePlugin = Pick<
  InstalledPlugin,
  'name' | 'version' | 'author' | 'repository' | 'i18n' | 'contentId' | 'enabled' | 'npmIntegrity'
> & { readonly kind: PluginManifest['kind']; readonly apiVersion: string }
export type NpmPlugin = Pick<
  PreparedPlugin,
  'name' | 'version' | 'author' | 'repository' | 'nesso' | 'i18n'
>
export type PluginAccess = Pick<
  Extract<PluginManifest, { readonly kind: 'extension' }>,
  'writes' | 'capabilities'
>
export type PluginApproval = {
  readonly id: string
  readonly challenge: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly access: PluginAccess
  readonly additional: boolean
  readonly updating: boolean
  readonly local: boolean
}
export type PluginBridge = {
  readonly list: () => Promise<
    PluginResult<{
      readonly safeMode: boolean
      readonly packages: readonly InstalledPlugin[]
      readonly incompatible: readonly IncompatiblePlugin[]
      readonly issues: readonly {
        readonly path: string
        readonly message: string
        readonly name?: string
      }[]
    }>
  >
  readonly search: (
    query: string,
    offset?: number,
  ) => Promise<PluginResult<{ readonly packages: readonly NpmPlugin[]; readonly next?: number }>>
  readonly latest: (name: string) => Promise<PluginResult<NpmPlugin | null>>
  readonly propose: (
    id: string,
    input: PluginPackageInput,
    locale: Locale,
    replacing?: string,
  ) => Promise<PluginResult<InstalledPlugin | null>>
  readonly installNpm: (
    id: string,
    input: { readonly name: string; readonly version: string },
    locale: Locale,
    replacing?: string,
  ) => Promise<PluginResult<InstalledPlugin | null>>
  readonly settle: (
    id: string,
    contentId: string,
    valid: boolean,
    issues?: Issues,
  ) => Promise<PluginResult<null>>
  readonly cancel: (id: string) => void
  readonly terminate: (url: string) => void
  readonly approve: (challenge: string, allow: boolean) => Promise<PluginResult<null>>
  readonly remove: (contentId: string) => Promise<PluginResult<null>>
  readonly setEnabled: (
    contentId: string,
    enabled: boolean,
  ) => Promise<PluginResult<InstalledPlugin>>
  readonly subscribe: (
    listener: (
      event:
        | {
            readonly type: 'install'
            readonly id: string
            readonly package: InstalledPlugin
            readonly replacing?: string
          }
        | { readonly type: 'cancel'; readonly id: string }
        | { readonly type: 'approval'; readonly approval: PluginApproval },
    ) => void,
    runtime?: boolean,
  ) => () => void
}

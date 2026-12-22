import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { defaultLocale, type Locale } from '@nesso-how/i18n'
import { Button } from '@nesso-how/ui'
import { RefreshCw } from 'lucide-react'
import gt from 'semver/functions/gt.js'
import type {
  InstalledPlugin,
  NpmPlugin,
  PluginBridge,
  PluginResult,
} from '../../../shared/plugins.ts'
import { translate } from '@/i18n'
import { pluginMetadata, useExternalPluginsAvailable, usePlugins } from '@/plugins'
import { isLocalPlugin, type PluginEntry } from '@/plugins/registry'
import { createPluginInstaller } from '@/plugins/installer'
import { pluginBridge } from '@/plugins/bridge'
import { checkPluginUpdates } from '@/plugins/updates'
import { notifications } from '@/notifications'
import { host, useNessoStore } from '@/store'
import { PluginRow } from './PluginRow'
import { PluginSearch } from './PluginSearch'
import { PluginDetails } from './PluginDetails'
import { pluginKindLabels, pluginStatusLabel } from './plugin-labels'

const currentLocale = () => host.store.getState().preferences.locale ?? defaultLocale

export const pluginDetailsPage = (pluginId: string) => `plugin:${pluginId}`

type Select = (name: string, target?: NpmPlugin) => void

function createInstallerNotify(select: Select) {
  return ({
    target,
    result,
  }: {
    target: { readonly package: NpmPlugin; readonly replacing?: string }
    result: PluginResult<InstalledPlugin | null>
  }) => {
    const t = translate(currentLocale())
    if ('issues' in result)
      notifications.api.notify({
        tone: 'warning',
        title: t(target.replacing ? 'pluginUpdateFailed' : 'pluginInstallFailed'),
        description: [
          t(target.replacing ? 'pluginUpdateFailedDescription' : 'pluginInstallFailedDescription', {
            package: `${target.package.name}@${target.package.version}`,
          }),
          result.issues
            .map(({ message }) => message)
            .join(' ')
            .slice(0, 1024),
        ].join('\n\n'),
      })
    if (target.replacing && ('issues' in result || !result.value)) select(target.package.name)
  }
}

function usePluginInstaller(
  bridge: Pick<PluginBridge, 'installNpm' | 'cancel' | 'subscribe'>,
  select: Select,
) {
  const [installer] = useState(() =>
    createPluginInstaller(bridge, currentLocale, createInstallerNotify(select)),
  )
  const installation = useSyncExternalStore(installer.subscribe, installer.getSnapshot)
  useEffect(() => {
    const stop = bridge.subscribe(installer.receive)
    // A page restored from the back/forward cache must not resume an interrupted update queue.
    window.addEventListener('pagehide', installer.cancel)
    return () => {
      window.removeEventListener('pagehide', installer.cancel)
      installer.cancel()
      stop()
    }
  }, [bridge, installer])
  return { installer, installation }
}

function buildUpdateQueue(plugins: readonly PluginEntry[], targets: readonly NpmPlugin[]) {
  const expands = (target: NpmPlugin) => {
    const baseline = plugins.find((entry) => entry.id === target.name)?.access
    return (
      !baseline ||
      target.nesso.writes.some((value) => !baseline.writes.includes(value)) ||
      target.nesso.capabilities.some((value) => !baseline.capabilities.includes(value))
    )
  }
  const queue = targets.map((target) => ({
    package: target,
    replacing: plugins.find((entry) => entry.id === target.name)?.contentId,
  }))
  queue.sort((left, right) => Number(expands(left.package)) - Number(expands(right.package)))
  return queue
}

function usePluginUpdateCheck(
  bridge: Pick<PluginBridge, 'latest'>,
  externalAvailable: boolean,
  external: readonly PluginEntry[],
  plugins: readonly PluginEntry[],
  installation: { running: boolean },
  select: Select,
) {
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale)
  const t = translate(locale)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const [checked, setChecked] = useState<readonly NpmPlugin[]>([])
  const [checking, setChecking] = useState(false)
  const updates = checked.filter((target) =>
    plugins.some(
      (entry) =>
        entry.id === target.name &&
        entry.kind === target.nesso.kind &&
        gt(target.version, entry.version),
    ),
  )
  const checkUpdates = async (name?: string) => {
    if (!externalAvailable || checking || installation.running) return
    const entries = external.filter((entry) => !name || entry.id === name)
    if (!entries.length) return
    setChecking(true)
    let failed = false
    const targets = await checkPluginUpdates(bridge, entries, (failedName) => {
      failed = true
      if (alive.current)
        notifications.api.notify({
          tone: 'warning',
          title: t('pluginCheckFailed'),
          description: t('pluginCheckFailedDescription', { package: failedName }),
        })
    })
    if (!alive.current) return
    setChecked((previous) => [
      ...previous.filter((target) => !entries.some(({ id }) => id === target.name)),
      ...targets,
    ])
    setChecking(false)
    if (name) select(name, targets[0])
    if (!targets.length && !failed)
      notifications.api.notify({
        tone: 'info',
        title: t('pluginUpToDate'),
        description: name
          ? t('pluginUpToDateSingleDescription', { name: pluginMetadata(entries[0], locale).name })
          : t('pluginUpToDateDescription'),
      })
  }
  return { updates, checking, checkUpdates }
}

function InstalledGroups({
  plugins,
  updates,
  locale,
  onOpen,
}: {
  plugins: readonly PluginEntry[]
  updates: readonly NpmPlugin[]
  locale: Locale
  onOpen: (name: string, target?: NpmPlugin) => void
}) {
  const t = translate(locale)
  return (
    <div className="plugin-installed">
      {Object.entries(pluginKindLabels).map(([kind, label]) => {
        const entries = plugins.filter((entry) => entry.kind === kind)
        if (!entries.length) return null
        return (
          <section key={kind} className="mt-6" aria-labelledby={`plugin-installed-${kind}`}>
            <h3 id={`plugin-installed-${kind}`} className="settings-section-title mb-2">
              {t(label)}
            </h3>
            {entries.map((entry) => {
              const update = updates.find(({ name }) => name === entry.id)
              return (
                <PluginRow
                  key={entry.id}
                  entry={{ ...entry, name: entry.id }}
                  locale={locale}
                  badges={[
                    t(entry.contentId ? 'pluginOriginExternal' : 'pluginOriginBuiltIn'),
                    t(pluginStatusLabel(entry)),
                    isLocalPlugin(entry) ? t('pluginLocal') : update && t('pluginUpdateAvailable'),
                  ]}
                  onClick={() => onOpen(entry.id, update)}
                />
              )
            })}
          </section>
        )
      })}
    </div>
  )
}

export function PluginSettings({
  page,
  onPageChange,
  titleRef,
}: {
  page: string
  onPageChange: (page: string) => void
  titleRef: RefObject<HTMLHeadingElement | null>
}) {
  const plugins = usePlugins()
  const externalAvailable = useExternalPluginsAvailable()
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale)
  const t = translate(locale)
  const bridge = pluginBridge
  const [searchKey, setSearchKey] = useState(0)
  // Opened catalog results and source tabs by name, so browser history can return to any of them.
  const [opened, setOpened] = useState<ReadonlyMap<string, NpmPlugin>>(new Map())
  const [select] = useState(
    (): Select => (name, target) =>
      setOpened((current) => {
        const next = new Map(current)
        if (target) next.set(name, target)
        else next.delete(name)
        return next
      }),
  )
  const [backs, setBacks] = useState<ReadonlyMap<string, string>>(new Map())
  const { installer, installation } = usePluginInstaller(bridge, select)
  const published = plugins.filter((entry) => entry.contentId && !isLocalPlugin(entry))
  const { updates, checking, checkUpdates } = usePluginUpdateCheck(
    bridge,
    externalAvailable,
    published,
    plugins,
    installation,
    select,
  )
  const start = (targets: readonly NpmPlugin[]) => {
    if (!externalAvailable) return
    void installer.start(buildUpdateQueue(plugins, targets))
  }
  const open = (name: string, from: string, target?: NpmPlugin) => {
    // Without a target, keep the result opened earlier; invalidation goes through `select`.
    if (target) select(name, target)
    setBacks((current) => new Map(current).set(name, from))
    onPageChange(pluginDetailsPage(name))
  }
  const name = page.startsWith('plugin:') ? page.slice(7) : undefined
  const installed = plugins.find((entry) => entry.id === name)
  const selected = name ? opened.get(name) : undefined
  const back = (name && backs.get(name)) || 'plugins'
  const target =
    selected && selected.name === name && (!installed || gt(selected.version, installed.version))
      ? selected
      : undefined
  const detail = !!installed || !!target
  if (page !== 'plugins' && page !== 'plugin-find' && !name) return null
  const title = (
    <h2
      ref={detail ? undefined : titleRef}
      tabIndex={-1}
      className="settings-page-title outline-none"
    >
      {t('plugins')}
    </h2>
  )
  if (name && !detail)
    return (
      <div className="plugin-settings">
        <div className="plugin-scroll nesso-scroll">
          {title}
          <p className="settings-page-description" role="status">
            {t('missingPlugin')}
          </p>
          <Button className="mt-4" variant="outline" onClick={() => onPageChange('plugins')}>
            {t('backToPlugins')}
          </Button>
        </div>
      </div>
    )
  return (
    <div className="plugin-settings">
      <div className="plugin-scroll nesso-scroll" hidden={detail}>
        <div className="settings-page-header">
          {title}
          {externalAvailable && (
            <>
              {page === 'plugins' && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={checking || installation.running || !published.length}
                  onClick={() => (updates.length ? start(updates) : void checkUpdates())}
                >
                  <RefreshCw />
                  {t(
                    installation.running
                      ? 'pluginUpdating'
                      : checking
                        ? 'pluginChecking'
                        : updates.length
                          ? 'pluginUpdateAll'
                          : 'pluginCheckUpdates',
                  )}
                </Button>
              )}
              {page === 'plugin-find' && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={checking}
                  onClick={() => setSearchKey((key) => key + 1)}
                >
                  <RefreshCw />
                  {t('pluginBrowseAll')}
                </Button>
              )}
            </>
          )}
        </div>
        <p className="settings-page-description">
          {t(page === 'plugin-find' ? 'pluginFindDescription' : 'pluginManageDescription')}
        </p>
        <nav className="plugin-tabs" aria-label={t('plugins')}>
          <Button
            variant="ghost"
            aria-current={page === 'plugins' ? 'page' : undefined}
            onClick={() => onPageChange('plugins')}
          >
            {t('pluginInstalled')}
            <span className="text-[11px] text-muted-foreground tabular-nums">{plugins.length}</span>
          </Button>
          {externalAvailable && (
            <Button
              variant="ghost"
              aria-current={page === 'plugin-find' ? 'page' : undefined}
              onClick={() => onPageChange('plugin-find')}
            >
              {t('pluginFind')}
            </Button>
          )}
        </nav>
        {!externalAvailable && (
          <p className="mt-5 rounded border p-3 text-xs leading-5" role="status">
            {t('pluginSessionSkipped')}
          </p>
        )}
        {page === 'plugins' && !!installation.skipped?.length && (
          <div className="mt-5 rounded border p-3 text-xs leading-5" role="status">
            <p>{t('pluginUpdatesSkipped')}</p>
            <ul className="mt-1 list-inside list-disc">
              {installation.skipped.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </div>
        )}
        {externalAvailable && (
          <PluginSearch
            key={searchKey}
            bridge={bridge}
            visible={page === 'plugin-find'}
            disabled={checking}
            onOpen={(target) => open(target.name, 'plugin-find', target)}
          />
        )}
        <div hidden={page === 'plugin-find'}>
          <InstalledGroups
            plugins={plugins}
            updates={updates}
            locale={locale}
            onOpen={(name, update) => open(name, 'plugins', update)}
          />
        </div>
      </div>
      {page === 'plugin-find' && (
        <footer className="plugin-search-footer">{t('pluginUnreviewed')}</footer>
      )}
      {detail && (
        <PluginDetails
          key={name}
          installed={installed}
          target={target}
          titleRef={titleRef}
          back={back}
          checking={checking}
          installation={installation}
          onBack={() => onPageChange(back)}
          onStart={(target) => start([target])}
          onCheck={() => void checkUpdates(name)}
          onCancel={() => installer.cancel()}
          onLifecycle={(action) => {
            if (name && (action === 'disable' || action === 'remove')) select(name)
            if (action === 'remove') onPageChange('plugins')
          }}
        />
      )}
    </div>
  )
}

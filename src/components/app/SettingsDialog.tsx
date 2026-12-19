import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { shortcutDefaults } from '@nesso-how/core'
import { defaultLocale, isLocale, localeNames, locales } from '@nesso-how/i18n'
import {
  Button,
  Dialog,
  DialogPopup,
  PanelHeader,
  PreferenceSelect,
  shortcutText,
} from '@nesso-how/ui'
import { HardDrive, Info, Keyboard, MessageCircle, Package, Settings2, X } from 'lucide-react'
import { pluginMetadata, usePlugins } from '@/plugins'
import { host, useNessoStore } from '@/store'
import { translate } from '@/i18n'
import { McpSettings } from './McpSettings'
import { About } from './About'
import { ShortcutSettings } from './ShortcutSettings'
import { LocalDataSettings } from './LocalDataSettings'
import { PluginSettings } from './PluginSettings'
import { ToastsHost } from './Toasts'
import { appearances } from '../../../shared/appearance'
import type { SyncClient } from '@/sync/client'

function PluginPreference({ kind }: { kind: 'theme' | 'vocab' }) {
  const preferences = useNessoStore((state) => state.preferences)
  const locale = preferences.locale ?? defaultLocale
  const items = usePlugins().flatMap((entry) =>
    entry.kind === kind && entry.contribution
      ? [{ value: entry.contribution.id, label: pluginMetadata(entry, locale).name }]
      : [],
  )
  const key = kind === 'theme' ? 'activeThemeId' : 'activeVocabId'
  const change = kind === 'theme' ? host.store.setActiveTheme : host.store.setActiveVocab
  return (
    <PreferenceSelect
      label={translate(locale)(kind === 'theme' ? 'theme' : 'activeVocabulary')}
      items={items}
      value={preferences[key]}
      onChange={change}
      disabled={items.length < 2}
    />
  )
}

const appearanceLabels = {
  system: 'appearanceSystem',
  light: 'appearanceLight',
  dark: 'appearanceDark',
} as const

function AppearancePreference() {
  const t = translate(useNessoStore((state) => state.preferences.locale ?? defaultLocale))
  const value = useNessoStore((state) => state.preferences.appearance ?? 'system')
  return (
    <PreferenceSelect
      label={t('appearance')}
      items={appearances.map((item) => ({ value: item, label: t(appearanceLabels[item]) }))}
      value={value}
      onChange={(next) => {
        const appearance = appearances.find((item) => item === next)
        if (appearance)
          host.store.applyOperations([{ kind: 'preferences.appearance', value: appearance }])
      }}
    />
  )
}

function NavButton({ active, ...props }: ComponentProps<typeof Button> & { active: boolean }) {
  return (
    <Button
      variant="ghost"
      className="settings-nav w-full justify-start"
      aria-current={active ? 'page' : undefined}
      {...props}
    />
  )
}

export function SettingsDialog({
  page,
  onPageChange: setPage,
  onDiscover,
  whatsNew,
  update,
  sync,
}: {
  sync?: SyncClient
  page: string
  onPageChange: (page: string) => void
  onDiscover: () => void
  whatsNew: ReactNode
  update: ReactNode
}) {
  const preferences = useNessoStore((state) => state.preferences)
  const locale = preferences.locale ?? defaultLocale
  const helpShortcut =
    preferences.shortcuts?.openShortcuts ?? shortcutDefaults().openShortcuts.keys[0]
  const t = translate(locale)
  const title = useRef<HTMLHeadingElement>(null)
  const pageTitle = useRef<HTMLHeadingElement>(null)
  const navigation = useRef<HTMLElement>(null)
  const previousPage = useRef(page)
  const pluginPage = page === 'plugins' || page === 'plugin-find' || page.startsWith('plugin:')

  useEffect(() => {
    navigation.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (previousPage.current !== page) pageTitle.current?.focus()
    previousPage.current = page
  }, [page])

  return (
    <DialogPopup
      className="settings-popup"
      initialFocus={title}
      finalFocus={() => {
        const trigger = document.querySelector<HTMLButtonElement>('[data-settings-trigger]')
        return trigger?.getClientRects().length ? trigger : null
      }}
    >
      <PanelHeader
        actions={
          <Dialog.Close
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                aria-label={t('close')}
              />
            }
          >
            <X />
          </Dialog.Close>
        }
      >
        <Dialog.Title ref={title} tabIndex={-1} className="text-sm font-medium outline-none">
          {t('settings')}
        </Dialog.Title>
        <Dialog.Description className="sr-only">{t('generalDescription')}</Dialog.Description>
      </PanelHeader>
      <div className="settings-body">
        <nav ref={navigation} className="settings-sidebar nesso-scroll" aria-label={t('settings')}>
          <NavButton active={page === 'general'} onClick={() => setPage('general')}>
            <Settings2 />
            {t('general')}
          </NavButton>
          {window.nessoDataLocation && (
            <NavButton active={page === 'data'} onClick={() => setPage('data')}>
              <HardDrive />
              {t('data')}
            </NavButton>
          )}
          <NavButton active={pluginPage} onClick={() => setPage('plugins')}>
            <Package />
            {t('plugins')}
          </NavButton>
          {window.nessoMcp && (
            <NavButton active={page === 'ai'} onClick={() => setPage('ai')}>
              <MessageCircle />
              {t('ai')}
            </NavButton>
          )}
          <div className="settings-footer">
            <NavButton
              active={page === 'shortcuts'}
              aria-keyshortcuts={helpShortcut}
              title={`${t('shortcuts')} (${shortcutText(helpShortcut)})`}
              onClick={() => setPage('shortcuts')}
            >
              <Keyboard />
              {t('shortcuts')}
            </NavButton>
            <NavButton active={page === 'about'} onClick={() => setPage('about')}>
              <Info />
              {t('about')}
            </NavButton>
          </div>
        </nav>
        <div
          className={`settings-content nesso-scroll${pluginPage ? ' settings-plugin-content' : ''}`}
        >
          <PluginSettings page={page} onPageChange={setPage} titleRef={pageTitle} />
          {page === 'shortcuts' && <ShortcutSettings titleRef={pageTitle} />}
          {page === 'about' && (
            <About
              titleRef={pageTitle}
              onDiscover={onDiscover}
              whatsNew={whatsNew}
              update={update}
            />
          )}
          {page === 'ai' && window.nessoMcp && (
            <>
              <h2 ref={pageTitle} tabIndex={-1} className="settings-page-title outline-none">
                {t('ai')}
              </h2>
              <p className="settings-page-description">{t('aiDescription')}</p>
              <McpSettings bridge={window.nessoMcp} />
            </>
          )}
          {page === 'general' && (
            <>
              <h2 ref={pageTitle} tabIndex={-1} className="settings-page-title outline-none">
                {t('general')}
              </h2>
              <p className="settings-page-description">{t('generalDescription')}</p>
              <section
                className="settings-section settings-section-first"
                aria-labelledby="settings-interface"
              >
                <h3 id="settings-interface" className="settings-section-title">
                  {t('interface')}
                </h3>
                <div className="mt-3 space-y-3">
                  <PreferenceSelect
                    label={t('language')}
                    items={locales.map((value) => ({ value, label: localeNames[value] }))}
                    value={locale}
                    onChange={(value) => {
                      if (isLocale(value)) host.store.setLocale(value)
                    }}
                  />
                  <PluginPreference kind="theme" />
                  <AppearancePreference />
                </div>
              </section>
              <section className="settings-section" aria-labelledby="settings-vocabulary">
                <h3 id="settings-vocabulary" className="settings-section-title">
                  {t('vocab')}
                </h3>
                <div className="mt-3">
                  <PluginPreference kind="vocab" />
                </div>
              </section>
            </>
          )}
          {page === 'data' && window.nessoDataLocation && (
            <>
              <h2 ref={pageTitle} tabIndex={-1} className="settings-page-title outline-none">
                {t('data')}
              </h2>
              <p className="settings-page-description">{t('dataDescription')}</p>
              <LocalDataSettings bridge={window.nessoDataLocation} sync={sync} />
            </>
          )}
        </div>
      </div>
      <ToastsHost />
    </DialogPopup>
  )
}

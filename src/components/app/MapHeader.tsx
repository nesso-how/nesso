import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { defaultLocale } from '@nesso-how/i18n'
import { canvasTabKeys, type Shortcuts } from '@nesso-how/core'
import {
  ActionIcon,
  ConfirmDialog,
  ContextMenu,
  MenuSubmenuTrigger,
  IconButton,
  Menu,
  MenuItem,
  MenuPopup,
  PanelHeader,
  shortcutText,
  Tabs,
} from '@nesso-how/ui'
import { ChevronDown, ChevronRight, Info, MoreHorizontal, Power, PowerOff } from 'lucide-react'
import { CanvasIcon } from './CanvasIcon'
import { useTranslation } from '@/i18n'
import { canTogglePlugin, type PluginEntry } from '@/plugins/registry'
import {
  pluginMetadata,
  setPluginEnabled,
  usePlugins,
  openCanvasTab,
  useCanvasTabs,
  usePluginPanel,
  useMapActions,
} from '@/plugins'
import {
  sameTabLayout,
  visibleTabs,
  type CanvasTab,
  type CanvasTabLayout,
} from '@/plugins/canvas-tabs'
import { nessoStore, useNessoStore } from '@/store'
import type { HostStore } from '@/store/types'
import { MapActions } from './MapActions'
import { ActionBadge } from './ActionBadge'

const tabShortcut = (index: number, shortcuts: Shortcuts | undefined) => {
  const shortcut = window.nessoMenu && canvasTabKeys(shortcuts)[index]
  return shortcut ? shortcutText(shortcut) : undefined
}

export function MapHeader({
  readonly = false,
  store = nessoStore,
  preview,
  actionsOpen,
  onActionsOpenChange,
  onPluginDetails,
}: {
  readonly?: boolean
  store?: HostStore
  preview?: { readonly tabs: readonly CanvasTab[]; readonly badgeCount: number }
  actionsOpen?: boolean
  onActionsOpenChange?: (open: boolean) => void
  onPluginDetails?: (pluginId: string) => void
}) {
  const t = useTranslation(store)
  const workspace = useNessoStore((state) => state.workspace, store)
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale, store)
  const shortcuts = useNessoStore((state) => state.preferences.shortcuts, store)
  const availableTabs = useCanvasTabs()
  const plugins = usePlugins()
  const [disableTarget, setDisableTarget] = useState<PluginEntry>()
  const disabledPlugins = plugins.filter((entry) => entry.disabled && canTogglePlugin(entry))
  const tabs = preview?.tabs ?? availableTabs
  const commands = useMapActions().length > 0
  const panel = usePluginPanel()
  const root = useRef<HTMLDivElement>(null)
  const measure = useRef<HTMLDivElement>(null)
  const graphTab = useRef<HTMLButtonElement>(null)
  const disabling = useRef(false)
  const [layout, setLayout] = useState<CanvasTabLayout | null>(null)
  const activeIndex = preview ? -1 : tabs.findIndex(({ id }) => id === panel?.actionId)
  const value = activeIndex < 0 ? 'graph' : tabs[activeIndex].id
  const shown = preview ? tabs : visibleTabs(tabs, activeIndex, layout)
  const hidden = tabs.filter((tab) => !shown.includes(tab))
  const map = workspace.maps.find((map) => map.id === workspace.activeMapId)
  const groupName = useNessoStore(
    (s) => s.workspace.mapGroups?.find((g) => g.id === s.groupGraphId)?.name,
    store,
  )
  const name = map?.name ?? groupName ?? t('completeGraph')
  const canvasLabel = groupName ?? t(map ? 'canvasMap' : 'canvasGraph')
  const label = (tab: CanvasTab) => tab.label[locale] ?? tab.label.en
  const content = (tab: CanvasTab) => (
    <>
      <ActionIcon name={tab.icon} />
      {label(tab)}
      {tab.badge &&
        (preview ? (
          <span
            className="text-[11px] text-muted-foreground tabular-nums"
            aria-label={t('actionBadgeCount', { count: preview.badgeCount })}
          >
            {preview.badgeCount}
          </span>
        ) : (
          <ActionBadge actionId={tab.id} mapId={workspace.activeMapId} label={label(tab)} inline />
        ))}
    </>
  )
  const keys = tabs.map(({ key }) => key).join('\n')
  const isPreview = !!preview

  useLayoutEffect(() => {
    if (isPreview) return
    const container = root.current
    const row = measure.current
    if (!container || !row) return
    const update = () => {
      const items = [...row.children] as HTMLElement[]
      const width = (element: HTMLElement) => element.getBoundingClientRect().width
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0
      const next: CanvasTabLayout = {
        available: width(container),
        gap,
        fixed: width(items[0]) + gap + width(items[1]),
        more: width(items[items.length - 1]),
        tabs: items.slice(2, -1).map(width),
      }
      setLayout((previous) => (previous && sameTabLayout(previous, next) ? previous : next))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(container)
    for (const item of row.children) observer.observe(item)
    return () => observer.disconnect()
  }, [keys, locale, isPreview])

  const tab = (value: string, index: number, children: ReactNode, text: string) => {
    const key = tabShortcut(index, shortcuts)
    return (
      <Tabs.Tab
        ref={value === 'graph' ? graphTab : undefined}
        key={value}
        value={value}
        disabled={readonly && value !== 'graph'}
        className={preview && value === 'review' ? 'canvas-tab intro-review-tab' : 'canvas-tab'}
        title={key ? `${text} ${key}` : undefined}
      >
        {children}
      </Tabs.Tab>
    )
  }

  const keepKeysFromTabList = (event: KeyboardEvent) => event.stopPropagation()
  const focusGraphTabAfterDisable = () => {
    const target = disabling.current ? graphTab.current : true
    disabling.current = false
    return target
  }

  const enableMenu = disabledPlugins.length > 0 && (
    <Menu.SubmenuRoot>
      <MenuSubmenuTrigger>
        <Power />
        {t('pluginEnable')}
        <ChevronRight className="ml-auto" />
      </MenuSubmenuTrigger>
      <MenuPopup side="right">
        {disabledPlugins.map((entry) => (
          <MenuItem key={entry.id} onClick={() => void setPluginEnabled(entry, true)}>
            {pluginMetadata(entry, locale).name}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu.SubmenuRoot>
  )

  const navigation = (
    <Tabs.Root
      ref={root}
      value={value}
      className="relative flex min-w-0 flex-1 items-center gap-1 self-stretch"
      onValueChange={(next: string) => {
        if (!readonly && !preview) openCanvasTab(next === 'graph' ? null : next)
      }}
    >
      <div
        ref={measure}
        aria-hidden="true"
        inert
        className="canvas-tabs pointer-events-none invisible absolute top-0 left-0 whitespace-nowrap"
      >
        <span className="canvas-tab">
          <CanvasIcon map={!!map} />
          {canvasLabel}
        </span>
        <span className="h-4 w-px" />
        {tabs.map((tab) => (
          <span key={tab.key} className="canvas-tab">
            {content(tab)}
          </span>
        ))}
        <span className="canvas-tabs-more">
          <ChevronDown />9
        </span>
      </div>
      <Tabs.List
        aria-label={t('canvasTabs')}
        className="canvas-tabs -m-[3px] min-w-0 overflow-hidden p-[3px]"
      >
        {tab(
          'graph',
          0,
          <>
            <CanvasIcon map={!!map} />
            {canvasLabel}
          </>,
          canvasLabel,
        )}
        {tabs.length > 0 && <span aria-hidden="true" className="h-4 w-px bg-border" />}
        {shown.map((item) => {
          const trigger = tab(item.id, tabs.indexOf(item) + 1, content(item), label(item))
          const owner = plugins.find((entry) => entry.id === item.pluginId)
          if (readonly || preview || !owner) return trigger
          return (
            <ContextMenu.Root key={item.key}>
              <ContextMenu.Trigger render={trigger} />
              <MenuPopup onKeyDown={keepKeysFromTabList}>
                <MenuItem onClick={() => setDisableTarget(owner)}>
                  <PowerOff />
                  {t('pluginDisable')}
                </MenuItem>
                {enableMenu}
                {onPluginDetails && (
                  <MenuItem onClick={() => onPluginDetails(owner.id)}>
                    <Info />
                    {t('details')}
                  </MenuItem>
                )}
              </MenuPopup>
            </ContextMenu.Root>
          )
        })}
      </Tabs.List>
      {hidden.length > 0 && (
        <Menu.Root>
          <Menu.Trigger
            disabled={readonly}
            className="canvas-tabs-more"
            aria-label={t('moreTabs', { count: hidden.length })}
            title={t('moreTabs', { count: hidden.length })}
          >
            <ChevronDown />
            {hidden.length}
          </Menu.Trigger>
          <MenuPopup>
            {hidden.map((item) => {
              const key = tabShortcut(tabs.indexOf(item) + 1, shortcuts)
              return (
                <MenuItem key={item.key} onClick={() => openCanvasTab(item.id)}>
                  {content(item)}
                  {key && (
                    <span className="ml-auto pl-4 font-mono text-[10px] text-muted-foreground">
                      {key}
                    </span>
                  )}
                </MenuItem>
              )
            })}
          </MenuPopup>
        </Menu.Root>
      )}
      {!readonly && !preview && enableMenu && (
        <ContextMenu.Root>
          <ContextMenu.Trigger className="min-w-0 flex-1 self-stretch" />
          <MenuPopup>{enableMenu}</MenuPopup>
        </ContextMenu.Root>
      )}
    </Tabs.Root>
  )

  return (
    <PanelHeader
      size="lg"
      actions={
        <Menu.Root
          key={workspace.activeMapId ?? 'complete-graph'}
          open={actionsOpen}
          onOpenChange={onActionsOpenChange}
        >
          <Menu.Trigger
            disabled={readonly || !commands}
            render={
              <IconButton
                aria-label={t('actionsFor', { name })}
                title={t('actionsFor', { name })}
              />
            }
          >
            <MoreHorizontal />
          </Menu.Trigger>
          <MenuPopup align="end">
            <MapActions mapId={workspace.activeMapId} />
          </MenuPopup>
        </Menu.Root>
      }
    >
      {navigation}
      <ConfirmDialog
        open={!!disableTarget}
        onOpenChange={(open) => {
          if (!open) setDisableTarget(undefined)
        }}
        title={t('pluginDisableTitle', {
          name: disableTarget ? pluginMetadata(disableTarget, locale).name : '',
        })}
        description={t('pluginLifecycleDescription')}
        cancelLabel={t('cancel')}
        confirmLabel={t('pluginDisable')}
        finalFocus={focusGraphTabAfterDisable}
        onConfirm={() => {
          if (disableTarget) void setPluginEnabled(disableTarget, false)
          disabling.current = true
          setDisableTarget(undefined)
        }}
      />
    </PanelHeader>
  )
}

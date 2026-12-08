import { defaultLocale } from '@nesso-how/i18n'
import { ActionIcon, IconButton, Menu, MenuItem, MenuPopup, PanelHeader } from '@nesso-how/ui'
import { ChevronLeft, Info, MoreHorizontal, Search, X } from 'lucide-react'
import { ActionBadge } from '@/components/app/ActionBadge'
import { useTranslation } from '@/i18n'
import { openCanvasTab, useCanvasTabs } from '@/plugins'
import { useNessoStore } from '@/store'

const menuItem = 'min-h-11 gap-3 px-3 text-[15px] [&_svg]:size-[18px]'

export function MapBar({
  onExplore,
  onSearch,
  onDetails,
}: {
  onExplore: () => void
  onSearch: () => void
  onDetails?: () => void
}) {
  const t = useTranslation()
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale)
  const mapId = useNessoStore((state) => state.workspace.activeMapId)
  const name = useNessoStore(
    (state) =>
      state.workspace.maps.find(({ id }) => id === state.workspace.activeMapId)?.name ??
      state.workspace.mapGroups?.find((g) => g.id === state.groupGraphId)?.name ??
      t('completeGraph'),
  )
  const tabs = useCanvasTabs()
  return (
    <PanelHeader size="lg" actions={null} className="compact-map-bar px-1">
      <IconButton
        className="min-h-11 min-w-11 text-foreground [&_svg]:size-6"
        aria-label={t('backToExplore')}
        title={t('backToExplore')}
        onClick={onExplore}
      >
        <ChevronLeft />
      </IconButton>
      <h1 className="min-w-0 flex-1 truncate text-[17px] leading-6 font-[550]">{name}</h1>
      <IconButton
        className="min-h-11 min-w-11 text-foreground [&_svg]:size-[22px]"
        aria-label={t('searchInMap')}
        title={t('searchInMap')}
        onClick={onSearch}
      >
        <Search />
      </IconButton>
      {(onDetails || tabs.length > 0) && (
        <Menu.Root>
          <Menu.Trigger
            render={
              <IconButton
                className="min-h-11 min-w-11 text-foreground [&_svg]:size-[22px]"
                aria-label={t('actionsFor', { name })}
                title={t('actionsFor', { name })}
              />
            }
          >
            <MoreHorizontal />
          </Menu.Trigger>
          <MenuPopup align="end" className="min-w-48">
            {tabs.map((tab) => {
              const label = tab.label[locale] ?? tab.label.en
              return (
                <MenuItem key={tab.key} className={menuItem} onClick={() => openCanvasTab(tab.id)}>
                  <ActionIcon name={tab.icon} />
                  {label}
                  {tab.badge && (
                    <ActionBadge actionId={tab.id} mapId={mapId} label={label} inline />
                  )}
                </MenuItem>
              )
            })}
            {onDetails && tabs.length > 0 && <Menu.Separator className="my-1 h-px bg-border" />}
            {onDetails && (
              <MenuItem className={menuItem} onClick={onDetails}>
                <Info />
                {t('details')}
              </MenuItem>
            )}
          </MenuPopup>
        </Menu.Root>
      )}
    </PanelHeader>
  )
}

export function PanelBar({ title }: { title: string }) {
  const t = useTranslation()
  return (
    <PanelHeader size="lg" actions={null} className="compact-panel-bar gap-1 bg-background px-1">
      <IconButton
        className="min-h-11 min-w-11 text-foreground [&_svg]:size-6"
        aria-label={t('close')}
        title={t('close')}
        onClick={() => openCanvasTab(null)}
      >
        <X />
      </IconButton>
      <h1 className="min-w-0 flex-1 truncate text-[17px] leading-6 font-[550]">{title}</h1>
    </PanelHeader>
  )
}

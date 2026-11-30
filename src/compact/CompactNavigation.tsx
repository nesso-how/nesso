import { defaultLocale } from '@nesso-how/i18n'
import { ActionIcon, IconButton, PanelHeader } from '@nesso-how/ui'
import { ChevronLeft, Search, X } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { openCanvasTab, useCanvasTabs } from '@/plugins'
import { useNessoStore } from '@/store'

export function MapBar({ onExplore, onSearch }: { onExplore: () => void; onSearch: () => void }) {
  const t = useTranslation()
  const name = useNessoStore(
    (state) =>
      state.workspace.maps.find(({ id }) => id === state.workspace.activeMapId)?.name ?? null,
  )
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
      <h1 className="min-w-0 flex-1 truncate text-[17px] leading-6 font-[550]">
        {name ?? t('completeGraph')}
      </h1>
      <IconButton
        className="min-h-11 min-w-11 text-foreground [&_svg]:size-[22px]"
        aria-label={t('searchInMap')}
        title={t('searchInMap')}
        onClick={onSearch}
      >
        <Search />
      </IconButton>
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

export function MapToolbar() {
  const t = useTranslation()
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale)
  const tabs = useCanvasTabs()
  if (tabs.length === 0) return null
  return (
    <div role="toolbar" aria-label={t('canvasTabs')} className="compact-toolbar">
      {tabs.map((tab) => {
        const label = tab.label[locale] ?? tab.label.en
        return (
          <button
            key={tab.key}
            type="button"
            className="compact-tool nesso-focus-inset"
            onClick={() => openCanvasTab(tab.id)}
          >
            <ActionIcon name={tab.icon} />
            <span>{label}</span>
          </button>
        )
      })}
    </div>
  )
}

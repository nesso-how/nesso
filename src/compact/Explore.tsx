import type { WorkspaceMap } from '@nesso-how/core'
import { relationKey } from '@nesso-how/schema'
import { Button, IconButton, PanelHeader, conceptColor } from '@nesso-how/ui'
import { ChevronRight, Moon, Search, Share, Sun } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from '@/i18n'
import { notifications } from '@/notifications'
import { openCanvasTab } from '@/plugins'
import { host, useNessoStore } from '@/store'
import { graphConceptCount } from '@/store/operations'
import { CanvasIcon } from '@/components/app/CanvasIcon'
import { mapSections } from '@/components/app/map-sections'
import { useDark } from './dark'

const shareUrl = 'https://nesso.how'

async function share(text: string, copied: string, failed: string) {
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Nesso', text, url: shareUrl })
      return
    }
    await navigator.clipboard.writeText(shareUrl)
    notifications.api.notify({ tone: 'info', title: copied })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    notifications.api.notify({ tone: 'warning', title: failed })
  }
}

function MapPreview({ map }: { map: WorkspaceMap }) {
  const relations = useNessoStore((state) => state.graph.relations)
  const positions = new Map(map.members.map(({ id, position }) => [id, position]))
  if (positions.size === 0) return null
  const xs = map.members.map(({ position }) => position.x)
  const ys = map.members.map(({ position }) => position.y)
  const width = Math.max(Math.max(...xs) - Math.min(...xs) + 160, 720)
  const height = Math.max(Math.max(...ys) - Math.min(...ys) + 160, 300)
  const box = {
    x: (Math.min(...xs) + Math.max(...xs) - width) / 2,
    y: (Math.min(...ys) + Math.max(...ys) - height) / 2,
    width,
    height,
  }
  return (
    <svg
      aria-hidden="true"
      className="explore-preview"
      viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
      preserveAspectRatio="xMidYMid meet"
    >
      {relations.map((relation) => {
        const a = positions.get(relation.source)
        const b = positions.get(relation.target)
        return a && b && <line key={relationKey(relation)} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
      })}
      {map.members.map(({ id, position, color }) => (
        <rect
          key={id}
          x={position.x - 50}
          y={position.y - 22}
          width={100}
          height={44}
          rx={8}
          style={{ fill: color ? conceptColor(color).background : 'var(--background)' }}
        />
      ))}
    </svg>
  )
}

function Section({
  label,
  onOpen,
  count,
  children,
}: {
  label: string
  onOpen?: () => void
  count?: number
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="explore-heading">
        {onOpen ? <button onClick={onOpen}>{label}</button> : label}
        {count !== undefined && <span>{count}</span>}
      </h2>
      <div className="explore-group">{children}</div>
    </section>
  )
}

function Row({
  lead,
  title,
  detail,
  onClick,
}: {
  lead: ReactNode
  title: string
  detail: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left active:bg-muted"
      onClick={onClick}
    >
      <span className="explore-icon">{lead}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-base leading-[22px] break-words">{title}</span>
        <span className="truncate text-sm leading-5 text-muted-foreground">{detail}</span>
      </span>
      <ChevronRight aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
    </button>
  )
}

export function Explore({
  lastMapId,
  onOpen,
  onSearch,
}: {
  lastMapId: string | null
  onOpen: () => void
  onSearch: () => void
}) {
  const t = useTranslation()
  const workspace = useNessoStore((state) => state.workspace)
  const conceptCount = useNessoStore(graphConceptCount)
  const dark = useDark()
  const maps = new Map(workspace.maps.map((map) => [map.id, map]))
  const last = (lastMapId !== null ? maps.get(lastMapId) : undefined) ?? workspace.maps[0]
  const { pinned, groups, ungrouped } = mapSections(workspace, workspace.maps)
  const pinnedIds = new Set(pinned.map(({ id }) => id))
  const openMap = (id: string | null) => {
    host.store.setMap(id)
    openCanvasTab(null)
    onOpen()
  }
  const mapRow = (map: WorkspaceMap) => (
    <Row
      key={map.id}
      lead={<CanvasIcon map />}
      title={map.name}
      detail={t('conceptCount', { count: map.members.length })}
      onClick={() => openMap(map.id)}
    />
  )
  const sections = [
    ...groups.map((group) => ({
      ...group,
      maps: group.maps.filter(({ id }) => !pinnedIds.has(id)),
    })),
    {
      id: 'ungrouped',
      name: t(groups.length ? 'ungroupedMaps' : 'maps'),
      maps: ungrouped.filter(({ id }) => !pinnedIds.has(id)),
    },
  ].filter((section) => section.id !== 'ungrouped' || section.maps.length > 0)

  return (
    <div className="explore">
      <PanelHeader size="lg" actions={null} className="pr-1">
        <h1 className="min-w-0 flex-1 truncate text-[17px] leading-6 font-[550]">{t('explore')}</h1>
        <IconButton
          className="min-h-11 min-w-11 text-foreground [&_svg]:size-[22px]"
          aria-label={t(dark ? 'useLightAppearance' : 'useDarkAppearance')}
          title={t(dark ? 'useLightAppearance' : 'useDarkAppearance')}
          onClick={() =>
            host.store.applyOperations([
              { kind: 'preferences.appearance', value: dark ? 'light' : 'dark' },
            ])
          }
        >
          {dark ? <Sun /> : <Moon />}
        </IconButton>
      </PanelHeader>
      <div className="explore-scroll nesso-scroll">
        <button type="button" className="explore-search" onClick={onSearch}>
          <Search aria-hidden="true" className="size-5 shrink-0" />
          <span className="truncate">{t('searchPlaceholder')}</span>
        </button>
        <div className="explore-group -mt-5">
          <Row
            lead={<CanvasIcon map={false} />}
            title={t('completeGraph')}
            detail={t('conceptCount', { count: conceptCount })}
            onClick={() => openMap(null)}
          />
        </div>
        {last && (
          <section className="flex flex-col gap-2.5">
            <h2 className="explore-heading">{t('lastMap')}</h2>
            <button type="button" className="explore-card" onClick={() => openMap(last.id)}>
              <div className="explore-card-art">
                <MapPreview map={last} />
              </div>
              <div className="flex items-center gap-3 px-4 py-3.5">
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[17px] leading-6 font-[550] break-words">{last.name}</span>
                  <span className="text-sm leading-5 text-muted-foreground">
                    {t('conceptCount', { count: last.members.length })}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="size-5 shrink-0 text-muted-foreground"
                />
              </div>
            </button>
          </section>
        )}
        {pinned.length > 0 && (
          <Section label={t('pinnedMaps')} count={pinned.length}>
            {pinned.map(mapRow)}
          </Section>
        )}
        {sections.map((section) => (
          <Section
            key={section.id}
            label={section.name}
            onOpen={
              section.id === 'ungrouped'
                ? undefined
                : () => {
                    host.store.applyOperations([{ kind: 'group.open', id: section.id }])
                    openCanvasTab(null)
                    onOpen()
                  }
            }
            count={section.maps.length}
          >
            {section.maps.map(mapRow)}
          </Section>
        ))}
      </div>
      {!window.nessoMenu && (
        <footer className="explore-footer">
          <Button
            variant="outline"
            className="min-h-11 w-full text-[15px] [&_svg]:size-4"
            onClick={() => void share(t('shareText'), t('linkCopied'), t('shareFailed'))}
          >
            <Share />
            {t('shareNesso')}
          </Button>
        </footer>
      )}
    </div>
  )
}

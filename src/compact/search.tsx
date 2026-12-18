import { defaultLocale } from '@nesso-how/i18n'
import { Button, ComboboxItem, Dialog } from '@nesso-how/ui'
import { ChevronRight, Search } from 'lucide-react'
import type { ComponentProps } from 'react'
import { useTranslation } from '@/i18n'
import { useNessoStore } from '@/store'
import { conceptHomes, withContainingMaps } from '@/graph/search'
import {
  SearchDialog,
  type SearchLook,
  type SearchResultProps,
} from '@/components/app/SearchDialog'
import { CanvasIcon } from '@/components/app/CanvasIcon'
import { ConceptSwatch } from '@/components/app/ConceptSwatch'

function Result({ result, excerpt, highlight }: SearchResultProps) {
  const t = useTranslation()
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale)
  const maps = useNessoStore((state) => state.workspace.maps)
  if (result.kind === 'map') {
    return (
      <ComboboxItem value={result} className="search-row">
        <span className="explore-icon">
          <CanvasIcon map={result.id !== null} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base leading-snug font-medium wrap-break-word">
            {highlight(result.label)}
          </span>
          {excerpt && (
            <span className="line-clamp-2 text-sm leading-5 text-muted-foreground">{excerpt}</span>
          )}
          <span className="truncate text-sm leading-5 text-muted-foreground">
            {t('conceptCount', { count: result.count })}
          </span>
        </span>
        <ChevronRight aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
      </ComboboxItem>
    )
  }
  const { homes, color } = conceptHomes(maps, result.id)
  const detail =
    excerpt ??
    (homes.length > 0
      ? t('searchInMaps', {
          names: new Intl.ListFormat(locale, { type: 'conjunction' }).format(
            homes.map(({ name }) => name),
          ),
        })
      : null)
  return (
    <ComboboxItem value={result} className="search-row">
      <span className="explore-icon">
        <ConceptSwatch color={result.color ?? color} className="compact-connection-swatch" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-base leading-snug font-medium wrap-break-word">
          {highlight(result.label || t('concept'))}
        </span>
        {detail && (
          <span className="line-clamp-2 text-sm leading-5 text-muted-foreground">{detail}</span>
        )}
      </span>
    </ComboboxItem>
  )
}

function Cancel() {
  const t = useTranslation()
  return (
    <Dialog.Close render={<Button variant="ghost" className="min-h-11 px-2 text-base" />}>
      {t('cancel')}
    </Dialog.Close>
  )
}

function Empty({ query }: { query: string }) {
  const t = useTranslation()
  return (
    <div className="flex flex-col items-center gap-1.5 px-8 pt-16 text-center">
      <Search aria-hidden="true" className="mb-3 size-8 text-muted-foreground" />
      <p className="max-w-full text-[17px] leading-6 font-[550] wrap-anywhere">
        {t('searchNoResults', { query })}
      </p>
      <p className="text-[15px] leading-[22px] text-pretty text-muted-foreground">
        {t('searchTryAgain')}
      </p>
    </div>
  )
}

const searchLook: SearchLook = {
  classes: {
    popup:
      'search-sheet inset-0 top-0 left-0 flex h-dvh w-full translate-0 flex-col overflow-hidden rounded-none p-0',
    bar: 'search-sheet-bar',
    field: 'search-sheet-field',
    icon: 'size-5 shrink-0 text-muted-foreground',
    input: 'min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground',
    filters: 'search-chips',
    chips: 'contents',
    chip: 'search-chip',
    status: 'sr-only',
    list: 'nesso-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(24px+env(safe-area-inset-bottom,0px))] data-empty:flex-none',
    label: 'explore-heading pt-5 pb-2.5',
    group: 'explore-group',
  },
  order: ['concept', 'map'],
  filterKinds: (scope, inMap) =>
    scope === 'all' || !inMap ? ['all', 'concept', 'map'] : ['all', 'here', 'concept', 'map'],
  counts: true,
  clearable: true,
  expand: withContainingMaps,
  Result,
  End: Cancel,
  Empty,
}

export function CompactSearch(props: Omit<ComponentProps<typeof SearchDialog>, 'look'>) {
  return <SearchDialog {...props} look={searchLook} />
}

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { EditorView, runScopeHandlers } from '@codemirror/view'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { IconButton } from './button'
import { Input } from './input'
import { markdownSearch, setMarkdownSearch, type MarkdownSearch } from './markdown-find'
import { shortcutText } from './shortcut'

export type MarkdownFindLabels = Record<'label' | 'previous' | 'next' | 'close', string>

export const findScope = 'nesso-markdown-find'

export function useMarkdownFind(
  editor: RefObject<EditorView | null>,
  labels: MarkdownFindLabels | undefined,
  buttonClassName: string,
  shortcut: string,
) {
  const [search, setSearch] = useState<MarkdownSearch | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const searching = !!labels && search !== null

  useLayoutEffect(() => {
    if (searching) input.current?.focus()
  }, [searching])

  const searchFor = (query: string, index: number) => {
    const view = editor.current
    if (!view) return
    view.dispatch({ effects: setMarkdownSearch.of({ query, index }) })
    const match = view.state.field(markdownSearch)?.matches[index]
    if (match) view.dispatch({ effects: EditorView.scrollIntoView(match.from, { y: 'center' }) })
  }
  const matches = search?.matches.length ?? 0
  const move = (direction: -1 | 1) => {
    if (search && matches) searchFor(search.query, (search.index + direction + matches) % matches)
  }
  const open = () => {
    if (!search) return searchFor('', 0)
    input.current?.focus()
    input.current?.select()
  }
  const close = () => {
    const view = editor.current
    if (!view) return
    const effects = setMarkdownSearch.of(null)
    if (view.hasFocus) return view.dispatch({ effects })
    const match = search?.matches[search.index]
    view.dispatch({
      effects,
      selection: match ? { anchor: match.from, head: match.to } : undefined,
      scrollIntoView: !!match,
    })
    view.focus()
  }
  const onKeyDownCapture = (event: KeyboardEvent) => {
    if (!labels || event.nativeEvent.isComposing) return
    const escape = event.key === 'Escape' && searching
    const view = editor.current
    if (!escape && !(view && runScopeHandlers(view, event.nativeEvent, findScope))) return
    event.preventDefault()
    event.stopPropagation()
    if (escape) close()
    else open()
  }
  const iconButton = (label: string, icon: ReactNode, onClick: () => void, disabled = false) => (
    <IconButton
      type="button"
      aria-label={label}
      title={label}
      className={buttonClassName}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </IconButton>
  )

  const button = labels && (
    <IconButton
      type="button"
      aria-label={labels.label}
      aria-keyshortcuts={shortcut}
      aria-expanded={searching}
      aria-controls={searching ? id : undefined}
      title={`${labels.label} (${shortcutText(shortcut)})`}
      className={buttonClassName}
      onPointerDown={(event) => event.preventDefault()}
      onClick={open}
    >
      <Search aria-hidden="true" />
    </IconButton>
  )
  const bar = labels && search && (
    <div
      id={id}
      role="search"
      aria-label={labels.label}
      className="flex flex-wrap items-center justify-end gap-0.5"
    >
      <div className="relative min-w-0 grow basis-32">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={input}
          aria-label={labels.label}
          placeholder={labels.label}
          className="h-7 pl-7"
          value={search.query}
          onChange={(event) => searchFor(event.currentTarget.value, 0)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            move(event.shiftKey ? -1 : 1)
          }}
        />
      </div>
      <div className="flex max-w-full flex-wrap items-center justify-end gap-0.5">
        <span
          role="status"
          className="text-end text-xs whitespace-nowrap text-muted-foreground tabular-nums"
        >
          {search.query && `${matches ? search.index + 1 : 0}/${matches}`}
        </span>
        {iconButton(labels.previous, <ChevronUp aria-hidden="true" />, () => move(-1), !matches)}
        {iconButton(labels.next, <ChevronDown aria-hidden="true" />, () => move(1), !matches)}
        {iconButton(labels.close, <X aria-hidden="true" />, close)}
      </div>
    </div>
  )
  return { setSearch, searching, onKeyDownCapture, button, bar }
}

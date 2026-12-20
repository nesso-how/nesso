import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Info,
  TriangleAlert,
  X,
  type LucideIcon,
} from 'lucide-react'
import { Button } from './button'

type ToastAction = { label: string; onClick: () => void }
type ToastDetail = {
  readonly text: string
  readonly icon?: LucideIcon
  readonly names?: readonly string[]
}

export type ToastItem = {
  id: string
  label: string
  title: string
  description?: string
  details?: {
    readonly preview: readonly ToastDetail[]
    readonly disclosure?: {
      readonly listLabel: string
      readonly showLabel: string
      readonly hideLabel: string
      readonly rows: readonly ToastDetail[]
    }
  }
  revision?: number
} & (
  | { tone: 'info'; duration?: number; action?: ToastAction }
  | { tone: 'warning'; action?: ToastAction }
  | { tone: 'confirmation'; action: ToastAction; cancelAction: ToastAction }
)

function useToastLifecycle({
  id,
  content,
  duration,
  onDismiss,
  onRestoreFocus,
}: {
  id: string
  content: string
  duration: number
  onDismiss: (id: string) => void
  onRestoreFocus: () => void
}) {
  const card = useRef<HTMLDivElement>(null)
  const remaining = useRef(duration)
  const timed = useRef(content)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [hidden, setHidden] = useState(() => document.hidden)
  const [closed, setClosed] = useState<'expired' | 'dismissed'>()
  const [shown, setShown] = useState(content)
  if (shown !== content) {
    setShown(content)
    if (closed === 'expired') setClosed(undefined)
  }
  const leaving = closed !== undefined
  const paused = hovered || focused || hidden
  const dismiss = useCallback(() => setClosed('dismissed'), [])

  useEffect(() => {
    const update = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])

  useEffect(() => {
    if (timed.current !== content) {
      timed.current = content
      remaining.current = duration
    }
    if (!duration || paused || leaving) return
    const started = performance.now()
    const timer = window.setTimeout(() => setClosed('expired'), remaining.current)
    return () => {
      window.clearTimeout(timer)
      remaining.current = Math.max(0, remaining.current - (performance.now() - started))
    }
  }, [content, duration, paused, leaving])

  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(
      () => {
        if (card.current?.contains(document.activeElement)) onRestoreFocus()
        onDismiss(id)
      },
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 140,
    )
    return () => window.clearTimeout(timer)
  }, [leaving, id, onDismiss, onRestoreFocus])

  return { card, setHovered, setFocused, paused, leaving, dismiss }
}

const toastIcons = { info: Info, warning: TriangleAlert, confirmation: CircleHelp }

function DetailList({ rows, scrollLabel }: { rows: readonly ToastDetail[]; scrollLabel?: string }) {
  return (
    <ul
      className="toast-details"
      data-scrollable={!!scrollLabel}
      role="list"
      aria-label={scrollLabel}
      tabIndex={scrollLabel ? 0 : undefined}
    >
      {rows.map(({ icon: Icon, text, names }) => (
        <li key={text}>
          {Icon && <Icon aria-hidden="true" />}
          <span>{text}</span>
          {!!names?.length && (
            <ul className="toast-detail-names">
              {names.map((name, index) => (
                <li key={`${index}:${name}`}>{name}</li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  )
}

function ToastDetails({ details }: Pick<ToastItem, 'details'>) {
  const [open, setOpen] = useState(false)
  if (!details) return null
  const { preview, disclosure } = details
  const Chevron = open ? ChevronUp : ChevronDown
  return (
    <>
      {!(open && disclosure) && preview.length > 0 && <DetailList rows={preview} />}
      {disclosure && (
        <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
          <summary className="toast-details-toggle">
            <Chevron aria-hidden="true" />
            {open ? disclosure.hideLabel : disclosure.showLabel}
          </summary>
          {open && <DetailList rows={disclosure.rows} scrollLabel={disclosure.listLabel} />}
        </details>
      )}
    </>
  )
}

function ToastCard({
  item,
  closeLabel,
  onDismiss,
  onRestoreFocus,
}: {
  item: ToastItem
  closeLabel: string
  onDismiss: (id: string) => void
  onRestoreFocus: () => void
}) {
  const duration = item.tone === 'info' ? (item.duration ?? 6000) : 0
  const details = item.details?.preview.map(({ text }) => text)
  const content = JSON.stringify([item.title, item.description, details, item.revision])
  const { card, setHovered, setFocused, paused, leaving, dismiss } = useToastLifecycle({
    id: item.id,
    content,
    duration,
    onDismiss,
    onRestoreFocus,
  })
  const Icon = toastIcons[item.tone]

  const act = (action: ToastAction) => {
    if (leaving) return
    action.onClick()
    dismiss()
  }

  return (
    <div
      ref={card}
      data-slot="toast"
      data-tone={item.tone}
      data-leaving={leaving || undefined}
      className="nesso-toast"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      }}
    >
      <Icon className="toast-icon" aria-hidden="true" />
      <div className="toast-content">
        <h2 className="toast-title">{item.title}</h2>
        {item.description && <p className="toast-description">{item.description}</p>}
        <ToastDetails details={item.details} />
      </div>
      {item.tone !== 'confirmation' && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="toast-close"
          aria-label={`${closeLabel}: ${item.title}`}
          disabled={leaving}
          onClick={dismiss}
        >
          <X />
        </Button>
      )}
      {item.action && (
        <div className="toast-actions">
          {item.tone === 'confirmation' && (
            <Button
              size="sm"
              variant="ghost"
              disabled={leaving}
              onClick={() => act(item.cancelAction)}
            >
              {item.cancelAction.label}
            </Button>
          )}
          <Button
            size="sm"
            variant={item.tone === 'confirmation' ? 'default' : 'outline'}
            disabled={leaving}
            onClick={() => {
              if (item.action) act(item.action)
            }}
          >
            {item.action.label}
          </Button>
        </div>
      )}
      {duration > 0 && (
        <div
          key={content}
          aria-hidden="true"
          className="toast-progress"
          style={
            {
              '--toast-duration': `${duration}ms`,
              animationPlayState: paused || leaving ? 'paused' : 'running',
            } as CSSProperties
          }
        />
      )}
    </div>
  )
}

export function ToastViewport({
  items,
  label,
  closeLabel,
  queueLabel,
  onDismiss,
  onRestoreFocus,
}: {
  items: readonly ToastItem[]
  label: string
  closeLabel: string
  queueLabel: string
  onDismiss: (id: string) => void
  onRestoreFocus: () => void
}) {
  const visible = items.slice(0, 3)
  // Base UI keeps elements with aria-live exposed when a modal opens. Keep the viewport mounted
  // even when empty, and announce only the summaries rather than changes to the interactive cards.
  return (
    <section
      className="toast-viewport"
      aria-label={visible.length ? label : undefined}
      aria-live="off"
    >
      {(['polite', 'assertive'] as const).map((priority) => (
        <div key={priority} className="sr-only" aria-live={priority}>
          {visible
            .filter(({ tone }) => (tone === 'warning') === (priority === 'assertive'))
            .map(({ id, label, title, description, details }) => (
              <p key={id} aria-atomic="true">
                {label}: {title}. {description}{' '}
                {details?.preview.map(({ text }) => text).join('. ')}
              </p>
            ))}
        </div>
      ))}
      <p className="toast-queue" role="status">
        {items.length > visible.length && queueLabel}
      </p>
      <div className="toast-stack">
        {visible.map((item) => (
          <ToastCard
            key={item.id}
            item={item}
            closeLabel={closeLabel}
            onDismiss={onDismiss}
            onRestoreFocus={onRestoreFocus}
          />
        ))}
      </div>
    </section>
  )
}

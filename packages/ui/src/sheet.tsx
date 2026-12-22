import { Drawer } from '@base-ui/react/drawer'
import { cn } from 'cn'
import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'

const collapsed = 0.6
const snapPoints = [collapsed, 1]

export function BottomSheet({
  open,
  onOpenChange,
  title,
  closeLabel,
  expandLabel,
  collapseLabel,
  popupRef,
  onVisibleHeightChange,
  footer,
  leading,
  className,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  closeLabel: string
  expandLabel: string
  collapseLabel: string
  popupRef?: Ref<HTMLDivElement>
  onVisibleHeightChange?: (height: number) => void
  footer?: ReactNode
  leading?: ReactNode
  className?: string
  children: ReactNode
}) {
  const [snapPoint, setSnapPoint] = useState<Drawer.Root.SnapPoint | null>(collapsed)
  const [popup, setPopup] = useState<HTMLDivElement | null>(null)
  const [expandable, setExpandable] = useState(false)
  if ((!open || !expandable) && snapPoint !== collapsed) setSnapPoint(collapsed)
  const expanded = snapPoint === 1
  const scroller = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  useImperativeHandle(popupRef, () => popup as HTMLDivElement, [popup])
  useLayoutEffect(() => {
    const content = scroller.current
    const inner = body.current
    if (!popup || !content || !inner) return
    const measure = () => {
      const style = getComputedStyle(content)
      const natural =
        popup.offsetHeight -
        parseFloat(getComputedStyle(popup).paddingBottom) -
        content.clientHeight +
        inner.offsetHeight +
        parseFloat(style.paddingTop) +
        parseFloat(style.paddingBottom)
      const limit = collapsed * innerHeight
      setExpandable(natural > limit + 1)
      onVisibleHeightChange?.(expanded ? popup.offsetHeight : Math.min(natural, limit))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(popup)
    observer.observe(inner)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [popup, expanded, onVisibleHeightChange])
  return (
    <Drawer.Root
      open={open}
      onOpenChange={onOpenChange}
      modal={false}
      disablePointerDismissal
      swipeDirection="down"
      snapPoints={snapPoints}
      snapPoint={snapPoint}
      onSnapPointChange={setSnapPoint}
    >
      <Drawer.Portal>
        <Drawer.Viewport className="pointer-events-none fixed inset-0 z-40 flex items-end pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
          <Drawer.Popup
            ref={setPopup}
            className={cn('nesso-sheet pointer-events-auto', className)}
            data-expandable={expandable ? '' : undefined}
            initialFocus={false}
          >
            {expandable ? (
              <button
                type="button"
                className="nesso-sheet-handle"
                aria-label={expanded ? collapseLabel : expandLabel}
                aria-expanded={expanded}
                onClick={() => setSnapPoint(expanded ? collapsed : 1)}
              />
            ) : (
              <div aria-hidden="true" className="nesso-sheet-handle" />
            )}
            {leading && <div className="flex min-h-11 shrink-0 items-center px-2">{leading}</div>}
            <Drawer.Title className="nesso-sheet-title shrink-0 px-5 pt-1 pb-2">
              {title}
            </Drawer.Title>
            <Drawer.Content
              ref={scroller}
              className={cn(
                'nesso-scroll min-h-0 flex-1 touch-auto overflow-y-auto overscroll-contain px-5 pt-1',
                footer ? 'pb-5' : 'pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]',
              )}
            >
              <div ref={body}>{children}</div>
            </Drawer.Content>
            {footer && <div className="nesso-sheet-footer">{footer}</div>}
            <Drawer.Close className="sr-only">{closeLabel}</Drawer.Close>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

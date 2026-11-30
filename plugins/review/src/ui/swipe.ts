import { useEffect, useRef, type RefObject } from 'react'

const threshold = 96
const intent = 10

export function useSwipeRating(
  card: RefObject<HTMLElement | null>,
  enabled: boolean,
  onRate: (grade: 1 | 3) => void,
) {
  const rate = useRef(onRate)
  useEffect(() => {
    rate.current = onRate
  })
  useEffect(() => {
    const element = card.current
    if (!element || !enabled) return
    let start: { x: number; y: number; id: number; time: number } | undefined
    let dx = 0
    let horizontal = false
    const hint = (grade?: 1 | 3) => {
      for (const button of document.querySelectorAll('[data-grade]'))
        button.toggleAttribute(
          'data-swipe-hint',
          button.getAttribute('data-grade') === String(grade),
        )
    }
    const clear = () => {
      element.style.transform = ''
      element.removeAttribute('data-swipe')
      element.removeAttribute('data-swipe-ready')
      element.style.removeProperty('--swipe-progress')
      hint()
    }
    const down = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' || !event.isPrimary) return
      start = { x: event.clientX, y: event.clientY, id: event.pointerId, time: event.timeStamp }
      dx = 0
      horizontal = false
      element.classList.remove('is-returning')
    }
    const move = (event: PointerEvent) => {
      if (!start || event.pointerId !== start.id) return
      const x = event.clientX - start.x
      const y = event.clientY - start.y
      if (!horizontal) {
        if (Math.abs(y) > intent && Math.abs(y) > Math.abs(x)) {
          start = undefined
          return
        }
        if (Math.abs(x) < intent) return
        horizontal = true
        try {
          element.setPointerCapture(event.pointerId)
        } catch (error) {
          if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
        }
      }
      dx = x
      const grade = dx > 0 ? 3 : 1
      element.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`
      element.dataset.swipe = grade === 3 ? 'good' : 'again'
      element.style.setProperty('--swipe-progress', String(Math.min(1, Math.abs(dx) / threshold)))
      element.toggleAttribute('data-swipe-ready', Math.abs(dx) >= threshold)
      hint(Math.abs(dx) >= threshold ? grade : undefined)
    }
    const end = (event: PointerEvent) => {
      if (!start || event.pointerId !== start.id) return
      const elapsed = Math.max(16, event.timeStamp - start.time)
      start = undefined
      if (!horizontal) return
      const fast = Math.abs(dx) >= 24 && Math.abs(dx / elapsed) > 0.6
      const passed = event.type === 'pointerup' && (Math.abs(dx) >= threshold || fast)
      if (!passed) element.classList.add('is-returning')
      clear()
      if (passed) rate.current(dx > 0 ? 3 : 1)
    }
    element.addEventListener('pointerdown', down)
    element.addEventListener('pointermove', move)
    element.addEventListener('pointerup', end)
    element.addEventListener('pointercancel', end)
    return () => {
      element.removeEventListener('pointerdown', down)
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerup', end)
      element.removeEventListener('pointercancel', end)
      clear()
    }
  }, [card, enabled])
}

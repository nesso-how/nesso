import { useEffect, useRef, type RefObject } from 'react'

export function useRouteMotion(
  exploring: boolean,
  explore: RefObject<HTMLElement | null>,
  map: RefObject<HTMLElement | null>,
) {
  const shown = useRef(exploring)
  useEffect(() => {
    if (shown.current === exploring) return
    shown.current = exploring
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    ;(exploring ? explore : map).current?.animate(
      reduced
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: `translateX(${exploring ? -24 : 24}px)` },
            { opacity: 1, transform: 'none' },
          ],
      { duration: reduced ? 120 : 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    )
  }, [exploring, explore, map])
}

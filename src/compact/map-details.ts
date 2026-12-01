import { useEffect, useState, type RefObject } from 'react'
import { host, useNessoStore } from '@/store'

export function useMapDetailsSheet(surface: RefObject<HTMLElement | null>) {
  const activeMapId = useNessoStore((state) => state.workspace.activeMapId)
  const hasNotes = useNessoStore(
    (state) => !!state.workspace.maps.find(({ id }) => id === state.workspace.activeMapId)?.notes,
  )
  const selecting = useNessoStore((state) => state.selected.length > 0)
  const [mapId, setMapId] = useState<string | null>(null)
  if (mapId !== null && (selecting || mapId !== activeMapId)) setMapId(null)
  const open = hasNotes && mapId === activeMapId
  useEffect(() => {
    const element = surface.current
    if (!open || !element) return
    const close = ({ target }: MouseEvent) => {
      if (!(target instanceof Element && target.closest('button'))) setMapId(null)
    }
    element.addEventListener('click', close, true)
    return () => element.removeEventListener('click', close, true)
  }, [open, surface])
  return {
    show: hasNotes
      ? () => {
          host.store.setSelection([])
          setMapId(activeMapId)
        }
      : undefined,
    open,
    close: () => setMapId(null),
  }
}

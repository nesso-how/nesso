import { useState, useSyncExternalStore } from 'react'
import { host, useNessoStore } from '@/store'

type Panel = 'sidebar' | 'inspector'

const canvasMinWidth = 320

const subscribe = (listener: () => void) => {
  addEventListener('resize', listener)
  return () => removeEventListener('resize', listener)
}
const viewportWidth = () => innerWidth

export function usePanelRoom(sizes: Record<Panel, number>) {
  const width = useSyncExternalStore(subscribe, viewportWidth)
  const saved = {
    sidebar: useNessoStore((state) => !state.preferences.collapsedSections?.includes('sidebar')),
    inspector: useNessoStore(
      (state) => !state.preferences.collapsedSections?.includes('inspector'),
    ),
  }
  const needed =
    (saved.sidebar ? sizes.sidebar : 0) + (saved.inspector ? sizes.inspector : 0) + canvasMinWidth
  const tight = width < needed
  const [shown, setShown] = useState<{ panel?: Panel; tight: boolean }>({ tight })
  if (shown.tight !== tight) setShown({ tight })
  const panel = (id: Panel) => {
    const open = tight ? shown.panel === id : saved[id]
    return {
      open,
      setOpen: (next: boolean) => {
        if (next === open) return
        if (!tight) host.store.setSectionOpen(id, next)
        setShown({
          panel: next ? id : undefined,
          tight: tight || (next && width < needed + sizes[id]),
        })
      },
    }
  }
  return { sidebar: panel('sidebar'), inspector: panel('inspector') }
}

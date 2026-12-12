import { useStore } from '@xyflow/react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

export const useConnectionSource = () =>
  useStore(
    (state) =>
      state.connectionClickStartHandle?.nodeId ??
      (state.connection.inProgress ? state.connection.fromNode.id : null),
  )

const pointOutsideViewport = { clientX: -1, clientY: -1 }

export const activateHandle = (
  event: ReactKeyboardEvent<HTMLDivElement>,
  next?: HTMLElement | null,
) => {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  event.stopPropagation()
  event.currentTarget.dispatchEvent(
    new MouseEvent('click', { bubbles: true, ...pointOutsideViewport }),
  )
  next?.focus()
}

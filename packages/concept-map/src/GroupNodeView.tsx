import { Handle, Position, type NodeProps } from '@xyflow/react'
import { cn } from 'cn'
import type { ConceptNode } from './types'
import { useCanvasContext } from './store'
import { useTranslation } from './i18n'
import { activateHandle, useConnectionSource } from './handles'
import { SourceHandle } from './SourceHandle'

export function GroupNodeView({ data, isConnectable }: NodeProps<ConceptNode>) {
  const t = useTranslation()
  const { connection } = useCanvasContext()
  const from = useConnectionSource()
  const canStart = !!data.source && !!data.editable && !connection
  const canEnd = isConnectable && !connection && !!from && !from.startsWith('#group:')
  return (
    <>
      <div
        className="relation-group nodrag nopan"
        style={{ cursor: data.editable ? 'move' : 'default' }}
        role="button"
        tabIndex={0}
        aria-label={data.label}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          event.stopPropagation()
          data.onGroupSelect?.(data.members!)
        }}
      >
        {Object.values(Position).map((position) => (
          <Handle
            key={position}
            id={position}
            type="source"
            position={position}
            isConnectable={false}
            className="!pointer-events-none opacity-0"
          />
        ))}
      </div>
      <Handle
        id="target"
        type="target"
        position={Position.Top}
        isConnectable={canEnd}
        isConnectableStart={false}
        isConnectableEnd={canEnd}
        role="button"
        aria-label={t('connectTo', { name: data.label })}
        aria-hidden={!canEnd}
        tabIndex={canEnd ? 0 : -1}
        onKeyDown={activateHandle}
        className={cn(
          'node-target !inset-0 !size-full !transform-none !rounded-(--radius-object) !border-0 opacity-0',
          !canEnd && '!pointer-events-none',
        )}
      />
      <SourceHandle label={data.label} enabled={canStart} />
    </>
  )
}

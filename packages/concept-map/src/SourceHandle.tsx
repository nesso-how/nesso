import { Handle, Position } from '@xyflow/react'
import { cn } from 'cn'
import { useTranslation } from './i18n'
import { activateHandle } from './handles'

export function SourceHandle({ label, enabled }: { label: string; enabled: boolean }) {
  const t = useTranslation()
  return (
    <Handle
      id="create"
      type="source"
      position={Position.Top}
      isConnectable={enabled}
      aria-label={t('connectFrom', { name: label })}
      role="button"
      aria-hidden={!enabled}
      tabIndex={enabled ? 0 : -1}
      onKeyDown={activateHandle}
      className={cn(
        'node-source !left-auto !right-0 !transform-none !translate-x-1/2 !-translate-y-1/2 !border-0 !bg-transparent',
        !enabled && '!pointer-events-none opacity-0',
      )}
    />
  )
}

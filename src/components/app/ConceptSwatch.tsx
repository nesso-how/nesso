import { conceptColor } from '@nesso-how/ui'
import { cn } from 'cn'

export function ConceptSwatch({ color, className }: { color?: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('size-3 shrink-0 rounded-[3px] border border-node-border', className)}
      style={{ background: color ? conceptColor(color).background : 'var(--background)' }}
    />
  )
}

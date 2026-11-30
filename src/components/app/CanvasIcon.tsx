import { Share2, Workflow } from 'lucide-react'

export function CanvasIcon({ map, className }: { map: boolean; className?: string }) {
  const Icon = map ? Workflow : Share2
  return <Icon aria-hidden="true" className={className} />
}

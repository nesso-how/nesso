import { ArrowLeft, ArrowRight } from 'lucide-react'
import { cn } from 'cn'

export function RelationPhrase({
  outgoing,
  type,
  label,
}: {
  outgoing: boolean
  type: string
  label: string
}) {
  const verb = <strong className="font-[550]">{type}</strong>
  return outgoing ? (
    <>
      {verb} {label}
    </>
  ) : (
    <>
      {label} {verb}
    </>
  )
}

export function ConnectionArrow({
  outgoing,
  label,
  className,
}: {
  outgoing: boolean
  label: string
  className?: string
}) {
  const Arrow = outgoing ? ArrowRight : ArrowLeft
  return (
    <>
      <Arrow aria-hidden="true" className={cn('shrink-0 text-muted-foreground', className)} />
      <span className="sr-only">{label}: </span>
    </>
  )
}

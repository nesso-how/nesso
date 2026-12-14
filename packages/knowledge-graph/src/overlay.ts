export type GraphOverlay = {
  readonly focus: ReadonlySet<string> | null
  readonly outlines: readonly {
    readonly id: string
    readonly color: string
    readonly members: ReadonlySet<string>
  }[]
  readonly unmapped: ReadonlySet<string>
}

const hues = 8

const hash = (id: string) => {
  let value = 0
  for (const char of id) value = Math.imul(value ^ char.codePointAt(0)!, 0x01000193)
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b)
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35)
  return (value ^ (value >>> 16)) >>> 0
}

export const outlineColors = (ids: readonly string[]): string[] => {
  const used = new Set<number>()
  let parity: number | undefined
  return ids.map((id) => {
    const start = hash(id) % hues
    const order = Array.from({ length: hues }, (_, step) => (start + step) % hues)
    const free = order.filter((slot) => !used.has(slot))
    const slot = free.find((slot) => slot % 2 === (parity ?? slot % 2)) ?? free[0] ?? start
    parity ??= slot % 2
    used.add(slot)
    return `oklch(0.68 0.08 ${25 + (360 / hues) * slot})`
  })
}

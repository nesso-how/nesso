import { z } from 'zod'
import { dotSchema, fail, parse, type Dot } from './clock.ts'

export const orderSchema = z.string().regex(/^[0-9a-f]*[1-9a-f]$/)
const digit = (key: string, index: number) =>
  index < key.length ? Number.parseInt(key[index], 16) : 0

function middlePrefix(lower: string, upper: string | null): string {
  let index = 0
  if (upper !== null) {
    while (digit(lower, index) === digit(upper, index)) index++
    const low = digit(lower, index)
    const high = digit(upper, index)
    if (high - low > 1)
      return lower.slice(0, index).padEnd(index, '0') + ((low + high) >> 1).toString(16)
    index++
  }
  while (digit(lower, index) === 15) index++
  return lower.slice(0, index).padEnd(index, '0') + ((digit(lower, index) + 16) >> 1).toString(16)
}

export function orderBetween(
  before: string | null,
  after: string | null,
  dot: Dot,
  slot = 0,
): string {
  if (before !== null) parse(orderSchema, before)
  if (after !== null) parse(orderSchema, after)
  if (before !== null && after !== null && before >= after)
    fail('order', 'Expected increasing bounds')
  const { device, sequence } = parse(dotSchema, dot)
  if (!Number.isSafeInteger(slot) || slot < 0) fail('order.slot', 'Expected a nonnegative integer')

  const prefix = middlePrefix(before ?? '', after)
  const author = [...device].map((letter) => letter.charCodeAt(0).toString(16)).join('')
  return `${prefix}${author}${device.length.toString(16).padStart(2, '0')}${sequence.toString(16).padStart(14, '0')}${slot.toString(16).padStart(14, '0')}1`
}

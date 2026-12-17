import { z } from 'zod'
import { validationIssues, NessoError } from '@nesso-how/errors'

export class SyncError extends NessoError {
  readonly code: 'invalid' | 'unsupported-version' | 'wrong-sync'

  constructor(code: SyncError['code'], issues: ConstructorParameters<typeof NessoError>[0]) {
    super(issues)
    this.name = 'SyncError'
    this.code = code
  }
}

export function fail(path: string, message: string): never {
  throw new SyncError('invalid', [{ path, message }])
}

export const parse = <T extends z.ZodType>(schema: T, value: unknown): z.infer<T> => {
  const result = schema.safeParse(value)
  if (!result.success) throw new SyncError('invalid', validationIssues(result.error.issues))
  return result.data
}

export const deviceSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)
export const sequenceSchema = z.int().positive()
export const progressSchema = z.record(deviceSchema, sequenceSchema)
export const clockSchema = z.strictObject({
  ms: z.int().nonnegative(),
  counter: z.int().nonnegative(),
})
export const stampSchema = clockSchema.extend({ device: deviceSchema })
export const dotSchema = z.strictObject({ device: deviceSchema, sequence: sequenceSchema })
export type Dot = z.infer<typeof dotSchema>
export type Stamp = z.infer<typeof stampSchema>
export type Progress = Readonly<z.infer<typeof progressSchema>>
type Clock = z.infer<typeof clockSchema>

export const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
export const compareClock = (a: Clock, b: Clock): number => a.ms - b.ms || a.counter - b.counter
export const compareStamp = (a: Stamp, b: Stamp): number =>
  compareClock(a, b) || compareText(a.device, b.device)

export function tick(previous: Clock, now: number): Clock {
  if (!Number.isSafeInteger(now) || now < 0)
    fail('clock', 'Expected nonnegative integer milliseconds')
  if (now > previous.ms) return { ms: now, counter: 0 }
  if (previous.counter < Number.MAX_SAFE_INTEGER)
    return { ms: previous.ms, counter: previous.counter + 1 }
  if (previous.ms === Number.MAX_SAFE_INTEGER) fail('clock', 'Clock exhausted')
  return { ms: previous.ms + 1, counter: 0 }
}

export const sequenceAt = (progress: Progress, device: string): number =>
  Object.hasOwn(progress, device) ? progress[device] : 0
export const sees = (progress: Progress, dot: Dot): boolean =>
  sequenceAt(progress, dot.device) >= dot.sequence
export const covers = (a: Progress, b: Progress): boolean =>
  Object.entries(b).every(([device, sequence]) => sequenceAt(a, device) >= sequence)
export const joinProgress = (a: Progress, b: Progress): Progress => {
  if (covers(a, b)) return a
  const result = { ...a }
  for (const [device, sequence] of Object.entries(b))
    if (sequence > sequenceAt(a, device)) result[device] = sequence
  return result
}

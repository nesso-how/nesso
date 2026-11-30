import type { DefaultSchedulerCard, DefaultSchedulerRevlog } from 'ts-fsrs'
import { z } from 'zod'
import { PluginError } from '@nesso-how/plugin'

export type Progress = {
  readonly model: 'FSRS-7'
  readonly card: DefaultSchedulerCard<'FSRS-7'>
  readonly logs: readonly (DefaultSchedulerRevlog<'FSRS-6'> | DefaultSchedulerRevlog<'FSRS-7'>)[]
}

const dates = {
  dueAt: z.iso.datetime().transform((value) => new Date(value)),
  lastReviewAt: z.iso
    .datetime()
    .transform((value) => new Date(value))
    .nullable(),
}
const fsrs6 = {
  ...dates,
  stability: z.number().nonnegative(),
  difficulty: z.number().min(0).max(10),
  state: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  scheduleStatus: z.enum(['new', 'learning', 'review']),
  cardId: z.string(),
  scheduledDays: z.number().int().nonnegative(),
  learningStep: z.number().int().nonnegative(),
}
const fsrs7 = {
  ...fsrs6,
  stabilityFast: z.number().nonnegative(),
  scheduledDays: z.number().nonnegative(),
}
const counts = {
  reps: z.number().int().nonnegative(),
  lapses: z.number().int().nonnegative(),
}
const rating = {
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  reviewTime: z.iso.datetime().transform((value) => new Date(value)),
}
export const fsrs6Card = z.strictObject({ ...fsrs6, ...counts })
export const fsrs6Log = z.strictObject({ ...fsrs6, ...rating })
export const maxLogs = 20
const progressV2 = z.strictObject({
  version: z.literal(2),
  model: z.literal('FSRS-7'),
  card: z.strictObject({ ...fsrs7, ...counts }),
  logs: z.array(z.union([z.strictObject({ ...fsrs7, ...rating }), fsrs6Log])).max(maxLogs),
})

export function parseProgress(value: unknown): Progress {
  const { version: _, ...progress } = progressV2.parse(value)
  if (progress.logs.length !== Math.min(progress.card.reps, maxLogs))
    throw new PluginError('invalid-input', [])
  return progress
}

export function serializeProgress({ logs, ...progress }: Progress) {
  return JSON.parse(JSON.stringify({ version: 2, ...progress, logs: logs.slice(-maxLogs) }))
}

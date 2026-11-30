import { dateChrono, defineScheduler } from 'ts-fsrs'
import { FSRS7_DEFAULT_WEIGHTS, FSRS7Model } from 'ts-fsrs/models/fsrs-7'
import { Reschedule } from 'ts-fsrs/reschedule'
import { z } from 'zod'
import { PluginError } from '@nesso-how/plugin'
import { fsrs6Card, fsrs6Log, maxLogs, parseProgress, type Progress } from './progress.ts'

const fsrs6 = z.union([
  z.strictObject({ model: z.literal('FSRS-6'), card: fsrs6Card, logs: z.array(fsrs6Log) }),
  z.strictObject({
    version: z.literal(2),
    model: z.literal('FSRS-6'),
    card: fsrs6Card,
    logs: z.array(fsrs6Log).max(maxLogs),
  }),
])
const replay = new Reschedule(
  defineScheduler({ model: FSRS7Model, chrono: dateChrono }).create({
    config: { weights: FSRS7_DEFAULT_WEIGHTS, fractionalDays: true },
  }),
)

type Owned = { card: { cardId: unknown }; logs: readonly { cardId: unknown }[] }

function owned<T extends Owned>(progress: T, conceptId: string) {
  if (progress.card.cardId !== conceptId || progress.logs.some((log) => log.cardId !== conceptId))
    throw new PluginError('invalid-input', [])
  return progress
}

export function readProgress(value: unknown, conceptId: string): Progress | undefined {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('model' in value) ||
    value.model !== 'FSRS-6'
  )
    return owned(parseProgress(value), conceptId)
  const legacy = owned(fsrs6.parse(value), conceptId)
  const { card } = legacy
  const kept = 'version' in legacy ? Math.min(card.reps, maxLogs) : card.reps
  if (legacy.logs.length !== kept) throw new PluginError('invalid-input', [])
  const logs = legacy.logs.sort((a, b) => a.reviewTime.getTime() - b.reviewTime.getTime())
  const last = logs.at(-1)
  if (
    !last ||
    logs.length !== card.reps ||
    last.reviewTime.getTime() !== card.lastReviewAt?.getTime()
  )
    return undefined
  const { memoryState } = replay.replay({
    history: logs.map(({ rating, reviewTime }) => ({ rating, reviewTime })),
  })
  return { model: 'FSRS-7', card: { ...card, ...memoryState }, logs }
}

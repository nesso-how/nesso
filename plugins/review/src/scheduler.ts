import { DefaultScheduler, type Grade } from 'ts-fsrs'
import {
  PluginError,
  type ActionBadgeInput,
  type ActionBadgeResult,
  type ActionContext,
  type PluginStorageRecord,
} from '@nesso-how/plugin'
import { readProgress } from './migrations.ts'
import { serializeProgress, type Progress } from './progress.ts'

type Session = {
  readonly ids: readonly string[]
  readonly index: number
  readonly revealed: boolean
}
type Rating = { readonly session: Session; readonly previous: Progress | undefined }
type Snapshot = {
  readonly progress: ReadonlyMap<string, Progress>
  readonly session: Session | null
  readonly outcome: { readonly reviewed: number; readonly complete: boolean } | null
  readonly history: readonly Rating[]
  readonly busy: boolean
  readonly failed: boolean
}

const storageKey = 'progress'

function restoreProgress(records: readonly PluginStorageRecord[]) {
  const progress = new Map<string, Progress>()
  for (const record of records) {
    if (record.key !== storageKey) continue
    try {
      if (record.scope?.kind !== 'concept') throw new PluginError('invalid-input', [])
      const value = readProgress(record.value, record.scope.id)
      if (value) progress.set(record.scope.id, value)
    } catch {
      throw new PluginError('invalid-input', [
        { path: 'progress', message: 'Review progress could not be restored safely' },
      ])
    }
  }
  return progress
}

export function reviewBadge({ mapGraph, records, now }: ActionBadgeInput): ActionBadgeResult {
  const progress = restoreProgress(records)
  let value = 0
  let refreshAt = Infinity
  for (const { id } of mapGraph.concepts) {
    const due = progress.get(id)?.card.dueAt.getTime()
    if (due === undefined || due <= now) value++
    else refreshAt = Math.min(refreshAt, due)
  }
  return { value, ...(Number.isFinite(refreshAt) ? { refreshAt } : {}) }
}

export async function createReview(
  storage: ActionContext['storage'],
  now: () => Date = () => new Date(),
) {
  const scheduler = await DefaultScheduler({
    version: 'FSRS-7',
    desiredRetention: 0.9,
    enableShortTerm: true,
    learningSteps: ['1m', '10m'],
    relearningSteps: ['10m'],
    allowModelOverride: true,
    enableFuzz: false,
    maximumInterval: 36500,
  })
  const progress = restoreProgress(await storage.list())
  let snapshot: Snapshot = {
    progress,
    session: null,
    outcome: null,
    history: [],
    busy: false,
    failed: false,
  }
  let scope: readonly string[] = []
  const listeners = new Set<() => void>()
  const publish = (patch: Partial<Snapshot>) => {
    snapshot = { ...snapshot, ...patch }
    for (const listener of listeners) listener()
  }
  const due = (ids = scope, time = now()) =>
    [...new Set(ids)]
      .filter((id) => !snapshot.progress.has(id) || snapshot.progress.get(id)!.card.dueAt <= time)
      .sort(
        (a, b) =>
          (snapshot.progress.get(a)?.card.dueAt.getTime() ?? -Infinity) -
          (snapshot.progress.get(b)?.card.dueAt.getTime() ?? -Infinity),
      )
  const card = (id: string, time = now()) =>
    snapshot.progress.get(id)?.card ?? scheduler.newCard({ now: time, cardId: id })
  const save = (id: string, value: Progress) =>
    storage.set(storageKey, serializeProgress(value), { kind: 'concept', id })
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    due,
    setScope(ids: readonly string[]) {
      scope = [...new Set(ids)]
      const session = snapshot.session
      if (!session || snapshot.busy) return
      const remaining = session.ids.slice(session.index).filter((id) => scope.includes(id))
      if (remaining.length === session.ids.length - session.index) return
      publish({
        session: remaining.length
          ? {
              ...session,
              ids: [...session.ids.slice(0, session.index), ...remaining],
              revealed: false,
            }
          : null,
        outcome: remaining.length ? null : { reviewed: session.index, complete: false },
      })
    },
    start() {
      const ids = due()
      if (!ids.length || snapshot.busy || snapshot.failed) return
      publish({ session: { ids, index: 0, revealed: false }, outcome: null, history: [] })
    },
    reveal() {
      if (snapshot.session && !snapshot.busy && !snapshot.failed)
        publish({ session: { ...snapshot.session, revealed: true } })
    },
    finish() {
      if (snapshot.busy || !snapshot.session) return
      publish({
        session: null,
        outcome: { reviewed: snapshot.session.index, complete: false },
        history: [],
      })
    },
    preview(id: string, time = now()) {
      return [...scheduler.preview({ card: card(id, time), now: time })]
    },
    async rate(grade: Grade) {
      const session = snapshot.session
      if (!session?.revealed || snapshot.busy || snapshot.failed) return
      const id = session.ids[session.index]
      if (!scope.includes(id)) return
      const previous = snapshot.progress.get(id)
      publish({ busy: true })
      try {
        const time = now()
        const result = scheduler.review({ card: card(id, time), now: time, grade })
        const next: Progress = {
          model: 'FSRS-7',
          card: result.card,
          logs: [...(previous?.logs ?? []), result.revlog],
        }
        await save(id, next)
        const progress = new Map(snapshot.progress).set(id, next)
        const remaining = session.ids.slice(session.index + 1).filter((id) => scope.includes(id))
        const reviewed = session.index + 1
        publish({
          progress,
          history: [...snapshot.history, { session, previous }],
          busy: false,
          session: remaining.length
            ? {
                ids: [...session.ids.slice(0, session.index + 1), ...remaining],
                index: reviewed,
                revealed: false,
              }
            : null,
          outcome: remaining.length
            ? null
            : { reviewed, complete: session.index + 1 === session.ids.length },
        })
      } catch {
        publish({ busy: false, failed: true })
      }
    },
    async undo() {
      const last = snapshot.history.at(-1)
      if (!last || snapshot.busy || snapshot.failed) return
      const { session, previous } = last
      const id = session.ids[session.index]
      publish({ busy: true })
      try {
        if (previous) await save(id, previous)
        else await storage.delete(storageKey, { kind: 'concept', id })
        const progress = new Map(snapshot.progress)
        if (previous) progress.set(id, previous)
        else progress.delete(id)
        const current = snapshot.session
        const remaining = [id, ...(current ? current.ids.slice(current.index) : [])].filter((id) =>
          scope.includes(id),
        )
        publish({
          progress,
          history: snapshot.history.slice(0, -1),
          busy: false,
          session: remaining.length
            ? {
                ids: [...session.ids.slice(0, session.index), ...remaining],
                index: session.index,
                revealed: remaining[0] === id,
              }
            : null,
          outcome: remaining.length ? null : { reviewed: session.index, complete: false },
        })
      } catch {
        publish({ busy: false, failed: true })
      }
    },
  }
}

export type Review = Awaited<ReturnType<typeof createReview>>

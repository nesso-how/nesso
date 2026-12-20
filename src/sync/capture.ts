import type { Change, MergeEngine, Target } from '@nesso-how/sync'
import type { SyncRecord } from '../../shared/sync.ts'
import type { HostState, HostStore, SharedState } from '../store/types.ts'
import { toChanges } from './translate.ts'

export type NoteTarget = { readonly kind: 'concept' | 'map'; readonly id: string }

export const captureDelay = 1_000
const noteIdle = 5_000

export const emptyShared: SharedState = {
  graph: { concepts: [], relationTypes: [], relations: [] },
  workspace: { maps: [], pinnedMapIds: [], mapGroups: [] },
  pluginStorage: [],
}

export const sharedOf = ({ graph, workspace, pluginStorage }: HostState): SharedState => ({
  graph,
  workspace: {
    maps: workspace.maps,
    pinnedMapIds: workspace.pinnedMapIds,
    mapGroups: workspace.mapGroups,
  },
  pluginStorage,
})

export const sameShared = (a: SharedState, b: SharedState) =>
  a.graph === b.graph &&
  a.pluginStorage === b.pluginStorage &&
  a.workspace.maps === b.workspace.maps &&
  a.workspace.pinnedMapIds === b.workspace.pinnedMapIds &&
  a.workspace.mapGroups === b.workspace.mapGroups

// The one note whose text changed between two states, if any did.
function editedNote(previous: SharedState, next: SharedState): NoteTarget | null | undefined {
  let found: NoteTarget | null | undefined
  const compare = <T extends { id: string; notes?: string }>(
    kind: NoteTarget['kind'],
    before: readonly T[],
    after: readonly T[],
  ) => {
    if (before === after) return
    if (before.length !== after.length) {
      found = null
      return
    }
    for (let index = 0; index < after.length; index++) {
      const a = before[index]
      const b = after[index]
      if (a === b) continue
      if (a.id !== b.id) {
        found = null
        return
      }
      if ((a.notes ?? '') !== (b.notes ?? ''))
        found = found === undefined ? { kind, id: b.id } : null
    }
  }
  compare('concept', previous.graph.concepts, next.graph.concepts)
  compare('map', previous.workspace.maps, next.workspace.maps)
  return found
}

// Keeps the published text of a note while the user is still editing it.
function holdNote(current: SharedState, published: SharedState, note: NoteTarget): SharedState {
  const keep = <T extends { id: string; notes?: string }>(
    items: readonly T[],
    before: readonly T[],
  ) => {
    const old = before.find(({ id }) => id === note.id)
    const at = items.findIndex(({ id }) => id === note.id)
    if (!old || at < 0 || (old.notes ?? '') === (items[at].notes ?? '')) return items
    const { notes: _notes, ...rest } = items[at]
    const next = [...items]
    next[at] = (old.notes === undefined ? rest : { ...rest, notes: old.notes }) as T
    return next
  }
  return note.kind === 'concept'
    ? {
        ...current,
        graph: {
          ...current.graph,
          concepts: keep(current.graph.concepts, published.graph.concepts),
        },
      }
    : {
        ...current,
        workspace: {
          ...current.workspace,
          maps: keep(current.workspace.maps, published.workspace.maps),
        },
      }
}

// Undo and redo revert local edits only: skip fields that another device changed since, and
// entities that another device also deleted.
function localOnly(
  changes: readonly Change[],
  engine: Pick<MergeEngine, 'device' | 'field' | 'deleted'>,
): Change[] {
  return changes.flatMap((change): Change[] => {
    if (change.action === 'create') {
      const deleted = Object.keys(engine.deleted(change.target))
      return deleted.some((device) => device !== engine.device) ? [] : [change]
    }
    if (change.action !== 'patch') return [change]
    const fields = Object.fromEntries(
      Object.entries(change.fields).filter(([field]) => {
        const current = engine.field(change.target, field)
        return !current || current.stamp.device === engine.device
      }),
    )
    return Object.keys(fields).length ? [{ ...change, fields }] : []
  })
}

type CaptureSource = {
  readonly record: Pick<SyncRecord, 'stopped'>
  readonly engine: Pick<MergeEngine, 'device' | 'nextDot' | 'field' | 'deleted'>
  readonly write: (changes: readonly Change[]) => void
}

export function createLocalCapture({
  store,
  isRestoring,
  source,
  scheduleSync,
  settle,
}: {
  store: Pick<HostStore, 'getState' | 'subscribe'>
  isRestoring: () => boolean
  source: () => CaptureSource | undefined
  scheduleSync: () => void
  settle: () => void
}) {
  let mirror = emptyShared
  let note: NoteTarget | undefined
  let noteTimer: ReturnType<typeof setTimeout> | undefined
  let captureTimer: ReturnType<typeof setTimeout> | undefined
  let applying = false

  const capture = (current = sharedOf(store.getState()), restoring = false) => {
    clearTimeout(captureTimer)
    captureTimer = undefined
    const active = source()
    if (!active || active.record.stopped) return
    const next = note && !restoring ? holdNote(current, mirror, note) : current
    if (sameShared(next, mirror)) return
    const { engine, write } = active
    const orderOf = (target: Target) => engine.field(target, 'order')?.value as string | undefined
    const changes = toChanges(mirror, next, orderOf, engine.nextDot)
    const kept = restoring ? localOnly(changes, engine) : changes
    write(kept)
    mirror = next
    if (kept.length !== changes.length || kept.some((change, index) => change !== changes[index]))
      queueMicrotask(settle)
    scheduleSync()
  }

  const endNote = () => {
    clearTimeout(noteTimer)
    noteTimer = undefined
    if (!note) return
    note = undefined
    capture()
  }

  let previous = store.getState()
  const unsubscribe = store.subscribe(() => {
    const state = store.getState()
    const last = previous
    previous = state
    if (applying || !source()) return
    const before = sharedOf(last)
    const after = sharedOf(state)
    if (state.selected !== last.selected) endNote()
    if (sameShared(before, after)) return
    if (isRestoring()) {
      note = undefined
      clearTimeout(noteTimer)
      capture(before)
      capture(after, true)
      return
    }
    const edited = editedNote(before, after)
    if (edited && (note?.kind !== edited.kind || note.id !== edited.id)) {
      endNote()
      note = edited
    } else if (edited === null) endNote()
    if (note) {
      clearTimeout(noteTimer)
      noteTimer = setTimeout(endNote, noteIdle)
    }
    clearTimeout(captureTimer)
    captureTimer = setTimeout(() => capture(), captureDelay)
  })

  return {
    capture: () => capture(),
    endNote,
    finish: () => {
      endNote()
      capture()
    },
    apply: (applyRemote: () => void) => {
      applying = true
      try {
        applyRemote()
      } finally {
        applying = false
      }
      mirror = sharedOf(store.getState())
    },
    rebase: (baseline: SharedState) => {
      mirror = baseline
    },
    reset: () => {
      mirror = emptyShared
      note = undefined
    },
    dispose: () => {
      unsubscribe()
      clearTimeout(captureTimer)
      clearTimeout(noteTimer)
    },
  }
}

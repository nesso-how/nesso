import {
  compareClock,
  compareStamp,
  compareText,
  covers,
  deviceSchema,
  fail,
  joinProgress,
  parse,
  sees,
  sequenceAt,
  sequenceSchema,
  SyncError,
  tick,
  type Dot,
  type Progress,
  type Stamp,
} from './clock.ts'
import { compareTargets, project } from './document.ts'
import {
  noteEditKey,
  operationVersion,
  parseOperation,
  parseSnapshot,
  snapshotVersion,
  withNotes,
  type Change,
  type CopyRecord,
  type Operation,
  type Snapshot,
} from './formats.ts'
import { Notes } from './notes.ts'
import { Rows } from './rows.ts'
import { jsonSchema, targetKey, type Target } from './targets.ts'

export { SyncError } from './clock.ts'
export type { Dot, Progress, Stamp } from './clock.ts'
export type { Change, Operation, Snapshot } from './formats.ts'
export { operationVersion, parseOperation, parseSnapshot, snapshotVersion } from './formats.ts'
export { orderBetween } from './order.ts'
export type { Json, Target } from './targets.ts'

type Conflict = Pick<CopyRecord, 'target' | 'text'> & { stamp: Stamp; versions: Dot[] }

export class MergeEngine {
  readonly syncId: string
  readonly device: string
  private readonly rows = new Rows()
  private readonly notes = new Notes()
  private received: Progress = {}
  private clock = { ms: 0, counter: 0 }

  constructor(syncId: string, device: string) {
    if (!syncId) fail('syncId', 'Expected a sync identity')
    this.syncId = syncId
    this.device = parse(deviceSchema, device)
  }

  get coverage(): Progress {
    return { ...this.received }
  }

  get nextDot(): Dot {
    return {
      device: this.device,
      sequence: parse(sequenceSchema, sequenceAt(this.received, this.device) + 1),
    }
  }

  private checkSync(syncId: string) {
    if (syncId !== this.syncId)
      throw new SyncError('wrong-sync', [{ path: 'syncId', message: 'Unexpected sync identity' }])
  }

  private apply({ device, sequence, payload: { clock, seen, ...payload } }: Operation): void {
    const edit = { dot: { device, sequence }, stamp: { ...clock, device }, seen }
    const changes = payload.changes.map(withNotes)
    this.rows.apply(changes, edit)
    this.notes.apply(changes, edit)
    this.received = { ...this.received, [device]: sequence }
    if (compareClock(clock, this.clock) > 0) this.clock = clock
  }

  write(changes: readonly Change[], now: number): Operation {
    const operation = parseOperation({
      syncId: this.syncId,
      ...this.nextDot,
      payload: {
        version: operationVersion,
        clock: tick(this.clock, now),
        seen: this.received,
        changes,
      },
    })
    this.notes.addSupersededDiscards(operation.payload.changes, this.device)
    const result = parseOperation(operation)
    this.apply(operation)
    return result
  }

  receive(value: unknown): 'applied' | 'duplicate' | 'blocked' {
    const operation = parseOperation(value)
    this.checkSync(operation.syncId)
    if (sees(this.received, operation)) return 'duplicate'
    if (!covers(this.received, operation.payload.seen)) return 'blocked'
    this.apply(operation)
    return 'applied'
  }

  loadSnapshot(value: unknown): void {
    const { syncId, payload } = parseSnapshot(value)
    this.checkSync(syncId)
    this.rows.join(payload.rows)
    this.notes.join(
      payload.stableNotes,
      payload.noteEdits,
      payload.copies,
      payload.discardedCopies,
      payload.noteDeletions,
    )
    this.received = joinProgress(this.received, payload.coverage)
    if (compareClock(payload.clock, this.clock) > 0) this.clock = payload.clock
  }

  compactNotes(registeredDevices: readonly string[], checkpoints: readonly Operation[]): void {
    const devices = new Set(registeredDevices)
    if (!devices.size) fail('checkpoints', 'Expected registered devices')
    const acknowledgements = checkpoints.map((value) => {
      const { syncId, device, sequence, payload } = parseOperation(value)
      this.checkSync(syncId)
      if (!devices.delete(device))
        fail('checkpoints', 'Expected one checkpoint per registered device')
      const progress = { ...payload.seen, [device]: sequence }
      if (!covers(this.received, progress))
        fail('checkpoints', 'Expected a checkpoint covered by this replica')
      return progress
    })
    if (devices.size) fail('checkpoints', 'Missing a checkpoint from a registered device')
    const stable = Object.fromEntries(
      Object.entries(acknowledgements[0]).flatMap(([device, seq]) => {
        const sequence = acknowledgements.reduce(
          (min, progress) => Math.min(min, sequenceAt(progress, device)),
          seq,
        )
        return sequence ? [[device, sequence]] : []
      }),
    )
    this.notes.compact(stable)
  }

  snapshot(sequence: number): Snapshot {
    const { stableNotes, noteEdits, copies, discardedCopies, noteDeletions } = this.notes.snapshot()
    const byVersion = (
      a: Parameters<typeof noteEditKey>[0],
      b: Parameters<typeof noteEditKey>[0],
    ) => compareText(noteEditKey(a), noteEditKey(b))
    return parseSnapshot({
      syncId: this.syncId,
      device: this.device,
      sequence,
      payload: {
        version: snapshotVersion,
        clock: this.clock,
        coverage: this.received,
        stableNotes,
        rows: this.rows.values().sort((a, b) => compareTargets(a.target, b.target)),
        noteEdits: noteEdits.sort(byVersion),
        copies: copies.sort(byVersion),
        discardedCopies: discardedCopies.sort(byVersion),
        noteDeletions: noteDeletions.sort(byVersion),
      },
    })
  }

  deleted(target: Target): Progress {
    return this.rows.deleted(target)
  }

  field(target: Target, name: string) {
    const entry = this.rows.field(target, name)
    if (entry) return { value: parse(jsonSchema, entry.value), stamp: { ...entry.stamp } }
  }

  read() {
    const rows = this.rows.values().sort((a, b) => compareTargets(a.target, b.target))
    const active = new Map(
      rows.filter(({ created }) => created).map((row) => [targetKey(row.target), row]),
    )
    const conflicts = new Map<string, Conflict>()
    for (const { target, text, stamp, dot } of this.notes.conflicts()) {
      const owner = targetKey(target)
      const current = active.get(owner)
      if (!current || (current.fields.notes?.value ?? null) === text) continue
      const key = JSON.stringify([owner, text])
      const previous = conflicts.get(key)
      if (!previous)
        conflicts.set(key, {
          target: { ...target },
          text,
          stamp: { ...stamp },
          versions: [{ ...dot }],
        })
      else {
        previous.versions.push({ ...dot })
        if (compareStamp(stamp, previous.stamp) > 0) previous.stamp = { ...stamp }
      }
    }
    return {
      ...project(rows),
      conflicts: [...conflicts]
        .sort(([a], [b]) => compareText(a, b))
        .map(([, conflict]) => {
          conflict.versions.sort(
            (a, b) => compareText(a.device, b.device) || a.sequence - b.sequence,
          )
          return conflict
        }),
    }
  }
}

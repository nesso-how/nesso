import { compareStamp, covers, joinProgress, type Progress, type Stamp } from './clock.ts'
import type { Change, Edit, Row } from './formats.ts'
import { epochOf, targetKey, type Target } from './targets.ts'

const later = (a: Stamp | undefined, b: Stamp | undefined): Stamp | undefined =>
  !a || (b && compareStamp(a, b) < 0) ? b : a

const emptyRow = (target: Target): Row => ({ target, deleted: {}, epoch: {}, fields: {} })

export class Rows {
  private readonly rows = new Map<string, Row>()

  deleted(target: Target): Progress {
    return { ...this.rows.get(targetKey(target))?.deleted }
  }

  field(target: Target, name: string) {
    const row = this.rows.get(targetKey(target))
    if (row && Object.hasOwn(row.fields, name) && covers(row.epoch, this.epoch(target)))
      return row.fields[name]
  }

  private epoch(target: Target): Progress {
    return epochOf(target, (key) => this.rows.get(key)?.deleted)
  }

  private active(row: Row, epoch: Progress): Row {
    return covers(row.epoch, epoch) ? row : { ...emptyRow(row.target), deleted: row.deleted, epoch }
  }

  values(): Row[] {
    const active: Row[] = []
    for (const [key, row] of this.rows) {
      const current = this.active(row, this.epoch(row.target))
      if (
        current.created ||
        Object.keys(current.fields).length ||
        Object.keys(current.deleted).length
      ) {
        this.rows.set(key, current)
        active.push(current)
      } else this.rows.delete(key)
    }
    return active
  }

  private put(
    key: string,
    change: Extract<Change, { fields: object }>,
    stamp: Stamp,
    seen: Progress,
  ) {
    const stored = this.rows.get(key) ?? emptyRow(change.target)
    const epoch = this.epoch(stored.target)
    if (!covers(seen, epoch)) return
    const row = this.active(stored, epoch)
    row.epoch = epoch
    if (change.action === 'create') row.created = later(row.created, stamp)
    for (const [field, value] of Object.entries(change.fields)) {
      const previous = row.fields[field]
      if (!previous || compareStamp(stamp, previous.stamp) > 0) row.fields[field] = { stamp, value }
    }
    this.rows.set(key, row)
  }

  apply(changes: readonly Change[], { dot: { device, sequence }, stamp, seen }: Edit): void {
    for (const change of changes) {
      if (change.action !== 'delete') continue
      const key = targetKey(change.target)
      const previous = this.rows.get(key) ?? emptyRow(change.target)
      this.rows.set(key, { ...previous, deleted: { ...previous.deleted, [device]: sequence } })
    }
    for (const change of changes) {
      if (change.action === 'create' || change.action === 'patch')
        this.put(targetKey(change.target), change, stamp, seen)
    }
  }

  join(incoming: readonly Row[]): void {
    for (const row of incoming) {
      const key = targetKey(row.target)
      const previous = this.rows.get(key) ?? emptyRow(row.target)
      this.rows.set(key, { ...previous, deleted: joinProgress(previous.deleted, row.deleted) })
    }
    for (const row of incoming) {
      const key = targetKey(row.target)
      const stored = this.rows.get(key)!
      const epoch = this.epoch(row.target)
      const local = this.active(stored, epoch)
      if (covers(row.epoch, epoch)) {
        local.epoch = epoch
        local.created = later(local.created, row.created)
        for (const [field, entry] of Object.entries(row.fields)) {
          const previous = local.fields[field]
          if (!previous || compareStamp(entry.stamp, previous.stamp) > 0)
            local.fields[field] = entry
        }
      }
      this.rows.set(key, local)
    }
  }
}

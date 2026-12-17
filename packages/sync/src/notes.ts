import { compareStamp, joinProgress, sees, sequenceAt, type Progress } from './clock.ts'
import {
  asNoteEdit,
  noteEditKey,
  type CopyRecord,
  type NoteEdit,
  type NoteIdentity,
  type Change,
  type Edit,
} from './formats.ts'
import { targetKey } from './targets.ts'

const firstUnseen = (edits: readonly NoteEdit[], sequence: number) => {
  let low = 0
  let high = edits.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (edits[middle].dot.sequence <= sequence) low = middle + 1
    else high = middle
  }
  return low
}

function* concurrentEdits(edit: NoteEdit, branches: ReadonlyMap<string, NoteEdit[]>) {
  for (const [device, versions] of branches) {
    if (device === edit.dot.device) continue
    for (
      let at = firstUnseen(versions, sequenceAt(edit.seen, device));
      at < versions.length;
      at++
    ) {
      const other = versions[at]
      if (edit.text !== other.text && !sees(other.seen, edit.dot)) yield other
    }
  }
}

export class Notes {
  private readonly pending = new Map<string, Map<string, NoteEdit[]>>()
  private readonly copies = new Map<string, CopyRecord>()
  private readonly discarded = new Map<string, NoteIdentity>()
  private stable: Progress = {}

  private copy({ target, dot, text, stamp }: CopyRecord) {
    const key = noteEditKey({ target, dot })
    if (!this.discarded.has(key)) this.copies.set(key, { target, dot, text, stamp })
  }

  private discard(identity: NoteIdentity) {
    const key = noteEditKey(identity)
    this.discarded.set(key, identity)
    this.copies.delete(key)
  }

  private insert(edit: NoteEdit) {
    if (sees(this.stable, edit.dot)) return
    const key = targetKey(edit.target)
    const branches = this.pending.get(key) ?? new Map<string, NoteEdit[]>()
    const existing = branches.get(edit.dot.device) ?? []
    const index = firstUnseen(existing, edit.dot.sequence - 1)
    if (existing[index]?.dot.sequence === edit.dot.sequence) return
    for (const other of concurrentEdits(edit, branches))
      this.copy(compareStamp(edit.stamp, other.stamp) < 0 ? edit : other)
    existing.splice(index, 0, edit)
    branches.set(edit.dot.device, existing)
    this.pending.set(key, branches)
  }

  apply(changes: readonly Change[], edit: Edit): void {
    for (const change of changes) {
      if (change.action === 'discard-copy') {
        for (const dot of change.versions) this.discard({ target: change.target, dot })
      } else {
        const note = asNoteEdit(change, edit)
        if (note) this.insert(note)
      }
    }
  }

  compact(stable: Progress): void {
    const next = joinProgress(this.stable, stable)
    if (next === this.stable) return
    this.stable = next
    for (const [key, branches] of this.pending) {
      for (const [device, edits] of branches) {
        const at = firstUnseen(edits, sequenceAt(next, device))
        if (at === edits.length) branches.delete(device)
        else if (at) branches.set(device, edits.slice(at))
      }
      if (!branches.size) this.pending.delete(key)
    }
  }

  join(
    stable: Progress,
    edits: readonly NoteEdit[],
    copies: readonly CopyRecord[],
    discarded: readonly NoteIdentity[],
  ): void {
    for (const identity of discarded) this.discard(identity)
    for (const copy of copies) this.copy(copy)
    for (const edit of edits) this.insert(edit)
    this.compact(stable)
  }

  snapshot() {
    return {
      stableNotes: this.stable,
      noteEdits: [...this.pending.values()].flatMap((branches) => [...branches.values()].flat()),
      copies: [...this.copies.values()],
      discardedCopies: [...this.discarded.values()],
    }
  }

  conflicts(): CopyRecord[] {
    return [...this.copies.values()]
  }
}

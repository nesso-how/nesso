import { compareStamp, joinProgress, sees, sequenceAt, type Progress } from './clock.ts'
import {
  noteEditKey,
  noteValue,
  withNotes,
  type CopyRecord,
  type NoteEdit,
  type NoteIdentity,
  type Change,
  type Edit,
} from './formats.ts'
import { isNoteTarget, targetKey } from './targets.ts'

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
  private readonly deletions = new Map<string, Map<string, NoteIdentity>>()
  private stable: Progress = {}

  addSupersededDiscards(changes: Change[], device: string): void {
    const discards = new Map(
      changes.flatMap((change) =>
        change.action === 'discard-copy' ? [[targetKey(change.target), change] as const] : [],
      ),
    )
    const automatic: Change[] = []
    for (const change of changes) {
      const note = noteValue(withNotes(change))
      if (!note) continue
      const { target } = note
      const key = targetKey(target)
      const explicit = discards.get(key)
      const versions = this.supersededDrafts(key, device, explicit?.versions ?? [])
      if (!versions.length) continue
      if (explicit) explicit.versions = [...explicit.versions, ...versions]
      else automatic.push({ action: 'discard-copy', target, versions })
    }
    for (const discard of automatic) changes.push(discard)
  }

  private supersededDrafts(key: string, device: string, explicit: readonly NoteIdentity['dot'][]) {
    const listed = new Set(
      explicit.filter((dot) => dot.device === device).map((dot) => dot.sequence),
    )
    // Copies already lost a comparison the writer has seen. Stable drafts have finished all
    // comparisons, so only pending drafts can still need an automatic discard.
    return (this.pending.get(key)?.get(device) ?? []).flatMap((draft) => {
      const version = noteEditKey(draft)
      return this.copies.has(version) ||
        this.discarded.has(version) ||
        listed.has(draft.dot.sequence)
        ? []
        : [draft.dot]
    })
  }

  private copy({ target, dot, text, stamp }: CopyRecord) {
    const key = noteEditKey({ target, dot })
    if (!this.discarded.has(key)) this.copies.set(key, { target, dot, text, stamp })
  }

  private discard(identity: NoteIdentity) {
    const key = noteEditKey(identity)
    this.discarded.set(key, identity)
    this.copies.delete(key)
  }

  // When only one version has seen a deletion its rival hasn't, such as a note restored by undo,
  // it wins; otherwise the later stamp wins.
  private outranks(edit: NoteEdit, other: NoteEdit) {
    let saw = false
    let missed = false
    for (const { dot } of this.deletions.get(targetKey(edit.target))?.values() ?? []) {
      saw ||= sees(edit.seen, dot) && !sees(other.seen, dot)
      missed ||= sees(other.seen, dot) && !sees(edit.seen, dot)
    }
    return saw === missed ? compareStamp(edit.stamp, other.stamp) > 0 : saw
  }

  // Keeps a deletion while a pending version or a future one may not have seen it.
  private prune() {
    for (const [key, deletions] of this.deletions) {
      const edits = [...(this.pending.get(key)?.values() ?? [])].flat()
      for (const [version, { dot }] of deletions)
        if (sees(this.stable, dot) && edits.every(({ seen }) => sees(seen, dot)))
          deletions.delete(version)
      if (!deletions.size) this.deletions.delete(key)
    }
  }

  private insert(edit: NoteEdit) {
    if (sees(this.stable, edit.dot)) return
    const key = targetKey(edit.target)
    const branches = this.pending.get(key) ?? new Map<string, NoteEdit[]>()
    const existing = branches.get(edit.dot.device) ?? []
    const index = firstUnseen(existing, edit.dot.sequence - 1)
    if (existing[index]?.dot.sequence === edit.dot.sequence) return
    for (const other of concurrentEdits(edit, branches))
      this.copy(this.outranks(edit, other) ? other : edit)
    existing.splice(index, 0, edit)
    branches.set(edit.dot.device, existing)
    this.pending.set(key, branches)
  }

  apply(changes: readonly Change[], edit: Edit): void {
    for (const change of changes) {
      if (change.action === 'discard-copy') {
        for (const dot of change.versions) this.discard({ target: change.target, dot })
      } else if (change.action === 'delete') {
        if (isNoteTarget(change.target)) this.delete({ target: change.target, dot: edit.dot })
      } else {
        const note = noteValue(change)
        if (note) this.insert({ ...note, ...edit })
      }
    }
  }

  private delete(identity: NoteIdentity) {
    const key = targetKey(identity.target)
    const deletions = this.deletions.get(key) ?? new Map<string, NoteIdentity>()
    this.deletions.set(key, deletions.set(noteEditKey(identity), identity))
  }

  private advance(stable: Progress) {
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

  compact(stable: Progress): void {
    this.advance(stable)
    this.prune()
  }

  join(
    stable: Progress,
    edits: readonly NoteEdit[],
    copies: readonly CopyRecord[],
    discarded: readonly NoteIdentity[],
    deletions: readonly NoteIdentity[],
  ): void {
    for (const identity of discarded) this.discard(identity)
    for (const identity of deletions) this.delete(identity)
    for (const copy of copies) this.copy(copy)
    // The snapshot already compared the versions its frontier covers, and may have pruned
    // deletions they would need.
    this.advance(stable)
    for (const edit of edits) this.insert(edit)
    this.prune()
  }

  snapshot() {
    return {
      stableNotes: this.stable,
      noteEdits: [...this.pending.values()].flatMap((branches) => [...branches.values()].flat()),
      copies: [...this.copies.values()],
      discardedCopies: [...this.discarded.values()],
      noteDeletions: [...this.deletions.values()].flatMap((deletions) => [...deletions.values()]),
    }
  }

  conflicts(): CopyRecord[] {
    return [...this.copies.values()]
  }
}

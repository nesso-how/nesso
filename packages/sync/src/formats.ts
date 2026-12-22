import { z } from 'zod'
import {
  clockSchema,
  compareClock,
  covers,
  deviceSchema,
  dotSchema,
  parse,
  progressSchema,
  sees,
  sequenceAt,
  sequenceSchema,
  stampSchema,
  SyncError,
  type Progress,
} from './clock.ts'
import {
  epochOf,
  isNoteTarget,
  jsonSchema,
  notesSchema,
  noteTargetSchema,
  targetKey,
  targetSchema,
  validFields,
} from './targets.ts'

export const operationVersion = 1
export const snapshotVersion = 1
const routingSchema = z.strictObject({
  syncId: z.string().min(1),
  device: deviceSchema,
  sequence: sequenceSchema,
})
const envelopeSchema = routingSchema.extend({ payload: z.unknown() })
const dotKey = ({ device, sequence }: z.infer<typeof dotSchema>) => `${device}:${sequence}`
const distinct = <T>(values: readonly T[], key: (value: T) => string) =>
  new Set(values.map(key)).size === values.length

const changeSchema = z
  .discriminatedUnion('action', [
    z.strictObject({
      action: z.enum(['create', 'patch']),
      target: targetSchema,
      fields: z.record(z.string(), jsonSchema),
    }),
    z.strictObject({ action: z.literal('delete'), target: targetSchema }),
    z.strictObject({
      action: z.literal('discard-copy'),
      target: noteTargetSchema,
      versions: z
        .array(dotSchema)
        .min(1)
        .refine((versions) => distinct(versions, dotKey), 'Duplicate versions'),
    }),
  ])
  .refine((change) => {
    if (change.action === 'discard-copy') return true
    if (change.target.kind === 'plugin')
      return change.action === 'patch' && validFields(change.target, change.fields)
    if (change.action === 'delete') return true
    return validFields(change.target, change.fields, change.action === 'create')
  }, 'Invalid fields or action for target')
export type Change = z.infer<typeof changeSchema>

const changeKey = (change: Change) =>
  change.action === 'discard-copy'
    ? `discard:${targetKey(change.target)}`
    : targetKey(change.target)

const operationSchema = routingSchema
  .extend({
    payload: z.strictObject({
      version: z.literal(operationVersion),
      clock: clockSchema,
      seen: progressSchema,
      changes: z
        .array(changeSchema)
        .refine((changes) => distinct(changes, changeKey), 'Duplicate changes'),
    }),
  })
  .refine(
    ({ device, sequence, payload }) =>
      sequenceAt(payload.seen, device) === sequence - 1 &&
      payload.changes.every(
        (change) =>
          change.action !== 'discard-copy' ||
          change.versions.every((dot) => sees(payload.seen, dot)),
      ),
    {
      path: ['payload', 'seen'],
      message: 'Expected coverage of the preceding operation and discarded versions',
    },
  )
export type Operation = z.infer<typeof operationSchema>
export type Edit = {
  dot: z.infer<typeof dotSchema>
  stamp: z.infer<typeof stampSchema>
  seen: z.infer<typeof progressSchema>
}

const registerSchema = z.strictObject({ value: jsonSchema, stamp: stampSchema })
const rowSchema = z
  .strictObject({
    target: targetSchema,
    deleted: progressSchema,
    epoch: progressSchema,
    created: stampSchema.optional(),
    fields: z.record(z.string(), registerSchema),
  })
  .refine(({ target, created, fields, deleted }) => {
    if (target.kind === 'plugin' && (created || Object.keys(deleted).length)) return false
    const values = Object.fromEntries(
      Object.entries(fields).map(([field, entry]) => [field, entry.value]),
    )
    return (Object.keys(fields).length === 0 && !created) || validFields(target, values, !!created)
  }, 'Invalid entity row')
export type Row = z.infer<typeof rowSchema>

const identitySchema = z.strictObject({
  target: noteTargetSchema,
  dot: dotSchema,
})
export type NoteIdentity = z.infer<typeof identitySchema>
export const noteEditKey = ({ target, dot }: NoteIdentity): string =>
  `${targetKey(target)}:${dotKey(dot)}`

const copySchema = identitySchema
  .extend({ text: notesSchema, stamp: stampSchema })
  .refine(({ dot, stamp }) => stamp.device === dot.device, 'Invalid note edit author')
export type CopyRecord = z.infer<typeof copySchema>

const noteEditSchema = copySchema
  .safeExtend({
    seen: progressSchema,
  })
  .refine(
    ({ dot, seen }) => sequenceAt(seen, dot.device) === dot.sequence - 1,
    'Invalid note edit identity',
  )
export type NoteEdit = z.infer<typeof noteEditSchema>

type SnapshotHeader = {
  clock: z.infer<typeof clockSchema>
  coverage: z.infer<typeof progressSchema>
}
const coveredStamp = (header: SnapshotHeader, stamp: z.infer<typeof stampSchema> | undefined) =>
  !stamp ||
  (compareClock(stamp, header.clock) <= 0 && sequenceAt(header.coverage, stamp.device) > 0)

function coveredRows({ rows, ...header }: SnapshotHeader & { rows: Row[] }) {
  const deletions = new Map(rows.map((row) => [targetKey(row.target), row.deleted]))
  return rows.every((row) => {
    const epoch = epochOf(row.target, (key) => deletions.get(key))
    const stamps = [row.created, ...Object.values(row.fields).map(({ stamp }) => stamp)]
    return (
      covers(header.coverage, epoch) &&
      covers(epoch, row.epoch) &&
      covers(row.epoch, epoch) &&
      stamps.every((stamp) => coveredStamp(header, stamp))
    )
  })
}

// Each device's latest deletion of a note target stays listed until it is stable and every
// pending edit of that target has seen it.
function requiredDeletions(snapshot: {
  rows: readonly Row[]
  noteEdits: readonly NoteEdit[]
  noteDeletions: readonly NoteIdentity[]
  stableNotes: Progress
}) {
  const listed = new Set(snapshot.noteDeletions.map(noteEditKey))
  return snapshot.rows.every(({ target, deleted }) => {
    if (!isNoteTarget(target)) return true
    const key = targetKey(target)
    const edits = snapshot.noteEdits.filter((edit) => targetKey(edit.target) === key)
    return Object.entries(deleted).every(([device, sequence]) => {
      const dot = { device, sequence }
      return (
        listed.has(noteEditKey({ target, dot })) ||
        (sees(snapshot.stableNotes, dot) && edits.every(({ seen }) => sees(seen, dot)))
      )
    })
  })
}

const snapshotPayloadSchema = z
  .strictObject({
    version: z.literal(snapshotVersion),
    clock: clockSchema,
    coverage: progressSchema,
    stableNotes: progressSchema,
    rows: z
      .array(rowSchema)
      .refine((rows) => distinct(rows, (row) => targetKey(row.target)), 'Duplicate rows'),
    noteEdits: z
      .array(noteEditSchema)
      .refine((edits) => distinct(edits, noteEditKey), 'Duplicate note edits'),
    copies: z
      .array(copySchema)
      .refine((copies) => distinct(copies, noteEditKey), 'Duplicate copies'),
    discardedCopies: z
      .array(identitySchema)
      .refine((copies) => distinct(copies, noteEditKey), 'Duplicate discarded copies'),
    noteDeletions: z
      .array(identitySchema)
      .refine((deletions) => distinct(deletions, noteEditKey), 'Duplicate note deletions'),
  })
  .refine(coveredRows, { path: ['rows'], message: 'Uncovered entity data' })
  .refine(({ coverage, stableNotes }) => covers(coverage, stableNotes), {
    path: ['stableNotes'],
    message: 'Uncovered note frontier',
  })
  .refine(
    (snapshot) =>
      snapshot.noteEdits.every(
        ({ dot, seen, stamp }) =>
          sees(snapshot.coverage, dot) &&
          covers(snapshot.coverage, seen) &&
          !sees(snapshot.stableNotes, dot) &&
          coveredStamp(snapshot, stamp),
      ),
    { path: ['noteEdits'], message: 'Note edit outside unstable coverage' },
  )
  .refine(
    (snapshot) =>
      snapshot.copies.every(
        ({ dot, stamp }) => sees(snapshot.coverage, dot) && coveredStamp(snapshot, stamp),
      ),
    { path: ['copies'], message: 'Uncovered note copy' },
  )
  .refine(
    ({ coverage, discardedCopies }) => discardedCopies.every(({ dot }) => sees(coverage, dot)),
    { path: ['discardedCopies'], message: 'Uncovered discarded copies' },
  )
  .refine(({ coverage, noteDeletions }) => noteDeletions.every(({ dot }) => sees(coverage, dot)), {
    path: ['noteDeletions'],
    message: 'Uncovered note deletions',
  })
  .refine(requiredDeletions, { path: ['noteDeletions'], message: 'Missing note deletions' })
const snapshotSchema = routingSchema.extend({ payload: snapshotPayloadSchema })
export type Snapshot = z.infer<typeof snapshotSchema>

function parseVersioned<T extends z.ZodType>(
  schema: T,
  version: number,
  value: unknown,
): z.infer<T> {
  const { payload } = parse(envelopeSchema, value)
  if (
    typeof payload === 'object' &&
    payload !== null &&
    'version' in payload &&
    Number.isSafeInteger(payload.version) &&
    payload.version !== version
  )
    throw new SyncError('unsupported-version', [
      { path: 'payload.version', message: `Unsupported sync payload version: ${payload.version}` },
    ])
  return parse(schema, value)
}

export const parseOperation = (value: unknown): Operation =>
  parseVersioned(operationSchema, operationVersion, value)
export const parseSnapshot = (value: unknown): Snapshot =>
  parseVersioned(snapshotSchema, snapshotVersion, value)

// A create resets the row, so omitted notes restore an empty note.
export const withNotes = (change: Change): Change =>
  change.action === 'create' && isNoteTarget(change.target) && !('notes' in change.fields)
    ? { ...change, fields: { ...change.fields, notes: null } }
    : change

export function noteValue(change: Change): Pick<NoteEdit, 'target' | 'text'> | undefined {
  if ((change.action !== 'create' && change.action !== 'patch') || !isNoteTarget(change.target))
    return
  const text = change.fields.notes
  if (text === null || typeof text === 'string') return { target: change.target, text }
}

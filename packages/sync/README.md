# Sync merge engine

`@nesso-how/sync` merges replicas of a Nesso document. It has no filesystem, network, store, or UI dependency.

## Host contract

- Translate each committed document delta into one batch of `create`, `patch`, and `delete` changes. A create supplies all required fields; a patch supplies only changed fields. Use `null` to clear optional fields. Supply `null` to delete a plugin record, and `{ data: null }` to store a JSON null. Include the plugin's namespace and scope in its target. Publish one note edit per editing session rather than one per keystroke.
- Use `nextDot` and a distinct slot for each new position within the same order. `orderBetween` takes the neighboring keys, or `null` for an end of the list. Read current keys and field stamps through `field`. Use `deleted` to inspect which devices have deleted an entity. A patch never recreates it; an explicit create may restore it after observing every deletion.
- Persist each operation created by `write` before publishing it. Keep device identities and sequences stable across transports. `receive` returns `blocked` when any causal predecessor is missing; retry after receiving more operations or joining a snapshot. `coverage` describes contiguous applied prefixes, separate from snapshot sequence numbers and transport download cursors.
- Use `snapshot` to persist or bootstrap a replica and `loadSnapshot` to join a snapshot into an existing one. To seed a new sync identity, use one replica to create the initial entities and plugin values, then publish its snapshot. The host owns store validation and application, local undo/redo policy, and backup and recovery.

## Compaction

Snapshots summarize field registers and deletions. A delete also invalidates older data on dependent entities, so stale relations, map layouts, and scoped plugin values cannot reappear when a parent is restored.

Unstable note edits remain in snapshots so that a delayed concurrent edit can still turn a draft into a conflict copy. When a device writes a note again, `write` emits a discard for its own pending drafts of that note that have not yet lost to a conflicting edit it has seen. The discard keeps a superseded draft from becoming a copy, even if a replica saw the draft lose before receiving the newer write. When only one of two versions has seen a deletion of its concept or map that the other hasn't, such as a note restored by undo, that version wins regardless of time; otherwise the later stamp wins. A create that omits `notes` restores an empty note. Snapshots also keep the deletions that pending or delayed note edits may not have seen.

Once every registered writer has emitted a checkpoint after seeing those edits, the engine can compact their history. Compaction preserves copies and discarded-version IDs, including automatic discards of drafts that never became copies. If a registered device stays offline and drafts remain pending, repeated editing can add a permanent ID for each superseded draft. A checkpoint is a covered operation; `write([], now)` emits one without editing the document. The snapshot writer must have applied the checkpoints and their dependencies before passing them to `compactNotes`, so any conflicts from earlier operations have already been merged. Removed devices cannot resume from their old operation logs.

`read` groups copies by note and text, and lists only those that differ from the current note of a live concept or map. Discarding sends the observed version IDs in `versions`. A later independent edit with the same text has a new ID and can still become a copy. A discarded edit may still be present in unstable history or old files written before compaction.

`parseOperation` and `parseSnapshot` validate plaintext records and distinguish unsupported payload versions from invalid data. The folder transport owns file retention, including when a writer can delete its own covered segments, and which checkpoints count based on the registered device roster.

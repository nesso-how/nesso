import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRecordReplacement } from './record-replacement.ts'
import { persistenceSections, type PersistenceSection } from '../../shared/persistence.ts'
import { clearSyncReplacement } from '../sync/record.ts'

test('partial replacement failures roll back every record and preserve originally missing records', async (context) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'nesso-replace-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(path.join(directory, 'document.json'), 'original unreadable bytes')
  await mkdir(path.join(directory, 'preferences.json.restore-tmp'))
  const replacement = createRecordReplacement(() => directory)
  const records = Object.fromEntries(
    persistenceSections.map((section) => [section, { version: 1, section }]),
  ) as Record<PersistenceSection, unknown>
  // Both hooks run while the journal can still roll back the replacement.
  const hooks: boolean[] = []
  const hook = async () => {
    hooks.push((await readdir(directory)).includes('.nesso-restore.json'))
  }
  await assert.rejects(
    replacement.replace(records, { journaled: hook, rolledBack: hook }),
    /backupRestoreFailed/,
  )
  assert.deepEqual(hooks, [true, true])
  assert.equal(
    await readFile(path.join(directory, 'document.json'), 'utf8'),
    'original unreadable bytes',
  )
  assert.equal((await readdir(directory)).includes('.nesso-restore.json'), false)
  await assert.rejects(readFile(path.join(directory, 'preferences.json')), { code: 'ENOENT' })

  // Keep the journal if rollback cannot read the sync record to clear the restore marker.
  const syncRecord = path.join(directory, 'sync.json')
  const clearMarker = () => clearSyncReplacement(directory)
  await mkdir(syncRecord)
  await assert.rejects(
    replacement.replace(records, { rolledBack: clearMarker }),
    /backupRecoveryRequired/,
  )
  assert.ok((await readdir(directory)).includes('.nesso-restore.json'))
  await rm(syncRecord, { recursive: true })
  await writeFile(syncRecord, 'invalid JSON')
  await replacement.recover(clearMarker)
  assert.equal((await readdir(directory)).includes('.nesso-restore.json'), false)

  await writeFile(path.join(directory, 'preferences.json'), 'original preferences')
  await assert.rejects(replacement.replace(records), /backupRecoveryRequired/)
  const journal = JSON.parse(await readFile(path.join(directory, '.nesso-restore.json'), 'utf8'))
  assert.deepEqual(journal.records, {
    document: 'original unreadable bytes',
    preferences: 'original preferences',
    'plugin-storage': null,
  })
})

test('startup rolls back an interrupted replacement, including version 1 journals with a conversation, without retaining an automatic backup', async (context) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'nesso-recover-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const records = {
    document: 'original',
    preferences: null,
    conversation: 'original chat',
    'plugin-storage': 'original progress',
  }
  await writeFile(
    path.join(directory, '.nesso-restore.json'),
    JSON.stringify({ version: 1, records }),
  )
  for (const section of persistenceSections)
    await writeFile(path.join(directory, `${section}.json`), 'partly replaced')
  const replacement = createRecordReplacement(() => directory)
  let rolledBack = 0
  const recover = () =>
    replacement.recover(async () => {
      // Runs while the journal can still retry the rollback.
      assert.ok((await readdir(directory)).includes('.nesso-restore.json'))
      rolledBack++
    })
  await recover()
  await recover()
  assert.equal(rolledBack, 1)
  for (const section of ['document', 'plugin-storage'] as const)
    assert.equal(await readFile(path.join(directory, `${section}.json`), 'utf8'), records[section])
  await assert.rejects(readFile(path.join(directory, 'preferences.json')), { code: 'ENOENT' })
  assert.equal(
    (await readdir(directory)).some((name) => name.includes('restore')),
    false,
  )
  await writeFile(path.join(directory, '.nesso-restore.json'), 'invalid journal')
  await assert.rejects(replacement.recover())
  assert.equal(await readFile(path.join(directory, 'document.json'), 'utf8'), 'original')
})

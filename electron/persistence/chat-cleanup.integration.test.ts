import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { removeChatData } from './chat-cleanup.ts'

test('startup cleanup deletes chat credentials and conversations, leaving other files', async (context) => {
  const root = await mkdtemp(path.join(tmpdir(), 'nesso-chat-cleanup-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const userData = path.join(root, 'app')
  const data = path.join(root, 'data')
  await mkdir(userData)
  await mkdir(data)
  for (const name of ['ai-connections.enc', `ai-connections.enc.backup-${'a'.repeat(64)}`])
    await writeFile(path.join(userData, name), 'secret')
  for (const name of ['conversation.json', `conversation.json.backup-${'b'.repeat(64)}`])
    await writeFile(path.join(data, name), '{}')
  await writeFile(path.join(userData, 'automatic-backups.json'), '{}')
  await writeFile(path.join(data, 'document.json'), '{}')
  assert.deepEqual(await removeChatData(userData, () => data), [])
  assert.deepEqual(await readdir(userData), ['automatic-backups.json'])
  assert.deepEqual(await readdir(data), ['document.json'])
})

test('an unavailable or unreadable data folder does not keep chat credentials', async (context) => {
  const root = await mkdtemp(path.join(tmpdir(), 'nesso-chat-cleanup-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const unavailable = () => {
    throw new Error('storageUnavailable')
  }
  for (const data of [() => path.join(root, 'missing'), unavailable]) {
    await writeFile(path.join(root, 'ai-connections.enc'), 'secret')
    assert.equal((await removeChatData(root, data)).length, 1)
    assert.deepEqual(await readdir(root), [])
  }
})

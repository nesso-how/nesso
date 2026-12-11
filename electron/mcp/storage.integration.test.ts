import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import { createSecureStorage } from './storage.ts'
import { ElectronError } from '../errors.ts'

const fixture = (context: TestContext) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nesso-secure-'))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = path.join(directory, 'mcp-access.enc')
  const encryption = {
    isEncryptionAvailable: context.mock.fn(() => true),
    getSelectedStorageBackend: () => 'gnome_libsecret' as const,
    encryptString: context.mock.fn((value: string) => Buffer.from(`encrypted:${value}`)),
    decryptString: context.mock.fn((value: Buffer) => value.toString().slice('encrypted:'.length)),
  }
  return { directory, file, encryption }
}

test('secure storage writes private encrypted records and reads them back', (context) => {
  const { directory, file, encryption } = fixture(context)
  const storage = createSecureStorage(file, encryption)
  assert.equal(storage.read(), null)
  assert.equal(encryption.isEncryptionAvailable.mock.callCount(), 0)
  storage.write('secret')
  assert.equal(readFileSync(file, 'utf8'), 'encrypted:secret')
  assert.equal(createSecureStorage(file, encryption).read(), 'secret')
  assert.deepEqual(readdirSync(directory), [path.basename(file)])
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
})

test('unavailable encryption and insecure Linux backends leave existing records untouched', (context) => {
  const { file, encryption } = fixture(context)
  writeFileSync(file, 'encrypted:original')
  for (const unavailable of [
    createSecureStorage(file, { ...encryption, isEncryptionAvailable: () => false }),
    createSecureStorage(
      file,
      { ...encryption, getSelectedStorageBackend: () => 'basic_text' },
      'linux',
    ),
  ]) {
    assert.throws(() => unavailable.read(), ElectronError)
    assert.throws(() => unavailable.write('replacement'), ElectronError)
  }
  assert.equal(readFileSync(file, 'utf8'), 'encrypted:original')
})

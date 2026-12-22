import { constants } from 'node:fs'
import { mkdir, open, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { createRecordStorage } from '../../../shared/plugin-installation/storage.ts'
import { ElectronError } from '../../errors.ts'
import { saveChosenFile } from '../../files/access.ts'
import { syncDirectory } from '../../file-system.ts'

export function createPluginStorage(directory: string) {
  const invalid = () =>
    new ElectronError([{ path: 'plugins', message: 'Invalid installed package record' }])
  const save = async (
    key: string,
    file: Parameters<typeof saveChosenFile>[1],
    current = () => true,
  ) => {
    await mkdir(directory, { recursive: true })
    return (await saveChosenFile(path.join(directory, key), file, current)).saved
  }
  return createRecordStorage({
    keys: () =>
      readdir(directory).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return []
        throw error
      }),
    read: async (key, limit) => {
      const file = await open(
        path.join(directory, key),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      )
      try {
        if (!(await file.stat()).isFile()) throw invalid()
        const chunks: Buffer[] = []
        for await (const chunk of file.createReadStream({ autoClose: false, end: limit }))
          chunks.push(chunk as Buffer)
        return Buffer.concat(chunks)
      } finally {
        await file.close()
      }
    },
    write: (key, text, current) =>
      save(key, { name: 'package.json', mediaType: 'application/json', text }, current),
    backup: async (key, original) => {
      await save(key, {
        name: 'package.json',
        mediaType: 'application/json',
        base64: Buffer.from(original).toString('base64'),
      })
      await syncDirectory(directory)
    },
    remove: (key) => rm(path.join(directory, key)),
  })
}

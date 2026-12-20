import { constants } from 'node:fs'
import { open, rename, rm, type FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { fileTextLimit, type FileSaveOptions } from '@nesso-how/plugin/runtime'
import { ElectronError } from '../errors.ts'

export async function readChosenFile(
  filename: string,
  mediaType: string,
  current: () => boolean,
  byteLimit = fileTextLimit,
) {
  let file: FileHandle | undefined
  try {
    file = await open(filename, constants.O_RDONLY | constants.O_NONBLOCK)
    const stat = await file.stat()
    if (!current() || !stat.isFile() || stat.size > byteLimit)
      throw new ElectronError([
        { path: 'files', message: 'File is unavailable or exceeds its budget' },
      ])
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let text = ''
    let size = 0
    for await (const chunk of file.createReadStream({ autoClose: false, end: byteLimit })) {
      size += chunk.byteLength
      if (!current() || size > byteLimit)
        throw new ElectronError([
          { path: 'files', message: 'File reading cancelled or limit exceeded' },
        ])
      text += decoder.decode(chunk, { stream: true })
    }
    if (!current()) throw new ElectronError([{ path: 'files', message: 'File reading cancelled' }])
    return {
      name: path.basename(filename),
      mediaType,
      text: text + decoder.decode(),
    }
  } catch {
    throw new ElectronError([{ path: 'files', message: 'Could not read the chosen text file' }])
  } finally {
    await file?.close()
  }
}

export async function saveChosenFile(
  filename: string,
  options: FileSaveOptions,
  current: () => boolean,
) {
  if (!current()) return { saved: false }
  const temporary = `${filename}.${crypto.randomUUID()}.tmp`
  try {
    const file = await open(temporary, 'wx', 0o600)
    try {
      await file.writeFile(
        'text' in options ? options.text : Buffer.from(options.base64, 'base64'),
        'utf8',
      )
      await file.sync()
    } finally {
      await file.close()
    }
    if (!current()) return { saved: false }
    await rename(temporary, filename)
    return { saved: true }
  } catch {
    throw new ElectronError([{ path: 'files', message: 'Could not save the chosen file' }])
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

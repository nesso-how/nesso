import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { z } from 'zod'
import { ElectronError } from '../errors.ts'
import { logError } from '../logs.ts'

export function openLocalFile<T extends z.ZodType>(directory: string, name: string, schema: T) {
  const file = path.join(directory, name)
  const report = (error: unknown) =>
    logError(
      new ElectronError([
        { path: name, message: error instanceof Error ? error.message : String(error) },
      ]),
    )
  let value: z.infer<T> | undefined
  let readable = true
  try {
    value = schema.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      readable = false
      report(error)
    }
  }
  return {
    value,
    readable,
    write: (next: z.infer<T>) => {
      try {
        writeFileSync(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 })
        renameSync(`${file}.tmp`, file)
      } catch (error) {
        report(error)
      }
    },
  }
}

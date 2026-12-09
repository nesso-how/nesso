import type { IpcMain, NativeTheme } from 'electron'
import { z } from 'zod'
import { appearances } from '../../shared/appearance.ts'
import type { TrustedRequest } from '../ipc.ts'
import { openLocalFile } from './local-file.ts'

const appearance = z.enum(appearances)
const schema = z.strictObject({ version: z.literal(1), appearance })

export function connectAppearance(
  ipc: Pick<IpcMain, 'on'>,
  trusted: TrustedRequest,
  theme: Pick<NativeTheme, 'shouldUseDarkColors'>,
  directory: string,
): () => boolean {
  const stored = openLocalFile(directory, 'appearance.json', schema)
  let current = stored.value?.appearance ?? 'system'
  ipc.on('appearance:set', (event, input: unknown) => {
    const parsed = appearance.safeParse(input)
    if (!trusted(event) || !parsed.success || parsed.data === current) return
    current = parsed.data
    if (stored.readable) stored.write({ version: 1, appearance: current })
  })
  return () => (current === 'system' ? theme.shouldUseDarkColors : current === 'dark')
}

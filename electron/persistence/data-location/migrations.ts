import { z } from 'zod'
import { ElectronError } from '../../errors.ts'

const fail = (): never => {
  throw new ElectronError([{ path: 'dataLocation', message: 'storageConfig' }])
}
const retiredFile = z.strictObject({
  name: z.literal('conversation.json'),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
})
const configV1 = z.looseObject({
  transfer: z.looseObject({ files: z.array(z.looseObject({ name: z.unknown() })) }).optional(),
})

export type RetiredFile = z.infer<typeof retiredFile>

export function migrateDataLocation(value: unknown): {
  config: unknown
  upgraded: boolean
  retired: readonly RetiredFile[]
} {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return fail()
  if (!Object.hasOwn(value, 'version'))
    return { ...migrateDataLocation({ ...value, version: 1 }), upgraded: true }
  switch ((value as { version: unknown }).version) {
    case 1: {
      const parsed = configV1.safeParse(value)
      if (!parsed.success) return fail()
      const { transfer, ...config } = parsed.data
      const retired = (transfer?.files ?? []).filter(({ name }) => name === 'conversation.json')
      return {
        config: {
          ...config,
          version: 2,
          ...(transfer && {
            transfer: {
              ...transfer,
              files: transfer.files.filter(({ name }) => name !== 'conversation.json'),
            },
          }),
        },
        upgraded: true,
        retired: retired.map((file) => retiredFile.safeParse(file).data ?? fail()),
      }
    }
    case 2:
      return { config: value, upgraded: false, retired: [] }
    default:
      return fail()
  }
}

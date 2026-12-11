import { readdir, rm } from 'node:fs/promises'
import path from 'node:path'

export async function removeChatData(userData: string, dataDirectory: () => string) {
  const remove = async (directory: string, prefix: string) => {
    const names = (await readdir(directory)).filter((name) => name.startsWith(prefix))
    await Promise.all(names.map((name) => rm(path.join(directory, name), { force: true })))
  }
  const results = await Promise.allSettled([
    remove(userData, 'ai-connections.enc'),
    (async () => remove(dataDirectory(), 'conversation.json'))(),
  ])
  return results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []))
}

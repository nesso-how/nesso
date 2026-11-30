import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { constants } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'

const electron: string = createRequire(import.meta.url)('electron')
const activeGroups = new Set<number>()

function killGroup(group: number) {
  try {
    process.kill(-group, 'SIGKILL')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
}

function interrupt(signal: 'SIGINT' | 'SIGTERM') {
  for (const group of activeGroups) killGroup(group)
  process.exit(128 + constants.signals[signal])
}

export async function runElectron(args: readonly string[], display: number, timeout: number) {
  const processGroup = process.platform !== 'win32'
  const child = spawn(
    process.platform === 'linux' ? 'xvfb-run' : electron,
    process.platform === 'linux'
      ? ['-n', String(99 + display), '-s', '-screen 0 1280x800x24', electron, ...args]
      : args,
    { stdio: ['ignore', 'pipe', 'pipe'], detached: processGroup },
  )
  const group = processGroup ? child.pid : undefined
  if (group !== undefined) {
    if (!activeGroups.size) {
      process.on('SIGINT', interrupt)
      process.on('SIGTERM', interrupt)
    }
    activeGroups.add(group)
  }
  let output = ''
  let stdout = ''
  child.stdout.on('data', (chunk) => {
    output += chunk
    stdout += chunk
  })
  child.stderr.on('data', (chunk) => (output += chunk))
  const closed = once(child, 'close') as Promise<[number | null, NodeJS.Signals | null]>
  const deadline = new AbortController()
  try {
    const result = await Promise.race([closed, delay(timeout, null, { signal: deadline.signal })])
    if (result) {
      const [status, signal] = result
      return { status, signal, output, stdout }
    }

    if (group !== undefined) killGroup(group)
    else child.kill('SIGKILL')
    child.stdout.destroy()
    child.stderr.destroy()
    await closed
    return { status: null, signal: 'SIGKILL' as const, output, stdout }
  } finally {
    deadline.abort()
    if (group !== undefined) {
      activeGroups.delete(group)
      if (!activeGroups.size) {
        process.off('SIGINT', interrupt)
        process.off('SIGTERM', interrupt)
      }
    }
  }
}

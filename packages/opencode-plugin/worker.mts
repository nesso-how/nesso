import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify, stripVTControlCharacters } from 'node:util'
import { NessoError } from '@nesso-how/errors'

class NessoPreviewError extends NessoError {
  override name = 'NessoPreviewError'

  constructor(message: string) {
    super([{ path: '', message }])
  }
}

const FIRST_PORT = 5173
const LAST_PORT = FIRST_PORT + 99
const READY_TIMEOUT_MS = 180_000
const OUTPUT_LINES = 40
const scripts = { web: 'dev', desktop: 'desktop:dev', mobile: 'dev:mobile', site: 'site:dev' }
type Mode = keyof typeof scripts
const modes = Object.keys(scripts) as Mode[]
// These modes get a port from the plugin and open in a browser.
const browserModes: Mode[] = ['web', 'site']
const checkScripts = [
  'format:check',
  'check:architecture',
  'analyze --summary',
  'typecheck',
  'lint',
]
type Target = { directory: string; mode: Mode }
type ChildRun = { directory: string; output: string[]; child?: ChildProcess }
type PreviewRun = ChildRun &
  Target & {
    visible: boolean
    url: string
    ready: boolean
    stopping: boolean
    finished?: boolean
    startup?: Promise<string>
    reservedPort?: number
  }
type CheckResult = {
  script: string
  status: 'idle' | 'pending' | 'running' | 'passed' | 'failed'
  output: string
  stale: boolean
  fingerprint?: string
}
type Check = { directory: string; running: boolean; results: CheckResult[]; run?: ChildRun }
type Request = { id: string } & (
  | { method: 'start' | 'stop'; input: Target }
  | { method: 'check'; input: { directory: string; scripts: string[] } }
)

const supportedModes = (directory: string) => {
  try {
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
    if (manifest.name !== 'nesso') return []
    return modes.filter(
      (mode) =>
        typeof manifest.scripts?.[scripts[mode]] === 'string' &&
        (mode !== 'desktop' || typeof manifest.scripts?.dev === 'string'),
    )
  } catch {
    return []
  }
}

const portIsFree = (port: number) =>
  new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })

const processes = () =>
  execFileSync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,pgid=,command='], {
    encoding: 'utf8',
    timeout: 1000,
  })
    .split('\n')
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line)
      if (!match) return []
      const [, pid, parent, group, command] = match
      return [{ pid: Number(pid), parent: Number(parent), group: Number(group), command }]
    })

const processTree = (pid: number, snapshot: ReturnType<typeof processes>) => {
  const tree = [pid]
  for (const parent of tree) {
    for (const entry of snapshot) {
      if (entry.parent === parent) tree.push(entry.pid)
    }
  }
  return tree
}

const urlForPort = (port: number) => `http://127.0.0.1:${port}/`

const preview = (directory: string, mode: Mode, visible = true): PreviewRun => ({
  directory,
  mode,
  visible,
  url: '',
  ready: false,
  stopping: false,
  output: [],
})

const freePort = async (reserved: Set<number>) => {
  for (let port = FIRST_PORT; port <= LAST_PORT; port++) {
    if (reserved.has(port) || !(await portIsFree(port))) continue
    reserved.add(port)
    return port
  }
  throw new NessoPreviewError(`No free port between ${FIRST_PORT} and ${LAST_PORT}`)
}

const mobileUrl = (output: string) =>
  /\bLocal:\s+(http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d+\/)/.exec(
    stripVTControlCharacters(output),
  )?.[1]

const launch = (run: ChildRun | PreviewRun, command: string, env = {}) => {
  const child = spawn(process.env.SHELL || '/bin/sh', ['-ilc', `exec pnpm ${command}`], {
    cwd: run.directory,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env, FORCE_COLOR: '0' },
  })
  run.child = child
  const exited = new Promise<number | null>((resolve) => {
    child.once('close', resolve)
    child.once('error', (error) => run.output.push(error.message))
  })
  const collect = (chunk: Buffer) => {
    run.output.push(...String(chunk).split('\n').filter(Boolean))
    run.output.splice(0, Math.max(0, run.output.length - OUTPUT_LINES))
  }
  let tail = ''
  child.stdout.on('data', (chunk) => {
    collect(chunk)
    if ('mode' in run && run.mode === 'mobile' && !run.url) {
      tail = (tail + chunk).slice(-4096)
      run.url = mobileUrl(tail) ?? ''
    }
  })
  child.stderr.on('data', collect)
  return exited
}

const terminate = (run: ChildRun) => {
  const pid = run.child?.pid
  if (!pid) return
  const snapshot = processes()
  if (
    !snapshot.some(
      (entry) => entry.pid === pid && entry.parent === process.pid && entry.group === pid,
    )
  )
    return

  // pnpm can launch the script in a separate process group.
  for (const member of processTree(pid, snapshot).reverse()) {
    try {
      process.kill(member, 'SIGTERM')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    }
  }
}

const answers = (url: string) =>
  fetch(url, { signal: AbortSignal.timeout(1000), redirect: 'manual' }).then(
    (response) => response.ok,
    () => false,
  )

const desktopRunning = (pid: number | undefined) => {
  if (!pid) return false
  const snapshot = processes()
  const descendants = new Set(processTree(pid, snapshot))
  return snapshot.some(
    (entry) =>
      descendants.has(entry.pid) &&
      /[/ ]electron(?:\.exe)?\s+\.\s+--dev(?:\s|$)/i.test(entry.command),
  )
}

const execFileAsync = promisify(execFile)

// Changes to HEAD, the index, or any modified or untracked file alter the fingerprint.
const worktreeFingerprint = async (directory: string) => {
  const git = async (...args: string[]) =>
    (
      await execFileAsync('git', ['--no-optional-locks', ...args], {
        cwd: directory,
        timeout: 5000,
        maxBuffer: 16 * 1024 * 1024,
      })
    ).stdout
  try {
    const [head, status] = await Promise.all([
      git('rev-parse', 'HEAD'),
      git('status', '--porcelain=v1', '-z', '--untracked-files=all'),
    ])
    const stamps = await Promise.all(
      status
        .split('\0')
        .filter(Boolean)
        .map((entry) =>
          stat(join(directory, entry.slice(3))).then(
            ({ mtimeMs, size }) => `${mtimeMs}:${size}`,
            () => '-',
          ),
        ),
    )
    return [head, status, ...stamps].join('\n')
  } catch {
    // Without Git, results never become stale.
  }
}

const finishedCheck = ({ status }: CheckResult) => status === 'passed' || status === 'failed'

const keyOf = ({ directory, mode }: Target) => `${mode}\0${directory}`

const manage = (signal: AbortSignal, send: (message: object) => void) => {
  const runs = new Map<string, PreviewRun>()
  const checks = new Map<string, Check>()
  const reserved = new Set<number>()
  const lookup = (directory: string, mode: Mode) => runs.get(keyOf({ directory, mode }))
  const changed = () => {
    if (!signal.aborted) send({ state: state() })
  }
  const logError = (error: unknown) => console.error('Could not manage Nesso previews:', error)

  const finish = (run: PreviewRun) => {
    if (run.finished) return
    run.finished = true
    runs.delete(keyOf(run))
    if (run.reservedPort !== undefined) reserved.delete(run.reservedPort)
    changed()
    if (run.mode === 'desktop') {
      const web = lookup(run.directory, 'web')
      if (web && !web.visible) stop(web)
    } else if (run.mode === 'web') {
      const desktop = lookup(run.directory, 'desktop')
      if (desktop?.child) stop(desktop)
    }
  }

  const stop = (run: PreviewRun) => {
    if (run.stopping) return
    terminate(run)
    run.stopping = true
    if (run.child) changed()
    else finish(run)
  }

  const watch = (run: PreviewRun, exited: Promise<number | null>) => {
    void exited
      .then((code) => {
        finish(run)
        if (!signal.aborted && run.ready && !run.stopping && code !== 0)
          send({
            event: 'exited',
            data: { directory: run.directory, mode: run.mode, output: run.output.join('\n') },
          })
      })
      .catch(logError)
  }

  const startPreview = async (run: PreviewRun) => {
    let exited
    if (browserModes.includes(run.mode)) {
      const port = await freePort(reserved)
      if (run.stopping || signal.aborted) {
        reserved.delete(port)
        return ''
      }
      run.reservedPort = port
      run.url = urlForPort(port)
      exited = launch(run, `${scripts[run.mode]} --host 127.0.0.1 --port ${port} --strictPort`)
    } else if (run.mode === 'desktop') {
      const web = ensure(run.directory, 'web', false)
      if (web.stopping) throw new NessoPreviewError('The Web server is still stopping')
      run.url = (await web.startup) ?? ''
      if (web.stopping || web.finished)
        throw new NessoPreviewError('The Web server stopped during launch')
      if (!run.url || run.stopping || signal.aborted) return ''
      exited = launch(run, scripts.desktop, { NESSO_DEV_PORT: new URL(run.url).port })
    } else {
      exited = launch(run, scripts.mobile)
    }
    watch(run, exited)
    changed()
    const deadline = Date.now() + READY_TIMEOUT_MS
    while (!run.finished && !run.stopping && Date.now() < deadline) {
      const ready =
        run.url &&
        (run.mode !== 'desktop' || desktopRunning(run.child?.pid)) &&
        (await answers(run.url))
      if (ready && !run.finished && !run.stopping) {
        run.ready = true
        changed()
        return run.url
      }
      await Promise.race([new Promise((resolve) => setTimeout(resolve, 500)), exited])
    }
    if (run.stopping || signal.aborted) return ''
    if (run.finished)
      throw new NessoPreviewError(run.output.at(-1) ?? 'Preview exited before it was ready')
    throw new NessoPreviewError(`No preview after ${READY_TIMEOUT_MS / 1000}s`)
  }

  const ensure = (directory: string, mode: Mode, visible = true) => {
    const existing = lookup(directory, mode)
    if (existing) {
      if (visible && !existing.visible && !existing.stopping) {
        existing.visible = true
        changed()
      }
      return existing
    }
    const run = preview(directory, mode, visible)
    runs.set(keyOf(run), run)
    run.startup = startPreview(run)
      .catch((error) => {
        if (run.child && !run.finished) stop(run)
        throw error
      })
      .finally(() => {
        if (!run.child) finish(run)
      })
    changed()
    return run
  }

  // Runs every selected check, even after a failure, and keeps earlier results of the others.
  const runChecks = async (directory: string, selected: string[]) => {
    const entry: Check = checks.get(directory) ?? {
      directory,
      running: false,
      results: checkScripts.map((script) => ({ script, status: 'idle', output: '', stale: false })),
    }
    checks.set(directory, entry)
    const results = entry.results.filter((result) => selected.includes(result.script))
    entry.running = true
    for (const result of results)
      Object.assign(result, { status: 'pending', output: '', stale: false, fingerprint: undefined })
    changed()
    try {
      for (const result of results) {
        if (signal.aborted) return
        result.status = 'running'
        changed()
        result.fingerprint = await worktreeFingerprint(directory)
        if (signal.aborted) return
        entry.run = { directory, output: [] }
        const code = await launch(entry.run, result.script)
        result.status = code === 0 ? 'passed' : 'failed'
        result.output = code === 0 ? '' : entry.run.output.join('\n')
        changed()
      }
    } finally {
      entry.running = false
      entry.run = undefined
      changed()
    }
    if (!signal.aborted) {
      const failed = results
        .filter((result) => result.status === 'failed')
        .map(({ script }) => script)
      send({ event: 'checked', data: { directory, failed } })
    }
  }

  const state = () => ({
    servers: [...runs.values()]
      .filter((run) => run.visible)
      .map(({ directory, mode, url, ready, stopping }) => ({
        directory,
        mode,
        url,
        ready,
        stopping,
      })),
    checks: [...checks.values()].map(({ directory, running, results }) => ({
      directory,
      running,
      results: results.map(({ script, status, output, stale }) => ({
        script,
        status,
        output,
        stale,
      })),
    })),
  })
  const actions = {
    start: async ({ directory, mode }: Target) => {
      if (!supportedModes(directory).includes(mode))
        throw new NessoPreviewError(`${directory} does not support ${mode} preview`)
      const run = ensure(directory, mode)
      const url = await run.startup
      return run.stopping || run.finished ? '' : url
    },
    stop: ({ directory, mode }: Target) => {
      const run = lookup(directory, mode)
      if (!run) return
      if (mode === 'web' && lookup(directory, 'desktop')) {
        run.visible = false
        changed()
      } else {
        stop(run)
      }
    },
    check: async ({ directory, scripts: selected }: { directory: string; scripts: string[] }) => {
      if (!supportedModes(directory).length)
        throw new NessoPreviewError(`${directory} is not a Nesso checkout`)
      if (!Array.isArray(selected) || selected.some((script) => !checkScripts.includes(script)))
        throw new NessoPreviewError('Unknown Nesso check')
      if (checks.get(directory)?.running) return
      void runChecks(directory, selected).catch(logError)
    },
  }

  let refreshing = false
  const markStaleChecks = async () => {
    if (refreshing) return
    refreshing = true
    try {
      for (const entry of checks.values()) {
        if (!entry.results.some((result) => result.fingerprint && finishedCheck(result))) continue
        const current = await worktreeFingerprint(entry.directory)
        if (!current || signal.aborted) continue
        let flipped = false
        for (const result of entry.results) {
          if (!result.fingerprint || !finishedCheck(result)) continue
          const stale = result.fingerprint !== current
          flipped ||= stale !== result.stale
          result.stale = stale
        }
        if (flipped) changed()
      }
    } finally {
      refreshing = false
    }
  }

  const monitor = setInterval(() => void markStaleChecks().catch(logError), 2000)

  signal.addEventListener(
    'abort',
    () => {
      clearInterval(monitor)
      const safely = (action: () => void) => {
        try {
          action()
        } catch (error) {
          logError(error)
        }
      }
      for (const run of runs.values()) safely(() => stop(run))
      for (const { run } of checks.values()) if (run) safely(() => terminate(run))
    },
    { once: true },
  )
  return actions
}

const runWorker = () => {
  const input = createInterface({ input: process.stdin })
  const controller = new AbortController()
  const send = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`)
  const actions = manage(controller.signal, send)
  const close = () => {
    if (controller.signal.aborted) return
    controller.abort()
    input.close()
    process.stdin.destroy()
  }
  process.on('SIGTERM', close)
  input.on('close', close)
  process.stdout.on('error', close)
  input.on('line', async (line) => {
    if (controller.signal.aborted) return
    let id: string | undefined
    try {
      const request: Request = JSON.parse(line)
      id = request.id
      if (!['start', 'stop', 'check'].includes(request.method))
        throw new NessoPreviewError('Unknown action')
      const result =
        request.method === 'check'
          ? await actions.check(request.input)
          : await actions[request.method](request.input)
      if (!controller.signal.aborted) send({ id, result })
    } catch (error) {
      if (!controller.signal.aborted)
        send({ id, error: error instanceof Error ? error.message : String(error) })
    }
  })
  send({ ready: true })
}

runWorker()

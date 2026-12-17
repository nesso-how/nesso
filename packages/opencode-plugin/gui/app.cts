'use strict'

const plugin = require('@opencode/plugin')

module.exports = (workerSource: string) =>
  plugin.defineApp((ctx) => {
    const { Contracts, Process, Toast } = ctx.services
    const empty = { servers: [], checks: [] }
    const pending = new Map()
    let state = empty
    let completedStarts = []
    let worker
    let ready = false
    const queue = []

    const publish = () => Contracts.Provide('nesso', { ...state, completedStarts, request })

    function flush() {
      if (!ready) return
      for (const line of queue.splice(0)) {
        if (!worker.Write(line)) {
          worker.Kill()
          break
        }
      }
    }

    function startWorker() {
      const child = Process.Spawn({
        program: '/bin/sh',
        // The login shell supplies Node from the user's PATH. An environment variable carries
        // the worker without shell interpolation and also works in shells without `$1`, such as fish.
        args: [
          '-c',
          'exec "${SHELL:-/bin/sh}" -ilc \'exec env -u NESSO_WORKER node -e "$NESSO_WORKER"\'',
        ],
        env: { NESSO_WORKER: workerSource },
        keepStdin: true,
      })
      let stdout = ''
      let stderr = ''
      child.Output.Connect((stream, text) => {
        if (stream === 'stderr') {
          stderr = (stderr + text).slice(-2000)
          return
        }
        const lines = (stdout + text).split('\n')
        stdout = lines.pop()
        for (const line of lines) {
          let message
          try {
            message = JSON.parse(line)
          } catch {
            continue
          }
          if (message.ready) {
            ready = true
            flush()
          } else if (message.state) {
            state = message.state
            publish()
          } else if (message.event === 'exited') {
            const { mode, directory, output } = message.data
            Toast.Error(
              `Nesso: ${mode} exited · ${folderName(directory)}`,
              output.split('\n').slice(-5).join('\n'),
            )
          } else if (message.event === 'checked') {
            const { directory, failed } = message.data
            if (failed.length)
              Toast.Error(`Nesso: checks failed · ${folderName(directory)}`, failed.join(', '))
            else Toast.Success(`Nesso: checks passed · ${folderName(directory)}`)
          } else if (pending.has(message.id)) {
            const action = pending.get(message.id)
            pending.delete(message.id)
            if (message.error) Toast.Error(`Nesso: ${action} failed`, message.error)
            if (action === 'start') {
              completedStarts = [
                ...completedStarts.slice(-29),
                { id: message.id, url: message.result || '' },
              ]
              publish()
            }
          }
        }
      })
      child.Exited.Connect((exit) => {
        worker = undefined
        ready = false
        queue.length = 0
        for (const [id, action] of pending) {
          if (action === 'start') completedStarts.push({ id, url: '' })
        }
        completedStarts = completedStarts.slice(-30)
        pending.clear()
        state = empty
        publish()
        Toast.Error(
          'Nesso: preview worker exited',
          exit.error || stderr.trim() || `Exit code: ${exit.code}`,
        )
      })
      return child
    }

    function request(id, method, input) {
      try {
        worker ||= startWorker()
        pending.set(id, method)
        queue.push(`${JSON.stringify({ id, method, input })}\n`)
        flush()
        return true
      } catch (error) {
        Toast.Error(`Nesso: ${method} failed`, String(error.message || error))
        return false
      }
    }

    publish()
  })

const folderName = (directory) => directory.split('/').filter(Boolean).pop() || directory

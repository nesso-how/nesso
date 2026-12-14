import type { Socket } from 'node:net'
import type { Readable, Writable } from 'node:stream'

export function relay(
  connect: (address: string) => Socket,
  address: string,
  input: Readable,
  output: Writable,
  done: () => void,
) {
  const pending = new Map<string, unknown>()
  let socket: Socket | undefined
  let ended = false
  const parse = (line: string) => {
    try {
      const message = JSON.parse(line)
      return message && typeof message === 'object' ? message : {}
    } catch {
      return {}
    }
  }
  const fail = (id: unknown, message: string) =>
    output.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message } })}\n`)
  const lines = (stream: Readable, each: (line: string) => void) => {
    let buffer = ''
    stream.setEncoding('utf8')
    stream.on('data', (chunk: string) => {
      const parts = (buffer + chunk).split('\n')
      buffer = parts.pop()!
      for (const line of parts) if (line.trim()) each(line)
    })
  }
  const open = () => {
    const next = connect(address)
    socket = next
    lines(next, (line) => {
      const { id, method } = parse(line)
      if (method === undefined && id !== undefined) pending.delete(JSON.stringify(id))
      output.write(`${line}\n`)
    })
    next.on('error', () => {})
    next.on('close', () => {
      socket = undefined
      for (const id of pending.values())
        fail(id, 'Nesso is not reachable. Open Nesso and start the MCP server in settings')
      pending.clear()
      if (ended) done()
    })
  }
  lines(input, (line) => {
    const { id, method, params } = parse(line)
    if (Buffer.byteLength(line) >= 1_048_576) {
      if (id !== undefined) fail(id, 'Request exceeds 1 MiB')
      return
    }
    if (method === 'notifications/cancelled') pending.delete(JSON.stringify(params?.requestId))
    else if (typeof method === 'string' && id !== undefined) pending.set(JSON.stringify(id), id)
    if (!socket) open()
    socket!.write(`${line}\n`)
  })
  input.on('end', () => {
    ended = true
    if (socket) socket.end()
    else done()
  })
}

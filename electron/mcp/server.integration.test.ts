import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { createConnection, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import {
  StdioClientTransport,
  type StdioServerParameters,
} from '@modelcontextprotocol/sdk/client/stdio.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { aiMcpTools, aiTools } from '@nesso-how/ai'
import { mcpAddress } from './address.ts'
import { claudeRelay } from './clients.ts'
import { startMcpServer } from './server.ts'
import { pluginApiVersion } from '@nesso-how/plugin/runtime'

const addressFor = async (t: TestContext) => {
  const root = await mkdtemp(path.join(tmpdir(), 'nesso-mcp-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return mcpAddress(root)
}
const open = async (t: TestContext, address: string) => {
  const socket = createConnection(address)
  await once(socket, 'connect')
  t.after(() => socket.destroy())
  return socket
}
const connect = async (t: TestContext, address: string) => {
  const socket = await open(t, address)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(new StdioServerTransport(socket, socket))
  t.after(() => client.close())
  return { client, socket }
}

test('MCP serves validated tools with host results and errors on a socket only its user can open', async (t) => {
  const calls: unknown[] = []
  const address = await addressFor(t)
  if (process.platform !== 'win32') t.after(process.umask.bind(process, process.umask(0o002)))
  const server = await startMcpServer(
    async (name, input) => {
      calls.push({ name, input })
      if (name === 'capture_plugin_panel') return { value: { data: 'iVBORw0KGgo=' } }
      return name === 'history'
        ? { issues: [{ path: 'mcp', message: 'Rejected by host' }] }
        : { value: { status: 'applied' } }
    },
    'test',
    address,
  )
  t.after(() => server.close())
  if (process.platform !== 'win32') {
    assert.equal(process.umask(), 0o002)
    assert.equal((await stat(address)).mode & 0o777, 0o700)
  }
  const oversized = await open(t, address)
  oversized.write('x'.repeat(1_048_577))
  await once(oversized, 'close')
  assert.equal(calls.length, 0)
  const { client } = await connect(t, address)
  const { tools } = await client.listTools()
  assert.deepEqual(
    tools.map(({ name }) => name).sort(),
    Object.keys({ ...aiTools, ...aiMcpTools }).sort(),
  )
  assert.ok(
    tools.find(({ name }) => name === 'edit')?.description?.startsWith(aiTools.edit.description),
  )
  assert.equal(tools.find(({ name }) => name === 'read_docs')?.annotations?.readOnlyHint, true)
  assert.deepEqual(tools.find(({ name }) => name === 'read_docs')?.inputSchema.properties?.topic, {
    type: 'string',
    enum: aiTools.read_docs.inputSchema.shape.topic.options,
  })
  const read = await client.callTool({ name: 'concepts', arguments: { query: 'One' } })
  assert.deepEqual(read.content, [{ type: 'text', text: '{"status":"applied"}' }])
  assert.deepEqual(calls[0], {
    name: 'concepts',
    input: aiTools.concepts.inputSchema.parse({ query: 'One' }),
  })
  const contentId = 'a'.repeat(64)
  const capture = await client.callTool({
    name: 'capture_plugin_panel',
    arguments: { name: 'nesso-plugin-local', contentId },
  })
  assert.deepEqual(capture.content, [
    { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
  ])
  assert.equal(
    tools.find(({ name }) => name === 'capture_plugin_panel')?.annotations?.readOnlyHint,
    true,
  )
  const rejected = await client.callTool({ name: 'history', arguments: { action: 'undo' } })
  assert.equal(rejected.isError, true)
  const invalid = await client.callTool({
    name: 'edit',
    arguments: { operations: [{ kind: 'document.reset', id: 'urn:fresh' }] },
  })
  assert.equal(invalid.isError, true)
  const invalidDocs = await client.callTool({
    name: 'read_docs',
    arguments: { topic: '../../packages/plugin/README.md' },
  })
  assert.equal(invalidDocs.isError, true)
  assert.equal(calls.length, 3)
})

const relays = [
  {
    name: 'relay.ts',
    skip: false,
    launch: async (_: TestContext, address: string): Promise<StdioServerParameters> => ({
      command: process.execPath,
      args: ['-e', claudeRelay],
      env: { NESSO_MCP_SOCKET: address },
    }),
  },
  {
    name: 'relay.c',
    skip: process.platform === 'win32',
    launch: async (t: TestContext, address: string): Promise<StdioServerParameters> => {
      const root = await mkdtemp(path.join(tmpdir(), 'nesso-mcp-relay-'))
      t.after(() => rm(root, { recursive: true, force: true }))
      const command = path.join(root, 'nesso-mcp')
      await promisify(execFile)('cc', [
        ...['-std=c11', '-Wall', '-Wextra', '-Wpedantic', '-Werror'],
        ...['-o', command, 'electron/mcp/relay.c'],
      ])
      return { command, args: [address] }
    },
  },
]

for (const { name, skip, launch } of relays) {
  test(
    `${name} forwards stdio to the socket, explains when Nesso is unreachable and recovers`,
    { skip },
    async (t) => {
      const address = await addressFor(t)
      const execute = async () => ({ value: { status: 'applied' } })
      const parameters = await launch(t, address)
      const relay = async () => {
        const client = new Client({ name: 'test', version: '1' })
        await client.connect(new StdioClientTransport(parameters))
        t.after(() => client.close())
        return client
      }
      await assert.rejects(relay(), /Nesso is not reachable/)
      const first = await startMcpServer(execute, 'test', address)
      const client = await relay()
      const call = () => client.callTool({ name: 'context', arguments: {} })
      assert.deepEqual((await call()).content, [{ type: 'text', text: '{"status":"applied"}' }])
      await assert.rejects(
        client.callTool({ name: 'concepts', arguments: { query: 'x'.repeat(1_048_576) } }),
        /Request exceeds 1 MiB/,
      )
      assert.equal((await call()).isError, false)
      await first.close()
      await assert.rejects(call(), /Nesso is not reachable/)
      const second = await startMcpServer(execute, 'test', address)
      t.after(() => second.close())
      assert.equal((await call()).isError, false)
    },
  )

  test(`${name} fails only requests left unanswered when Nesso stops`, { skip }, async (t) => {
    const address = await addressFor(t)
    const methods: unknown[] = []
    const server = createServer((socket) => {
      let buffer = ''
      socket.on('data', (data) => {
        const lines = (buffer + data).split('\n')
        buffer = lines.pop()!
        for (const line of lines) {
          const { id, method } = JSON.parse(line)
          methods.push(method)
          if (id === 0) socket.write('{ "result": {}, "id": 0, "jsonrpc": "2.0" }\n')
          if (id === 3) socket.destroy()
        }
      })
    })
    await new Promise<void>((resolve) => server.listen(address, resolve))
    t.after(() => server.close())
    const { command, args, env } = await launch(t, address)
    const child = spawn(command, args, { env: { ...process.env, ...env } })
    let written = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => (written += chunk))
    const send = (message: object) =>
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
    send({ id: 0, method: 'ping' })
    await once(child.stdout, 'data')
    send({ method: 'notifications/initialized' })
    send({ id: 'two', method: 'tools/call' })
    send({ id: 3, method: 'ping' })
    child.stdin.end()
    await once(child, 'close')
    assert.deepEqual(
      written
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line).id),
      [0, 'two', 3],
    )
    assert.deepEqual(methods, ['ping', 'notifications/initialized', 'tools/call', 'ping'])
  })
}

test('MCP plugin proposals forward only the package entry read from its directory', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'nesso-mcp-plugin-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = path.join(root, 'theme')
  await mkdir(path.join(directory, 'dist'), { recursive: true })
  await mkdir(path.join(directory, 'fonts'))
  const definition = await readFile('packages/plugin/test/theme.json', 'utf8')
  const manifest = {
    name: 'nesso-plugin-theme',
    version: '1.0.0',
    nesso: {
      apiVersion: pluginApiVersion,
      kind: 'theme',
      entry: 'dist/definition.json',
      writes: [],
      capabilities: [],
    },
  }
  await writeFile(path.join(directory, 'package.json'), JSON.stringify(manifest))
  await writeFile(path.join(directory, 'dist/definition.json'), definition)
  await writeFile(path.join(directory, 'fonts/a.woff2'), 'wOF2')
  await writeFile(path.join(directory, 'fonts/unused.woff2'), 'wOF2')
  await writeFile(path.join(root, 'outside.woff2'), 'wOF2')
  const calls: unknown[] = []
  const address = await addressFor(t)
  const server = await startMcpServer(
    async (name, input) => {
      calls.push({ name, input })
      return { value: { status: 'cancelled' } }
    },
    'test',
    address,
  )
  t.after(() => server.close())
  const { client } = await connect(t, address)
  const propose = async (target: string) =>
    JSON.parse(
      (
        (await client.callTool({ name: 'propose_plugin', arguments: { directory: target } }))
          .content as { text: string }[]
      )[0].text,
    )
  assert.deepEqual(await propose(directory), { status: 'cancelled' })
  const bytes = (text: string) => new Uint8Array(Buffer.from(text))
  assert.deepEqual(calls, [
    {
      name: 'propose_plugin',
      input: {
        package: {
          manifest,
          files: [{ path: 'dist/definition.json', bytes: bytes(definition) }],
        },
      },
    },
  ])
  await rm(path.join(directory, 'dist/definition.json'))
  await symlink(path.join(root, 'outside.woff2'), path.join(directory, 'dist/definition.json'))
  for (const [target, issue] of [
    ['theme', { path: 'directory', message: 'Expected the absolute path of a package directory' }],
    [
      directory,
      { path: 'dist/definition.json', message: 'Expected a file inside the package directory' },
    ],
  ] as const)
    assert.deepEqual(await propose(target), { status: 'failed', issues: [issue] })
  assert.equal(calls.length, 1)
})

test(
  'MCP cancellation, disconnect and shutdown abort pending host requests',
  { timeout: 5000 },
  async (t) => {
    const address = await addressFor(t)
    for (const action of ['cancel', 'disconnect', 'stop']) {
      const started = Promise.withResolvers<void>()
      const aborted = Promise.withResolvers<void>()
      const server = await startMcpServer(
        async (_name, _input, signal) => {
          if (_name === 'selection') return { value: {} }
          started.resolve()
          return new Promise((resolve) =>
            signal.addEventListener(
              'abort',
              () => {
                aborted.resolve()
                resolve({ issues: [{ path: 'mcp', message: 'Cancelled' }] })
              },
              { once: true },
            ),
          )
        },
        'test',
        address,
      )
      t.after(() => server.close())
      const { client, socket } = await connect(t, address)
      const controller = new AbortController()
      const response = client
        .callTool({ name: 'context', arguments: {} }, undefined, { signal: controller.signal })
        .catch(() => null)
      await started.promise
      if (action === 'cancel') controller.abort()
      else if (action === 'disconnect') socket.destroy()
      else await server.close()
      await aborted.promise
      if (action !== 'cancel') await client.close()
      await response
      if (action === 'cancel')
        assert.equal((await client.callTool({ name: 'selection', arguments: {} })).isError, false)
      await client.close()
      if (action !== 'stop') await server.close()
    }
  },
)

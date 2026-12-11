import assert from 'node:assert/strict'
import test from 'node:test'
import { request } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { aiMcpTools, aiTools } from '@nesso-how/ai'
import { claudeRelay } from './clients.ts'
import { startMcpServer } from './server.ts'
import { pluginApiVersion } from '@nesso-how/plugin/runtime'

const headers = (token: string) => ({
  Authorization: `Bearer ${token}`,
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
})
const call = {
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: { name: 'context', arguments: {} },
}
const token = '1'.repeat(64)
const post = (url: string, override: Record<string, string>, body = JSON.stringify(call)) =>
  new Promise<number>((resolve, reject) => {
    const req = request(
      url,
      { method: 'POST', headers: { ...headers(token), ...override } },
      (response) => {
        response.resume()
        resolve(response.statusCode!)
      },
    )
    req.on('error', reject)
    req.end(body)
  })
const connect = async (url: string) => {
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: headers(token) } }),
  )
  return client
}

test('MCP authenticates local requests and exposes validated tools with host results and errors', async (t) => {
  const calls: unknown[] = []
  const server = await startMcpServer(
    async (name, input) => {
      calls.push({ name, input })
      if (name === 'capture_plugin_panel') return { value: { data: 'iVBORw0KGgo=' } }
      return name === 'history'
        ? { issues: [{ path: 'mcp', message: 'Rejected by host' }] }
        : { value: { status: 'applied' } }
    },
    'test',
    token,
    0,
  )
  t.after(() => server.close())
  for (const [override, status, body = JSON.stringify(call)] of [
    [{ Authorization: '' }, 401],
    [{ Authorization: `Bearer ${'0'.repeat(64)}` }, 401],
    [{ Origin: 'https://evil.example' }, 403],
    [{ Host: 'evil.example' }, 403],
    [{}, 413, 'x'.repeat(1_048_577)],
  ] as const)
    assert.equal(await post(server.state.url, override, body), status)
  assert.equal(calls.length, 0)
  const client = await connect(server.state.url)
  t.after(() => client.close())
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

test('MCP clients keep working across server restarts and stale sessions', async (t) => {
  const execute = async () => ({ value: { status: 'applied' } })
  const first = await startMcpServer(execute, 'test', token, 0)
  const client = await connect(first.state.url)
  t.after(() => client.close())
  await first.close()
  const second = await startMcpServer(execute, 'test', token, Number(new URL(first.state.url).port))
  t.after(() => second.close())
  assert.equal((await client.callTool({ name: 'context', arguments: {} })).isError, false)
  assert.equal(await post(second.state.url, { 'Mcp-Session-Id': 'stale' }), 200)
})

test('The Claude Desktop relay forwards stdio to the server and explains connection failures', async (t) => {
  const server = await startMcpServer(
    async () => ({ value: { status: 'applied' } }),
    'test',
    token,
    0,
  )
  t.after(() => server.close())
  const relay = async (secret: string) => {
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ['-e', claudeRelay],
        env: { NESSO_MCP_URL: server.state.url, NESSO_MCP_TOKEN: secret },
      }),
    )
    t.after(() => client.close())
    return client
  }
  await assert.rejects(relay('0'.repeat(64)), /Connect Claude Desktop again/)
  const client = await relay(token)
  const { content } = await client.callTool({ name: 'context', arguments: {} })
  assert.deepEqual(content, [{ type: 'text', text: '{"status":"applied"}' }])
  await server.close()
  await assert.rejects(
    client.callTool({ name: 'context', arguments: {} }),
    /Nesso is not reachable/,
  )
})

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
  const server = await startMcpServer(
    async (name, input) => {
      calls.push({ name, input })
      return { value: { status: 'cancelled' } }
    },
    'test',
    token,
    0,
  )
  t.after(() => server.close())
  const client = await connect(server.state.url)
  t.after(() => client.close())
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
        token,
        0,
      )
      t.after(() => server.close())
      const client = await connect(server.state.url)
      t.after(() => client.close())
      const controller = new AbortController()
      const response = client
        .callTool({ name: 'context', arguments: {} }, undefined, { signal: controller.signal })
        .catch(() => null)
      await started.promise
      if (action === 'cancel') controller.abort()
      else if (action === 'disconnect') await client.close()
      else await server.close()
      await aborted.promise
      await response
      if (action === 'cancel')
        assert.equal((await client.callTool({ name: 'selection', arguments: {} })).isError, false)
      await client.close()
      if (action !== 'stop') await server.close()
    }
  },
)

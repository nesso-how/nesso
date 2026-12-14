import assert from 'node:assert/strict'
import {
  chmod,
  lstat,
  lutimes,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import {
  commandLine,
  connectOpencode,
  lmStudioLink,
  opencodeConfigFile,
  withCodexServer,
} from './clients.ts'

const command = { command: '/Applications/Nesso Beta.app/Contents/MacOS/Nesso', args: ['mcp'] }
const block = `[mcp_servers.nesso]
command = "${command.command}"
args = ["mcp"]`

test('Codex configuration gains or replaces only the Nesso server table', () => {
  assert.equal(withCodexServer('', command), `${block}\n`)
  const other = `model = "x" # keep

[mcp_servers.other]
url = "http://127.0.0.1:1/mcp"
`
  assert.equal(withCodexServer(other, command), `${other.trimEnd()}\n\n${block}\n`)
  const existing = `instructions = """
\\"""
[mcp_servers.nesso]
"""

[ mcp_servers . "nesso" ]
url = "http://old/mcp"
enabled = false # """
note = """a\\""""" # """ """
lit = '''a'''' # ''' '''
http_headers = { Authorization = "Bearer old" }

# Next table
[features]
memories = true
d = '"""'
e = "'''"`
  const replaced = `instructions = """
\\"""
[mcp_servers.nesso]
"""

${block}

# Next table
[features]
memories = true
d = '"""'
e = "'''"`
  assert.equal(withCodexServer(existing, command), replaced)
  assert.equal(
    withCodexServer(existing.replaceAll('\n', '\r\n'), command),
    replaced.replaceAll('\n', '\r\n'),
  )
})

test('Codex configuration is left untouched when Nesso is defined in another form', () => {
  for (const text of [
    `${block}\n[mcp_servers.nesso.env]\nA = "b"`,
    `${block}\n${block}`,
    '[[mcp_servers.nesso]]\nurl = "x"',
    '[mcp_servers]\nnesso = { url = "x" }',
    'mcp_servers = { other = { url = "x" } }',
    `${block}\n[profiles."night[work]"]\nmodel = "x"`,
    '[mcp_servers."\\u006eesso"]\nurl = "x"',
    'instructions = """\n[mcp_servers.nesso]',
  ])
    assert.equal(withCodexServer(text, command), 'unsafe', text)
})

test('The LM Studio link and the copied command run the Nesso executable as a bridge', () => {
  const link = new URL(lmStudioLink(command))
  assert.equal(`${link.protocol}//${link.host}`, 'lmstudio://add_mcp')
  assert.equal(link.searchParams.get('name'), 'nesso')
  assert.deepEqual(JSON.parse(atob(link.searchParams.get('config')!)), command)
  assert.equal(
    commandLine({ command: "/Apps/Nesso $Edition's.app/Nesso", args: ['mcp'] }, 'darwin'),
    `'/Apps/Nesso $Edition'\\''s.app/Nesso' mcp`,
  )
  assert.equal(
    commandLine({ command: 'C:\\Program Files\\Nesso\\Nesso.exe', args: ['mcp'] }, 'win32'),
    '"C:\\Program Files\\Nesso\\Nesso.exe" mcp',
  )
  assert.equal(
    commandLine({ command: '/opt/Nesso-x64.AppImage', args: ['mcp'] }),
    '/opt/Nesso-x64.AppImage mcp',
  )
})

async function temporaryHome(t: TestContext) {
  const home = await mkdtemp(path.join(tmpdir(), 'nesso-opencode-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}

test('OpenCode creates JSONC and prefers it when both global config files exist', async (t) => {
  const home = await temporaryHome(t)
  const json = path.join(home, 'opencode', 'opencode.json')
  const jsonc = `${json}c`
  assert.equal(opencodeConfigFile(home), jsonc)
  assert.equal(await connectOpencode(jsonc, command), true)
  assert.deepEqual(JSON.parse(await readFile(jsonc, 'utf8')), {
    mcp: { servers: { nesso: { type: 'local', command: [command.command, 'mcp'] } } },
  })
  await writeFile(json, '{ "model" :   "original" }')
  assert.equal(opencodeConfigFile(home), jsonc)
  await rm(jsonc)
  assert.equal(opencodeConfigFile(home), json)
  assert.equal(await connectOpencode(json, command), true)
  assert.match(await readFile(json, 'utf8'), / "model" :   "original" \}$/)
})

test('OpenCode replaces just the legacy Nesso entry and preserves comments and line endings', async (t) => {
  const file = path.join(await temporaryHome(t), 'opencode.jsonc')
  const legacy = '{"type":"remote","headers":{"Authorization":"Bearer {env:EXAMPLE}"}}'
  const previous = `{
\t"mcp": {
\t\t"servers": {
\t\t\t"nesso": ${legacy}, // keep
\t\t\t"other": {},
\t\t},
\t},
}
`.replaceAll('\n', '\r\n')
  await writeFile(file, previous)
  const dev = { ...command, args: ['/checkout/Nesso dev', 'mcp'] }
  const local = { type: 'local', command: [dev.command, ...dev.args] }
  const replacement = JSON.stringify(local, null, '\t').replaceAll('\n', '\r\n\t\t\t')
  assert.equal(await connectOpencode(file, dev), true)
  assert.equal(await readFile(file, 'utf8'), previous.replace(legacy, replacement))
  const { ino } = await stat(file)
  assert.equal(await connectOpencode(file, dev), true)
  assert.equal((await stat(file)).ino, ino)
})

test('OpenCode leaves unsafe or ambiguous files unchanged', async (t) => {
  const file = path.join(await temporaryHome(t), 'opencode.jsonc')
  for (const text of [
    '{',
    '[]',
    '{"mcp":[]}',
    '{"mcp":{"servers":null}}',
    '{"mcp":{},"mcp":{}}',
    '{"mcp":{"servers":{"nesso":{},"nesso":{}}}}',
  ]) {
    await writeFile(file, text)
    assert.equal(await connectOpencode(file, command), false, text)
    assert.equal(await readFile(file, 'utf8'), text)
  }
})

test(
  'OpenCode keeps config symlinks, preserves target permissions and notifies the config watcher',
  {
    skip: process.platform === 'win32',
  },
  async (t) => {
    const home = await temporaryHome(t)
    const file = path.join(home, 'opencode.jsonc')
    const target = path.join(home, 'dotfiles.jsonc')
    await symlink(target, file)
    assert.equal(await connectOpencode(file, command), false)
    await writeFile(target, '// config for OpenCode\n')
    await chmod(target, 0o664)
    await lutimes(file, 0, 0)
    assert.equal(await connectOpencode(file, command), true)
    const link = await lstat(file)
    assert.equal(link.isSymbolicLink(), true)
    assert.ok(link.mtimeMs > 0)
    assert.equal((await stat(target)).mode & 0o777, 0o664)
    assert.match(await readFile(target, 'utf8'), /^\/\/ config for OpenCode\n\{\n/)
  },
)

import assert from 'node:assert/strict'
import test from 'node:test'
import { commandLine, lmStudioLink, withCodexServer } from './clients.ts'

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

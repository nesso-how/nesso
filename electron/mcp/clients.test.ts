import assert from 'node:assert/strict'
import test from 'node:test'
import { lmStudioLink, withCodexServer } from './clients.ts'

const url = 'http://127.0.0.1:3210/mcp'
const token = 'a'.repeat(64)
const block = `[mcp_servers.nesso]
url = "${url}"
http_headers = { Authorization = "Bearer ${token}" }`

test('Codex configuration gains or replaces only the Nesso server table', () => {
  assert.equal(withCodexServer('', url, token), `${block}\n`)
  const other = `model = "x" # keep

[mcp_servers.other]
url = "http://127.0.0.1:1/mcp"
`
  assert.equal(withCodexServer(other, url, token), `${other.trimEnd()}\n\n${block}\n`)
  assert.equal(withCodexServer(other, url, token, true), 'absent')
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
  assert.equal(withCodexServer(existing, url, token), replaced)
  assert.equal(withCodexServer(existing, url, token, true), 'unsafe')
  const rotated = replaced.replace(token, 'old')
  assert.equal(withCodexServer(rotated, url, token, true), replaced)
  assert.equal(
    withCodexServer(rotated.replace('" }', '", X-Profile = "p" }'), url, token, true),
    'unsafe',
  )
  assert.equal(
    withCodexServer(existing.replaceAll('\n', '\r\n'), url, token),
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
    assert.equal(withCodexServer(text, url, token), 'unsafe', text)
})

test('The LM Studio link carries the Nesso server URL and bearer token', () => {
  const link = new URL(lmStudioLink(url, token))
  assert.equal(`${link.protocol}//${link.host}`, 'lmstudio://add_mcp')
  assert.equal(link.searchParams.get('name'), 'nesso')
  assert.deepEqual(JSON.parse(atob(link.searchParams.get('config')!)), {
    url,
    headers: { Authorization: `Bearer ${token}` },
  })
})

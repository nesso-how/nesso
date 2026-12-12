import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { crc32 } from 'node:zlib'

export const codexConfigFile = () =>
  path.join(process.env.CODEX_HOME || path.join(homedir(), '.codex'), 'config.toml')

const keyPath = (key: string) =>
  key.split('.').map((part) => part.trim().replace(/^(["'])(.*)\1$/, '$2'))
const startsWith = (key: readonly string[], prefix: readonly string[]) =>
  prefix.every((part, index) => key[index] === part)
const nesso = ['mcp_servers', 'nesso']
function stringAfter(line: string, string?: string) {
  const tokens = /"""|'''|"(?:[^"\\]|\\.)*"|'[^']*'|#/g
  for (;;) {
    if (string) {
      const close = string === '"""' ? /(?<!\\)(?:\\\\)*"{3,5}/g : /'{3,5}/g
      close.lastIndex = tokens.lastIndex
      if (!close.exec(line)) return string
      tokens.lastIndex = close.lastIndex
      string = undefined
    }
    const match = tokens.exec(line)?.[0]
    if (!match || match === '#') return undefined
    if (match === '"""' || match === "'''") string = match
  }
}

export function withCodexServer(text: string, url: string, token: string, existingOnly = false) {
  const lines = text.split(/\r?\n/)
  const block = [
    '[mcp_servers.nesso]',
    `url = ${JSON.stringify(url)}`,
    `http_headers = { Authorization = ${JSON.stringify(`Bearer ${token}`)} }`,
  ]
  let table: string[] = []
  let start = -1
  let end = lines.length
  let string: string | undefined
  for (const [index, line] of lines.entries()) {
    const quoted = string
    string = stringAfter(line, string)
    if (quoted) continue
    if (/^\s*\[/.test(line)) {
      const header = /^\s*\[(\[?)\s*([^[\]\\]+?)\s*\]\]?\s*(?:#.*)?$/.exec(line)
      if (!header) return 'unsafe'
      table = keyPath(header[2])
      if (start >= 0 && end === lines.length) end = index
      if (!startsWith(table, nesso)) continue
      if (header[1] || table.length > 2 || start >= 0) return 'unsafe'
      start = index
      continue
    }
    const key = /^\s*([^\s#=][^=]*?)\s*=/.exec(line)
    if (!key) continue
    if (key[1].includes('\\')) return 'unsafe'
    if (start >= 0 && end === lines.length) {
      const headers = /^http_headers = \{ Authorization = "[^"]*" \}$/
      if (existingOnly && key[1] !== 'url' && !headers.test(line)) return 'unsafe'
      continue
    }
    const full = [...table, ...keyPath(key[1])]
    if (startsWith(full, nesso) || (full.length === 1 && full[0] === 'mcp_servers')) return 'unsafe'
  }
  if (string) return 'unsafe'
  if (start < 0) {
    if (existingOnly) return 'absent'
    const body = text.replace(/\s+$/, '')
    return `${body}${body ? '\n\n' : ''}${block.join('\n')}\n`
  }
  while (end > start + 1 && /^\s*(?:#.*)?$/.test(lines[end - 1])) end--
  lines.splice(start, end - start, ...block)
  return lines.join(text.includes('\r\n') ? '\r\n' : '\n')
}

export async function connectCodex(url: string, token: string, existingOnly = false) {
  const config = codexConfigFile()
  const file = await realpath(config).catch(() =>
    lstat(config).then(
      () => '',
      () => config,
    ),
  )
  if (!file) return 'unsafe'
  let text = ''
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const next = withCodexServer(text, url, token, existingOnly)
  if (next === 'unsafe' || next === 'absent') return next
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, next, { mode: 0o600, flush: true })
    await rename(temp, file)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
  return 'written'
}

export const lmStudioLink = (url: string, token: string) =>
  `lmstudio://add_mcp?${new URLSearchParams({
    name: 'nesso',
    config: Buffer.from(
      JSON.stringify({ url, headers: { Authorization: `Bearer ${token}` } }),
    ).toString('base64'),
  })}`

function relay() {
  const { NESSO_MCP_URL: url, NESSO_MCP_TOKEN: token } = process.env
  const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`)
  const forward = async (line: string) => {
    let id: unknown
    let message = 'Nesso is not reachable. Open Nesso and start the MCP server in settings'
    try {
      id = JSON.parse(line).id
      const response = await fetch(url!, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: line,
      })
      if (response.status === 202) return
      if (response.ok) return send(await response.json())
      message =
        response.status === 401
          ? 'The Nesso token changed. Connect Claude Desktop again from Nesso settings'
          : `Nesso responded with HTTP ${response.status}`
    } catch {}
    if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32000, message } })
  }
  let buffer = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()!
    for (const line of lines) if (line.trim()) void forward(line)
  })
}

export const claudeRelay = `(${relay})()\n`

function zip(files: Record<string, Buffer>) {
  const entries: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const [name, data] of Object.entries(files)) {
    const fileName = Buffer.from(name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(fileName.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    local.copy(central, 6, 4, 30)
    central.writeUInt32LE(offset, 42)
    entries.push(local, fileName, data)
    directory.push(central, fileName)
    offset += local.length + fileName.length + data.length
  }
  const size = directory.reduce((total, part) => total + part.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(directory.length / 2, 8)
  end.writeUInt16LE(directory.length / 2, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...entries, ...directory, end])
}

export function claudeExtension(url: string, token: string, version: string, icon?: Buffer) {
  const manifest = {
    manifest_version: '0.3',
    name: 'nesso',
    display_name: 'Nesso',
    version,
    description:
      'Work with the document open in Nesso. Edits to the open map or graph apply right away and can be undone; other edits need your approval in Nesso.',
    author: { name: 'Nesso contributors', url: 'https://nesso.how' },
    homepage: 'https://nesso.how',
    ...(icon && { icon: 'icon.png' }),
    server: {
      type: 'node',
      entry_point: 'server/index.js',
      mcp_config: {
        command: 'node',
        args: ['${__dirname}/server/index.js'],
        env: { NESSO_MCP_URL: url, NESSO_MCP_TOKEN: token },
      },
    },
  }
  return zip({
    'manifest.json': Buffer.from(JSON.stringify(manifest, null, 2)),
    'server/index.js': Buffer.from(claudeRelay),
    ...(icon && { 'icon.png': icon }),
  })
}

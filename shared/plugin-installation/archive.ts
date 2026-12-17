import { NessoError } from '@nesso-how/errors'
import { packageLimits } from '@nesso-how/plugin/package'

export const archiveLimits = {
  metadata: 64 * 1024,
  expanded: 128 * 1024 * 1024,
  files: 1024,
}

const block = 512
const invalid = (message: string) => new NessoError([{ path: 'archive', message }])
const utf8 = new TextDecoder('utf-8', { fatal: true })
const text = (bytes: Uint8Array) => {
  const end = bytes.indexOf(0)
  return utf8.decode(end < 0 ? bytes : bytes.subarray(0, end))
}
const octal = (bytes: Uint8Array) => {
  const value = text(bytes).trim()
  return /^[0-7]{1,12}$/.test(value) ? parseInt(value, 8) : Number.NaN
}

async function gunzip(bytes: Uint8Array, signal: AbortSignal) {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = new Blob([bytes as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
    .getReader()
  try {
    for (;;) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      if (!size && value[0] === 0x1f) throw invalid('Nested compression')
      size += value.byteLength
      if (size > archiveLimits.expanded) throw invalid('Archive too large')
      chunks.push(value)
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

function paxRecords(bytes: Uint8Array) {
  const records: Record<string, string> = {}
  let offset = 0
  while (offset < bytes.length) {
    const space = bytes.indexOf(0x20, offset)
    const length = Number(utf8.decode(bytes.subarray(offset, space)))
    if (
      space < 0 ||
      !Number.isSafeInteger(length) ||
      length <= space - offset + 2 ||
      offset + length > bytes.length
    )
      throw invalid('Invalid pax header')
    const record = utf8.decode(bytes.subarray(space + 1, offset + length))
    const separator = record.indexOf('=')
    if (separator < 1 || !record.endsWith('\n')) throw invalid('Invalid pax header')
    records[record.slice(0, separator)] = record.slice(separator + 1, -1)
    offset += length
  }
  return records
}

const invalidPath = (path: string, directory: boolean) =>
  new TextEncoder().encode(path).byteLength > 240 ||
  (path !== 'package' && !path.startsWith('package/')) ||
  (path === 'package' && !directory) ||
  /[\\%:?#]/.test(path) ||
  [...path].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
  path.split('/').some((part) => !part || part === '.' || part === '..')

function readHeader(header: Uint8Array, pax: Record<string, string> | undefined) {
  let checksum = 0
  for (let index = 0; index < block; index++)
    checksum += index >= 148 && index < 156 ? 0x20 : header[index]
  const magic = text(header.subarray(257, 263))
  if (octal(header.subarray(148, 156)) !== checksum || !magic.startsWith('ustar'))
    throw invalid('Invalid header')
  const type = String.fromCharCode(header[156] || 0x30)
  const prefix = magic === 'ustar' ? text(header.subarray(345, 500)) : ''
  const name = text(header.subarray(0, 100))
  const raw = pax?.path ?? (prefix ? `${prefix}/${name}` : name)
  const directory = type === '5'
  return {
    type,
    directory,
    path: directory && raw.endsWith('/') ? raw.slice(0, -1) : raw,
    size: pax?.size === undefined ? octal(header.subarray(124, 136)) : Number(pax.size),
  }
}

const admissible = (
  { type, directory, path, size }: ReturnType<typeof readHeader>,
  paths: Set<string>,
) =>
  (type === '0' || directory) &&
  (!directory || size === 0) &&
  !invalidPath(path, directory) &&
  !paths.has(path) &&
  size <= (path === 'package/package.json' ? archiveLimits.metadata : packageLimits.entry)

/** Reads a gzipped npm tarball, admitting only regular files under `package/`. */
export async function readPackageArchive(bytes: Uint8Array, signal: AbortSignal) {
  const archive = await gunzip(bytes, signal)
  const files = new Map<string, Uint8Array>()
  const paths = new Set<string>()
  let offset = 0
  let admitted = 0
  let pax: Record<string, string> | undefined
  for (;;) {
    if (offset + block > archive.length) throw invalid('Truncated archive')
    const header = archive.subarray(offset, offset + block)
    offset += block
    if (header.every((byte) => byte === 0)) {
      const end = archive.subarray(offset, offset + block)
      if (pax || end.length < block || end.some((byte) => byte !== 0))
        throw invalid('Missing end of archive')
      return files
    }
    const entry = readHeader(header, pax)
    if (!Number.isSafeInteger(entry.size) || entry.size < 0 || offset + entry.size > archive.length)
      throw invalid('Invalid entry size')
    const data = archive.subarray(offset, offset + entry.size)
    offset += Math.ceil(entry.size / block) * block
    if (entry.type === 'x') {
      if (pax || entry.size > archiveLimits.metadata) throw invalid('Invalid pax header')
      pax = paxRecords(data)
      continue
    }
    pax = undefined
    admitted += entry.size
    if (
      paths.size >= archiveLimits.files ||
      admitted > archiveLimits.expanded ||
      !admissible(entry, paths)
    )
      throw invalid('Invalid entry')
    paths.add(entry.path)
    if (!entry.directory) files.set(entry.path.slice('package/'.length), data)
  }
}

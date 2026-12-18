import { parse } from 'es-module-lexer/minimal/js'
import { PluginError } from './errors.ts'
import { parseContribution, type ExtensionContributions } from './runtime.ts'

const moduleUrl = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`

export const reactModules = {
  react: 'React',
  'react-dom': 'ReactDOM',
  'react-dom/client': 'ReactDOMClient',
  'react/jsx-runtime': 'JSXRuntime',
  'react/jsx-dev-runtime': 'JSXDevRuntime',
} as const

const entryBytes = (entry: string) =>
  Uint8Array.from(atob(entry.slice(entry.indexOf(',') + 1)), (character) => character.charCodeAt(0))

// Chromium compiles large modules from data: URLs several times slower than from blob: URLs.
export const importEntry = (entry: string) => {
  const comma = entry.indexOf(',')
  const code = entry.slice(0, comma).endsWith(';base64')
    ? entryBytes(entry)
    : decodeURIComponent(entry.slice(comma + 1))
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  return import(url).finally(() => URL.revokeObjectURL(url))
}

export async function resolvePluginEntry(entry: string, source: string): Promise<string> {
  let code = new TextDecoder().decode(entryBytes(entry))
  const [imports] = parse(code)
  const replacements = imports.filter(({ n }) => n !== undefined && Object.hasOwn(reactModules, n))
  if (!replacements.length) return entry
  const runtime: typeof import('./react.ts') = await import(source)
  const urls = new Map<string, string>()
  for (const { n, s, e, d } of replacements.reverse()) {
    const name = n as keyof typeof reactModules
    let url = urls.get(name)
    if (!url) {
      const namespace = reactModules[name]
      const keys = Object.keys(runtime[namespace]).filter((key) => key !== 'default')
      url = moduleUrl(
        `import {${namespace} as value} from ${JSON.stringify(source)};export const {${keys.join(',')}}=value;export default value.default;`,
      )
      urls.set(name, url)
    }
    code = code.slice(0, s) + (d === -1 ? url : JSON.stringify(url)) + code.slice(e)
  }
  return moduleUrl(code)
}

const isComponent = (value: unknown) =>
  typeof value === 'function' ||
  (typeof value === 'object' &&
    value !== null &&
    '$$typeof' in value &&
    (value.$$typeof === Symbol.for('react.memo') || value.$$typeof === Symbol.for('react.lazy')))

export function validateExtension(value: unknown): asserts value is ExtensionContributions {
  const record = typeof value === 'object' && value !== null && !Array.isArray(value)
  const list = (key: 'commands' | 'panels') => {
    const items = record ? (value as Record<string, unknown>)[key] : undefined
    return items === undefined ? [] : Array.isArray(items) ? items : undefined
  }
  const commands = list('commands')
  const panels = list('panels')
  if (
    !record ||
    !commands ||
    !panels ||
    commands.some((command) => typeof command?.run !== 'function') ||
    panels.some((panel) => !isComponent(panel?.component))
  )
    throw new PluginError('invalid-input', [
      {
        path: 'contributions',
        message: 'Expected commands with a run callback and panels with a component',
      },
    ])
}

export const contributionIdsOf = ({ commands = [], panels = [] }: ExtensionContributions) =>
  parseContribution('extension', {
    commands: commands.map(({ id }) => id),
    panels: panels.map(({ id }) => id),
  })

import { NessoError } from '@nesso-how/errors'

export type Target = { readonly role: string; readonly name: string }
export type Step =
  | ({ readonly kind: 'click'; readonly button?: 'right' } & Target)
  | ({ readonly kind: 'wait' } & Target)
  | { readonly kind: 'type'; readonly text: string }
  | { readonly kind: 'press'; readonly key: string }

const invalid = (path: string, message: string): never => {
  throw new NessoError([{ path, message }])
}

const quoted = (value: string, path: string): string => {
  try {
    const parsed: unknown = JSON.parse(value)
    if (typeof parsed === 'string') return parsed
  } catch {}
  return invalid(path, `Expected a double-quoted string, got ${value}`)
}

export function parseTarget(value: string, path = 'element'): Target {
  const match = /^\s*(\S+)\s+("(?:[^"\\]|\\.)*")\s*$/.exec(value)
  if (!match) return invalid(path, `Expected <role> "<name>", got ${value}`)
  return { role: match[1], name: quoted(match[2], path) }
}

export function parseStep(value: string): Step {
  const [, kind = '', rest = ''] = /^\s*(\S+)\s*([\s\S]*)$/.exec(value) ?? []
  if (kind === 'click' || kind === 'wait') return { kind, ...parseTarget(rest, 'step') }
  if (kind === 'type') return { kind, text: quoted(rest.trim(), 'step') }
  if (kind === 'press' && /^\S+$/.test(rest.trim())) return { kind, key: rest.trim() }
  return invalid(
    'step',
    `Expected click <role> "<name>", wait <role> "<name>", type "<text>" or press <key>, got ${value}`,
  )
}

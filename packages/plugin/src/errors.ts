import { NessoError, type ErrorIssue } from '@nesso-how/errors'
import type { ZodType } from 'zod'
import type { LocalizedText } from './i18n.ts'

const boundText = (text: string, limit: number) => {
  let result = ''
  let bytes = 0
  const encoder = new TextEncoder()
  for (const character of text) {
    bytes += encoder.encode(character).byteLength
    if (bytes > limit) break
    result += character
  }
  return result
}

export const pluginErrorCodes = [
  'invalid-input',
  'denied',
  'stale-state',
  'stale-context',
  'unavailable',
  'cancelled',
  'timeout',
  'closed',
  'failed',
] as const

export function pluginErrorCode(error: unknown) {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return pluginErrorCodes.find((known) => known === code) ?? 'failed'
}

const describeFailure = (value: unknown) => {
  if (value instanceof Error)
    return value.message ? `${value.name}: ${value.message}` : `${value.name}`
  return typeof value === 'string' && value ? value : undefined
}

export function failureMessage(value: unknown, fallback = 'Plugin content failed') {
  try {
    const event: { reason?: unknown; error?: unknown; message?: unknown } =
      value && typeof value === 'object' ? value : {}
    const text =
      describeFailure(value) ??
      describeFailure(event.reason) ??
      describeFailure(event.error) ??
      describeFailure(event.message)
    return text ? text.slice(0, 512) : fallback
  } catch {
    return fallback
  }
}

export class PluginError extends NessoError {
  override name = 'PluginError'
  readonly code: string
  readonly displayMessage?: LocalizedText
  constructor(code: string, issues: ErrorIssue[], displayMessage?: LocalizedText) {
    const bounded = issues.slice(0, 32).map(({ path, message }) => ({
      path: boundText(path, 256),
      message: boundText(message, 2048),
    }))
    if (!bounded.length) bounded.push({ path: 'plugin', message: 'Plugin request failed' })
    super(bounded)
    this.code = code
    if (displayMessage)
      this.displayMessage = {
        en: boundText(displayMessage.en, 2048),
        ...(displayMessage.es !== undefined ? { es: boundText(displayMessage.es, 2048) } : {}),
        ...(displayMessage.it !== undefined ? { it: boundText(displayMessage.it, 2048) } : {}),
        ...(displayMessage['pt-BR'] !== undefined
          ? { 'pt-BR': boundText(displayMessage['pt-BR'], 2048) }
          : {}),
        ...(displayMessage['zh-CN'] !== undefined
          ? { 'zh-CN': boundText(displayMessage['zh-CN'], 2048) }
          : {}),
      }
  }
}

export function parseOrThrow(schema: ZodType, value: unknown, prefix = ''): any {
  const parsed = schema.safeParse(value)
  if (!parsed.success)
    throw new PluginError(
      'invalid-input',
      parsed.error.issues.map((issue) => ({
        path: `${prefix}${issue.path.join('.')}`,
        message: issue.message,
      })),
    )
  return parsed.data
}

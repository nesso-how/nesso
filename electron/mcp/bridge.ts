import type { aiMcpTools, aiTools, AiResult } from '@nesso-how/ai'

export type McpState = {
  readonly command: string
  readonly running: boolean
  readonly changing: boolean
  readonly configFiles: Partial<Record<McpClient, string>>
}
export type McpClient = 'claude' | 'codex' | 'lmstudio' | 'opencode'
export type McpEvent =
  | {
      readonly type: 'tool'
      readonly id: string
      readonly name: keyof typeof aiTools | keyof typeof aiMcpTools
      readonly input: unknown
    }
  | { readonly type: 'cancel'; readonly id: string }

export type McpBridge = {
  readonly getState: () => Promise<AiResult<McpState>>
  readonly setEnabled: (enabled: boolean) => Promise<AiResult<McpState>>
  readonly copyCommand: () => Promise<AiResult<true>>
  readonly connect: (client: McpClient, configFile?: string) => Promise<AiResult<true>>
  readonly subscribeState: (listener: (state: McpState) => void) => () => void
  readonly subscribeTools: (listener: (event: McpEvent) => void) => () => void
  readonly disconnect: () => void
  readonly reply: (id: string, result: AiResult<unknown>) => void
}

import { createHash } from 'node:crypto'
import path from 'node:path'

export const mcpAddress = (userData: string) =>
  process.platform === 'win32'
    ? `\\\\.\\pipe\\nesso-mcp-${createHash('sha256').update(userData).digest('hex').slice(0, 16)}`
    : path.join(userData, 'mcp.sock')

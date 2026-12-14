import { app } from 'electron'
import { applyDevelopmentProfile } from './profile.ts'

applyDevelopmentProfile()
if (process.argv[app.isPackaged ? 1 : 2] === 'mcp')
  (await import('./mcp/command.ts')).runMcpCommand()
else await import('./main.ts')

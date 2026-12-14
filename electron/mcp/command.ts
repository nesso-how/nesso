import { app } from 'electron'
import { connect } from 'node:net'
import path from 'node:path'
import { mcpAddress } from './address.ts'
import { relay } from './relay.ts'

export function runMcpCommand() {
  const userData = app.getPath('userData')
  app.setPath('userData', path.join(userData, 'mcp-bridge'))
  app.commandLine.appendSwitch('single-process')
  app.disableHardwareAcceleration()
  app.dock?.hide()
  const exit = () => process.stdout.write('', () => app.exit(0))
  process.stdout.on('error', () => app.exit(0))
  relay(connect, mcpAddress(userData), process.stdin, process.stdout, exit)
}

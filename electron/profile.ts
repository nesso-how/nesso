import { app } from 'electron'
import path from 'node:path'

export function applyDevelopmentProfile() {
  if (!app.isPackaged)
    app.setPath(
      'userData',
      path.resolve(process.env.NESSO_USER_DATA || path.join(app.getAppPath(), '.nesso-dev')),
    )
}

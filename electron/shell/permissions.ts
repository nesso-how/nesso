import type { Session, WebContents } from 'electron'

const allowedPermissions = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fileSystem'])

type PermissionDetails = { isMainFrame: boolean; requestingUrl?: string }

export function connectPermissions(
  session: Pick<Session, 'setPermissionCheckHandler' | 'setPermissionRequestHandler'>,
  rendererUrl: string,
  windows: () => readonly { webContents: WebContents }[],
): void {
  const allowed = (
    contents: WebContents | null,
    permission: string,
    details: PermissionDetails,
  ): boolean =>
    allowedPermissions.has(permission) &&
    details.isMainFrame &&
    details.requestingUrl === rendererUrl &&
    windows().some(
      ({ webContents }) =>
        webContents === contents && contents.mainFrame.url === details.requestingUrl,
    )
  session.setPermissionCheckHandler((contents, permission, _origin, details) =>
    allowed(contents, permission, details),
  )
  session.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(allowed(contents, permission, details)),
  )
}

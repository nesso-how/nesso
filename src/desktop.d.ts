import type { DesktopBridges } from '../electron/bridges'

declare global {
  interface Window extends Partial<DesktopBridges> {}
}

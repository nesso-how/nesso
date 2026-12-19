import type { UpdateBridge } from './updates.ts'
import type { McpBridge } from './mcp/bridge.ts'
import type { PersistenceBridge } from '../shared/persistence.ts'
import type { DataLocationBridge } from '../shared/data-location.ts'
import type { FileBridge } from '../shared/files.ts'
import type { PluginBridge } from '../shared/plugins.ts'
import type { NotesLinkBridge } from '../shared/link-policy.ts'
import type { BackupBridge } from '../shared/backup.ts'
import type { MenuBridge } from '../shared/menu.ts'
import type { WhatsNewBridge } from '../shared/whats-new.ts'
import type { LogBridge } from '../shared/logs.ts'
import type { AppearanceBridge } from '../shared/appearance.ts'
import type { SyncBridge } from '../shared/sync.ts'

export type DesktopBridges = {
  nessoUpdater: UpdateBridge
  nessoMcp: McpBridge
  nessoPersistence: PersistenceBridge
  nessoDataLocation: DataLocationBridge
  nessoFiles: FileBridge
  nessoPlugins: PluginBridge
  nessoNotesLinks: NotesLinkBridge
  nessoBackups: BackupBridge
  nessoMenu: MenuBridge
  nessoWhatsNew: WhatsNewBridge
  nessoLog: LogBridge
  nessoAppearance: AppearanceBridge
  nessoSync: SyncBridge
}

import { canvasTabShortcuts, isShortcut } from '@nesso-how/core'
import { locales } from '@nesso-how/i18n'
import { z } from 'zod'

export const menuShortcuts = [
  'undo',
  'redo',
  'selectAll',
  'settings',
  ...canvasTabShortcuts,
] as const

export const menuState = z.strictObject({
  locale: z.enum(locales),
  shortcuts: z.partialRecord(z.enum(menuShortcuts), z.string().refine(isShortcut)),
  recording: z.boolean(),
  enabled: z.record(
    z.enum([
      'undo',
      'redo',
      'selectAll',
      'settings',
      'shortcuts',
      'about',
      'whatsNew',
      'checkUpdates',
    ]),
    z.boolean(),
  ),
})

export type MenuState = z.infer<typeof menuState>
export type MenuCommand = keyof MenuState['enabled']
export type NativeEditCommand = Extract<MenuCommand, 'undo' | 'redo' | 'selectAll'>

export type MenuBridge = {
  subscribe: (listener: (command: MenuCommand) => void) => () => void
  subscribeTabs: (listener: (index: number) => void) => () => void
  setState: (state: MenuState) => void
  edit: (command: NativeEditCommand) => void
}

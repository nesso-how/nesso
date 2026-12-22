import { matchesShortcut, type Shortcuts } from '@nesso-how/core'

export type EditingContext = {
  blocked: boolean
  nativeEditing: boolean
  documentEditing: boolean
}

export function historyTarget(context: EditingContext): 'document' | 'native' | 'none' {
  if (context.nativeEditing && (context.blocked || !context.documentEditing)) return 'native'
  return context.blocked ? 'none' : 'document'
}

export function historyShortcut(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey'>,
  shortcuts?: Shortcuts,
): 'undo' | 'redo' | undefined {
  if (matchesShortcut(event, shortcuts, 'undo')) return 'undo'
  if (matchesShortcut(event, shortcuts, 'redo')) return 'redo'
}

import {
  canvasTabKeys,
  shortcutDefaults,
  type ShortcutAction,
  type Shortcuts,
} from '@nesso-how/core'
import { isMacPlatform, markdownEditorShortcuts } from '@nesso-how/ui'
import type { translate } from './i18n/index.ts'

export type ShortcutRow = {
  readonly label: string
  readonly keys: readonly string[]
  readonly aliases?: readonly string[]
  readonly action?: ShortcutAction
  readonly modifier?: boolean
}

export type ShortcutGroup = {
  readonly id: string
  readonly title: string
  readonly rows: readonly ShortcutRow[]
}

export function shortcutGroups(
  t: ReturnType<typeof translate>,
  desktop = !!window.nessoMenu,
): ShortcutGroup[] {
  const mac = isMacPlatform()
  const mod = mac ? 'Meta' : 'Control'
  const defaults = shortcutDefaults(mac)
  const row = (action: ShortcutAction, label: string, modifier?: boolean) => ({
    action,
    label,
    ...defaults[action],
    modifier,
  })
  return [
    {
      id: 'general',
      title: t('general'),
      rows: [
        row('search', t('search'), true),
        row('openShortcuts', t('shortcutOpenShortcuts')),
        ...(desktop
          ? [
              row('settings', t('settings'), true),
              row('canvasTabs', t('shortcutCanvasTabs'), true),
              { label: t('shortcutFullscreen'), keys: [mac ? 'Control+Meta+F' : 'F11'] },
              { label: t('shortcutZoomIn'), keys: [`${mod}+Plus`, `${mod}+=`] },
              { label: t('shortcutZoomOut'), keys: [`${mod}+-`] },
              { label: t('shortcutActualSize'), keys: [`${mod}+0`] },
            ]
          : []),
      ],
    },
    {
      id: 'shortcutsEditing',
      title: t('shortcutsEditing'),
      rows: [
        row('addConcept', t('shortcutAddConcept')),
        row('undo', t('shortcutUndo'), true),
        row('redo', t('shortcutRedo'), true),
        { label: t('shortcutCopy'), keys: [`${mod}+C`] },
        { label: t('shortcutCut'), keys: [`${mod}+X`] },
        { label: t('shortcutPaste'), keys: [`${mod}+V`] },
        row('delete', t('shortcutDelete')),
      ],
    },
    {
      id: 'selection',
      title: t('selection'),
      rows: [
        row('selectAll', t('shortcutSelectAll'), true),
        row('clearSelection', t('shortcutClearSelection')),
      ],
    },
    {
      id: 'notes',
      title: t('notes'),
      rows: [
        row('notesBold', t('shortcutNotesBold'), true),
        row('notesItalic', t('shortcutNotesItalic'), true),
        row('notesCode', t('shortcutNotesCode'), true),
        row('notesBulletList', t('shortcutNotesBulletList'), true),
        row('notesNumberedList', t('shortcutNotesNumberedList'), true),
        row('notesTaskList', t('shortcutNotesTaskList'), true),
        { label: t('shortcutNotesIndent'), keys: ['Tab'] },
        { label: t('shortcutNotesOutdent'), keys: ['Shift+Tab'] },
        { label: t('shortcutNotesLineBreak'), keys: ['Shift+Enter'] },
        { label: t('shortcutNotesOpenLink'), keys: [`${mod}+${t('shortcutClick')}`] },
        row('notesFind', t('notesFind'), true),
      ],
    },
  ]
}

export const activeKeys = (row: ShortcutRow, shortcuts: Shortcuts | undefined) => {
  const custom = row.action && shortcuts?.[row.action]
  return custom ? [custom] : row.keys
}

export const actionKeys = (action: ShortcutAction | undefined, shortcut: string) =>
  action === 'canvasTabs' ? canvasTabKeys({ canvasTabs: shortcut }) : [shortcut]

const handledKeys = (row: ShortcutRow, shortcuts: Shortcuts | undefined) =>
  (row.action && shortcuts?.[row.action]
    ? activeKeys(row, shortcuts)
    : [...row.keys, ...(row.aliases ?? [])]
  ).flatMap((shortcut) => actionKeys(row.action, shortcut))

const overlaps = (a: string, b: string) =>
  !((a === 'notes' && b === 'concept-map') || (a === 'concept-map' && b === 'notes'))

export function shortcutConflict(
  groups: readonly ShortcutGroup[],
  shortcuts: Shortcuts | undefined,
  groupId: string,
  action: ShortcutAction,
  shortcut: string,
) {
  return groups
    .filter(({ id }) => overlaps(groupId, id))
    .flatMap(({ rows }) => rows)
    .find((row) => row.action !== action && handledKeys(row, shortcuts).includes(shortcut))
}

export const editorConflict = (
  groupId: string,
  row: ShortcutRow,
  shortcut: string,
  mac = isMacPlatform(),
) =>
  groupId !== 'concept-map' &&
  !row.keys.includes(shortcut) &&
  markdownEditorShortcuts(mac).includes(shortcut)

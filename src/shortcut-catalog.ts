import { conceptMapShortcuts } from '@nesso-how/concept-map'
import { translate } from './i18n/index'
import type { Locale } from '@nesso-how/i18n'

export function shortcutGroups(locale: Locale) {
  const t = translate(locale)
  const mac = /Mac|iPhone|iPad/.test(navigator.platform)
  const modifier = mac ? '⌘' : 'Ctrl'
  const shift = mac ? '⇧' : 'Shift'
  return [
    {
      id: 'general',
      title: t('general'),
      rows: [
        { action: 'search', label: t('search'), keys: [[modifier, 'K']] },
        { action: 'shortcuts', label: t('shortcutOpenShortcuts'), keys: [['?']] },
        ...(window.nessoMenu
          ? [
              { action: 'settings', label: t('settings'), keys: [[modifier, ',']] },
              ...Array.from({ length: 9 }, (_, i) => ({
                action: 'tab' + (i + 1),
                label: t('shortcutCanvasTab') + ' ' + (i + 1),
                keys: [[modifier, String(i + 1)]],
              })),
              {
                action: 'shortcutFullscreen',
                label: t('shortcutFullscreen'),
                keys: mac ? [['Ctrl', modifier, 'F']] : [['F11']],
              },
              {
                action: 'shortcutZoomIn',
                label: t('shortcutZoomIn'),
                keys: [
                  [modifier, '+'],
                  [modifier, '='],
                ],
              },
              { action: 'shortcutZoomOut', label: t('shortcutZoomOut'), keys: [[modifier, '-']] },
              {
                action: 'shortcutActualSize',
                label: t('shortcutActualSize'),
                keys: [[modifier, '0']],
              },
            ]
          : []),
      ],
    },
    {
      id: 'shortcutsEditing',
      title: t('shortcutsEditing'),
      rows: [
        {
          action: 'shortcutAddConcept',
          label: t('shortcutAddConcept'),
          keys: [[modifier, 'Enter']],
        },
        { action: 'shortcutUndo', label: t('shortcutUndo'), keys: [[modifier, 'Z']] },
        {
          action: 'shortcutRedo',
          label: t('shortcutRedo'),
          keys: mac
            ? [[shift, modifier, 'Z']]
            : [
                [modifier, 'Y'],
                [modifier, shift, 'Z'],
              ],
        },
        { action: 'shortcutCopy', label: t('shortcutCopy'), keys: [[modifier, 'C']] },
        { action: 'shortcutCut', label: t('shortcutCut'), keys: [[modifier, 'X']] },
        { action: 'shortcutPaste', label: t('shortcutPaste'), keys: [[modifier, 'V']] },
        { action: 'shortcutDelete', label: t('shortcutDelete'), keys: [['Backspace'], ['Delete']] },
      ],
    },
    {
      id: 'selection',
      title: t('selection'),
      rows: [
        { action: 'shortcutSelectAll', label: t('shortcutSelectAll'), keys: [[modifier, 'A']] },
        { action: 'shortcutClearSelection', label: t('shortcutClearSelection'), keys: [['Esc']] },
      ],
    },
    {
      id: 'notes',
      title: t('notes'),
      rows: [
        { action: 'shortcutNotesBold', label: t('shortcutNotesBold'), keys: [[modifier, 'B']] },
        { action: 'shortcutNotesItalic', label: t('shortcutNotesItalic'), keys: [[modifier, 'I']] },
        { action: 'shortcutNotesCode', label: t('shortcutNotesCode'), keys: [[modifier, 'E']] },
        {
          action: 'shortcutNotesBulletList',
          label: t('shortcutNotesBulletList'),
          keys: [[modifier, shift, '8']],
        },
        {
          action: 'shortcutNotesNumberedList',
          label: t('shortcutNotesNumberedList'),
          keys: [[modifier, shift, '7']],
        },
        {
          action: 'shortcutNotesTaskList',
          label: t('shortcutNotesTaskList'),
          keys: [[modifier, shift, '9']],
        },
        { action: 'shortcutNotesIndent', label: t('shortcutNotesIndent'), keys: [['Tab']] },
        {
          action: 'shortcutNotesOutdent',
          label: t('shortcutNotesOutdent'),
          keys: [[shift, 'Tab']],
        },
        {
          action: 'shortcutNotesLineBreak',
          label: t('shortcutNotesLineBreak'),
          keys: [[shift, 'Enter']],
        },
        {
          action: 'shortcutNotesOpenLink',
          label: t('shortcutNotesOpenLink'),
          keys: [[modifier, 'Click']],
        },
        { action: 'notesFind', label: t('notesFind'), keys: [[modifier, 'F']] },
      ],
    },
    {
      id: 'concept-map',
      title: conceptMapShortcuts(locale).title,
      rows: conceptMapShortcuts(locale).rows.map((row) => ({
        ...row,
        action: 'map.' + row.keys[0].join('+'),
      })),
    },
  ]
}

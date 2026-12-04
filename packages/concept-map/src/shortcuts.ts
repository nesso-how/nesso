import type { Locale } from '@nesso-how/i18n'
import { shortcutDefaults } from '@nesso-how/core'
import { translate } from './i18n/index.ts'

export function conceptMapShortcuts(locale: Locale) {
  const t = translate(locale)
  const defaults = shortcutDefaults()
  const rows = (
    [
      ['mapRename', t('shortcutRename')],
      ['mapBold', t('shortcutBold')],
      ['mapItalic', t('shortcutItalic')],
      ['mapStrikethrough', t('shortcutStrikethrough')],
      ['mapFitView', t('shortcutFitView')],
      ['mapGroupRelations', t('groupRelations')],
      ['mapRearrange', t('shortcutRearrange')],
    ] as const
  ).map(([action, label]) => ({ action, label, ...defaults[action] }))
  return { title: t('shortcutsTitle'), rows }
}

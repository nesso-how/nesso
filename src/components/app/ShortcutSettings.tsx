import { useContext, useState, type Ref } from 'react'
import { defaultLocale } from '@nesso-how/i18n'
import { Button } from '@nesso-how/ui'
import { ShortcutContext, conflicts } from '@/shortcut-bindings'
import { eventChord, normalize } from '../../../shared/shortcut-keys.ts'
import { shortcutGroups } from '@/shortcut-catalog'
import { useNessoStore } from '@/store'
import { useTranslation } from '@/i18n'

export function ShortcutSettings({ titleRef }: { titleRef: Ref<HTMLHeadingElement> }) {
  const { bindings, change, reset } = useContext(ShortcutContext)
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale)
  const t = useTranslation()
  const groups = shortcutGroups(locale)
  const [recording, setRecording] = useState('')
  const [error, setError] = useState<{ action: string; message: string }>()
  function findConflict(groupId: string, action: string, chords: string[]) {
    for (const group of groups) {
      if (!conflicts(groupId, group.id)) continue
      const used = group.rows.find((row) => {
        if (row.action === action) return false
        const active = bindings[row.action] ? [bindings[row.action]] : row.keys.map(normalize)
        return active.some((chord) => chords.includes(chord))
      })
      if (used) return used.label
    }
  }

  return (
    <>
      <h2 ref={titleRef} tabIndex={-1} className="settings-page-title outline-none">
        {t('shortcuts')}
      </h2>
      <p className="settings-page-description">{t('recordShortcutHint')}</p>
      <Button
        variant="outline"
        disabled={!Object.keys(bindings).length}
        onClick={() => {
          reset()
          setRecording('')
          setError(undefined)
        }}
      >
        {t('restoreShortcuts')}
      </Button>
      {groups.map(({ id, title, rows }) => (
        <section key={id} className="settings-section">
          <h3 className="settings-section-title">{title}</h3>
          {rows.map(({ action, label, keys }) => (
            <div key={action}>
              <div className="flex min-h-8 items-center justify-between gap-4 py-1 text-xs">
                <span>{label}</span>
                <div className="flex items-center gap-2">
                  {bindings[action] && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const used = findConflict(id, action, keys.map(normalize))
                        if (used) {
                          setError({ action, message: t('shortcutInUse', { name: used }) })
                          return
                        }
                        change(action, '')
                        setError(undefined)
                      }}
                    >
                      {t('restoreShortcut')}
                    </Button>
                  )}
                  {action === 'shortcutNotesOpenLink' ? (
                    <span className="text-muted-foreground">{keys[0].join(' + ')}</span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={label}
                      aria-pressed={recording === action}
                      aria-describedby={`shortcut-value-${action}`}
                      data-shortcut-recorder=""
                      onClick={() => {
                        setRecording(recording === action ? '' : action)
                        setError(undefined)
                      }}
                      onBlur={() => setRecording('')}
                      onKeyDown={(event) => {
                        if (recording !== action) return
                        const chord = eventChord(event.nativeEvent)
                        if (!chord || event.repeat) return
                        const used = findConflict(id, action, [chord])
                        event.stopPropagation()
                        if (
                          used &&
                          event.key === 'Tab' &&
                          !event.ctrlKey &&
                          !event.metaKey &&
                          !event.altKey
                        )
                          return
                        event.preventDefault()
                        if (used && chord === 'Esc') {
                          setRecording('')
                          setError(undefined)
                          return
                        }
                        if (used) {
                          setError({ action, message: t('shortcutInUse', { name: used }) })
                          return
                        }
                        change(
                          action,
                          keys.length === 1 && normalize(keys[0]) === chord ? '' : chord,
                        )
                        setRecording('')
                        setError(undefined)
                      }}
                    >
                      <span id={`shortcut-value-${action}`}>
                        {recording === action
                          ? t('pressShortcut')
                          : bindings[action] || keys.map((k) => k.join(' + ')).join(' / ')}
                      </span>
                    </Button>
                  )}
                </div>
              </div>
              {error?.action === action && (
                <p role="status" className="text-xs text-destructive">
                  {error.message}
                </p>
              )}
            </div>
          ))}
        </section>
      ))}
    </>
  )
}

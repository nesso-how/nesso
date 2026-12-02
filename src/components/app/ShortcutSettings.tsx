import { useContext, useState, type KeyboardEvent, type Ref } from 'react'
import { defaultLocale } from '@nesso-how/i18n'
import { Button, Kbd } from '@nesso-how/ui'
import { ShortcutContext, conflicts } from '@/shortcut-bindings'
import { eventChord, normalize } from '../../../shared/shortcut-keys.ts'
import { shortcutGroups } from '@/shortcut-catalog'
import { useNessoStore } from '@/store'
import { useTranslation } from '@/i18n'

const keyNames: Record<string, string> = { '⌘': 'Command', '⇧': 'Shift' }
const keycapClass = 'flex flex-wrap items-center justify-end gap-x-2 gap-y-1'
const rowClass = 'flex min-h-8 items-center justify-between gap-4 py-1 text-xs'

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

  function keycaps(keys: readonly (readonly string[])[]) {
    return keys.map((combination, index) => (
      <span key={combination.join('+')} className="inline-flex items-center gap-1">
        {index > 0 && (
          <span className="mr-1 text-[10px] text-muted-foreground">{t('shortcutOr')}</span>
        )}
        {combination.map((key) => (
          <Kbd key={key} aria-label={keyNames[key]}>
            {key}
          </Kbd>
        ))}
      </span>
    ))
  }

  function record(
    event: KeyboardEvent<HTMLButtonElement>,
    group: string,
    action: string,
    keys: readonly (readonly string[])[],
  ) {
    if (recording !== action) return
    const chord = eventChord(event.nativeEvent)
    if (!chord || event.repeat) return
    const used = findConflict(group, action, [chord])
    event.stopPropagation()
    if (used && event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) return
    event.preventDefault()
    if (used && chord !== 'Esc') {
      setError({ action, message: t('shortcutInUse', { name: used }) })
      return
    }
    if (!used) {
      change(action, keys.length === 1 && normalize(keys[0]) === chord ? '' : chord)
    }
    setRecording('')
    setError(undefined)
  }

  function renderRow(
    group: string,
    { action, label, keys }: (typeof groups)[number]['rows'][number],
  ) {
    const binding = bindings[action]
    const displayedKeys = binding ? [binding.split(' + ')] : keys
    return (
      <div key={action} className={rowClass}>
        <dt>{label}</dt>
        <dd className={`max-w-[60%] ${keycapClass}`}>
          {action === 'shortcutNotesOpenLink' ? (
            keycaps([[keys[0][0], t('shortcutClick')]])
          ) : (
            <button
              type="button"
              className={`cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-ring ${keycapClass}`}
              aria-label={label}
              aria-pressed={recording === action}
              aria-describedby={`shortcut-value-${action}`}
              data-shortcut-recorder=""
              onClick={() => {
                setRecording(recording === action ? '' : action)
                setError(undefined)
              }}
              onBlur={() => {
                setRecording('')
                setError(undefined)
              }}
              onKeyDown={(event) => record(event, group, action, keys)}
            >
              <span id={`shortcut-value-${action}`} className={keycapClass}>
                {recording === action ? t('pressShortcut') : keycaps(displayedKeys)}
              </span>
            </button>
          )}
          {error?.action === action && (
            <span role="status" className="basis-full text-right text-destructive">
              {error.message}
            </span>
          )}
        </dd>
      </div>
    )
  }

  return (
    <>
      <h2 ref={titleRef} tabIndex={-1} className="settings-page-title outline-none">
        {t('shortcuts')}
      </h2>
      <p className="settings-page-description">{t('shortcutsDescription')}</p>
      {groups.map(({ id, title, rows }, index) => (
        <section
          key={id}
          className={`settings-section${index === 0 ? ' settings-section-first' : ''}`}
          aria-labelledby={`settings-${id}`}
        >
          <h3 id={`settings-${id}`} className="settings-section-title">
            {title}
          </h3>
          <div className="mt-2">
            {rows.map((row) => {
              if (id !== 'general' || !/^tab[1-9]$/.test(row.action)) {
                return <dl key={row.action}>{renderRow(id, row)}</dl>
              }
              if (row.action !== 'tab1') return null
              const tabs = rows.filter(({ action }) => /^tab[1-9]$/.test(action))
              return (
                <details key="tabs">
                  <summary
                    className={`cursor-pointer list-none rounded focus-visible:outline-2 focus-visible:outline-ring ${rowClass}`}
                  >
                    <span>{t('shortcutCanvasTab')}</span>
                    <span className={keycapClass}>{keycaps([[row.keys[0][0], '1–9']])}</span>
                  </summary>
                  <dl className="pl-4">{tabs.map((tab) => renderRow(id, tab))}</dl>
                </details>
              )
            })}
          </div>
        </section>
      ))}
      <Button
        size="sm"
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
    </>
  )
}

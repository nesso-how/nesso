import { useId, useRef, useState, type Ref } from 'react'
import { eventShortcut, type ShortcutAction, type Shortcuts } from '@nesso-how/core'
import { conceptMapShortcuts } from '@nesso-how/concept-map'
import { defaultLocale } from '@nesso-how/i18n'
import { Button, IconButton, Kbd, isMacPlatform, shortcutKeys } from '@nesso-how/ui'
import { RotateCcw } from 'lucide-react'
import { host, useNessoStore } from '@/store'
import { useTranslation } from '@/i18n'
import {
  actionKeys,
  activeKeys,
  editorConflict,
  shortcutConflict,
  shortcutGroups,
  type ShortcutGroup,
  type ShortcutRow,
} from '@/shortcuts'

const keyNames: Record<string, string> = {
  '⌘': 'Command',
  '⇧': 'Shift',
  '⌥': 'Option',
  '⌃': 'Control',
  '↑': 'Up',
  '↓': 'Down',
  '←': 'Left',
  '→': 'Right',
}

const reservedShortcuts = (mac: boolean) =>
  !window.nessoMenu
    ? []
    : mac
      ? ['Meta+Q', 'Meta+W', 'Meta+H', 'Alt+Meta+H', 'Meta+M']
      : ['Control+Q', 'Control+W', 'Control+M']

const modifiers = ['Control', 'Alt', 'Shift', 'Meta']
const held = (event: KeyboardEvent) => modifiers.filter((key) => event.getModifierState(key))

const setShortcut = (action: ShortcutAction, value: string | null) =>
  host.store.applyOperations([{ kind: 'preferences.shortcut', action, value }])

function Keycaps({ keys, id }: { keys: readonly string[]; id?: string }) {
  const t = useTranslation()
  return (
    <span id={id} className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      {keys.map((shortcut, index) => (
        <span key={shortcut} className="inline-flex items-center gap-1">
          {index > 0 && (
            <span className="mr-1 text-[10px] text-muted-foreground">{t('shortcutOr')}</span>
          )}
          {shortcutKeys(shortcut).map((key) => (
            <Kbd key={key} aria-label={keyNames[key]}>
              {key}
            </Kbd>
          ))}
        </span>
      ))}
    </span>
  )
}

function ShortcutRecorder({
  row,
  group,
  groups,
  shortcuts,
  labelId,
}: {
  row: ShortcutRow & { action: ShortcutAction }
  group: string
  groups: readonly ShortcutGroup[]
  shortcuts: Shortcuts | undefined
  labelId: string
}) {
  const { action, label, keys, aliases = [], modifier } = row
  const restoreConflict = () =>
    [...keys, ...aliases]
      .flatMap((key) => actionKeys(action, key))
      .map((key) => shortcutConflict(groups, shortcuts, group, action, key))
      .find(Boolean)
  const t = useTranslation()
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')
  const tabKeys = useRef<string>(undefined)
  const tabs = action === 'canvasTabs'
  const custom = shortcuts?.[action]
  const stop = () => {
    tabKeys.current = undefined
    setRecording(false)
    setError('')
  }
  const save = (value: string) => {
    const handled = actionKeys(action, value)
    const conflict = handled
      .map((key) => shortcutConflict(groups, shortcuts, group, action, key))
      .find(Boolean)
    if (conflict) return setError(t('shortcutInUse', { name: conflict.label }))
    const mac = isMacPlatform()
    if (handled.some((key) => editorConflict(group, row, key, mac)))
      return setError(t('shortcutInEditor'))
    if (handled.some((key) => reservedShortcuts(mac).includes(key)))
      return setError(t('shortcutReserved'))
    const typingModifiers = mac ? ['Control', 'Meta'] : ['Control', 'Alt', 'Meta']
    if (
      modifier &&
      !value
        .split('+')
        .slice(0, -1)
        .some((key) => typingModifiers.includes(key))
    )
      return setError(t(mac ? 'shortcutNeedsCommand' : 'shortcutNeedsModifier'))
    const restore = keys.length === 1 && keys[0] === value && !restoreConflict()
    setShortcut(action, restore ? null : value)
    stop()
  }

  return (
    <dd className="flex max-w-[60%] flex-wrap items-center justify-end gap-x-1 gap-y-1">
      <button
        ref={button}
        type="button"
        className="flex min-h-6 cursor-pointer items-center rounded-sm px-0.5 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-muted aria-pressed:px-2 aria-pressed:text-foreground"
        title={recording ? undefined : t('shortcutChange')}
        aria-labelledby={`${labelId} ${id}-keys`}
        aria-describedby={error ? `${id}-error` : undefined}
        aria-pressed={recording}
        data-shortcut-recorder=""
        onClick={() => {
          setRecording(!recording)
          setError('')
        }}
        onBlur={stop}
        onKeyDown={(event) => {
          if (!recording || event.nativeEvent.isComposing) return
          const shortcut = eventShortcut(event.nativeEvent)
          if (shortcut === 'Tab' || shortcut === 'Shift+Tab') return
          event.preventDefault()
          event.stopPropagation()
          if (shortcut === 'Escape') return stop()
          if (tabs) {
            const pressed = modifiers.includes(event.key)
            tabKeys.current = pressed ? [...held(event.nativeEvent), '1'].join('+') : undefined
            if (!pressed && !event.repeat) setError(t('shortcutModifiersOnly'))
            return
          }
          if (shortcut && !event.repeat) save(shortcut)
        }}
        onKeyUp={(event) => {
          if (recording && tabKeys.current && !held(event.nativeEvent).length) save(tabKeys.current)
        }}
      >
        {recording ? (
          <span id={`${id}-keys`} className="text-xs">
            {t('pressShortcut')}
          </span>
        ) : (
          <Keycaps
            id={`${id}-keys`}
            keys={activeKeys({ action, label, keys }, shortcuts).map((key) =>
              action === 'canvasTabs' ? `${key}–9` : key,
            )}
          />
        )}
      </button>
      {custom && !recording && (
        <IconButton
          size="icon-sm"
          aria-label={t('shortcutReset', { name: label })}
          title={t('shortcutReset', { name: label })}
          onClick={() => {
            const conflict = restoreConflict()
            if (conflict) return setError(t('shortcutInUse', { name: conflict.label }))
            setShortcut(action, null)
            setError('')
            button.current?.focus()
          }}
        >
          <RotateCcw />
        </IconButton>
      )}
      {error && (
        <span id={`${id}-error`} role="alert" className="basis-full text-right text-destructive">
          {error}
        </span>
      )}
    </dd>
  )
}

export function ShortcutSettings({ titleRef }: { titleRef: Ref<HTMLHeadingElement> }) {
  const t = useTranslation()
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale)
  const shortcuts = useNessoStore((state) => state.preferences.shortcuts)
  const groups = [...shortcutGroups(t), { id: 'concept-map', ...conceptMapShortcuts(locale) }]
  const id = useId()
  const customized = Object.keys(shortcuts ?? {}) as ShortcutAction[]

  return (
    <>
      <h2 ref={titleRef} tabIndex={-1} className="settings-page-title outline-none">
        {t('shortcuts')}
      </h2>
      <p className="settings-page-description">{t('shortcutsDescription')}</p>
      {groups.map(({ id: group, title, rows }, index) => (
        <section
          key={group}
          className={`settings-section${index === 0 ? ' settings-section-first' : ''}`}
          aria-labelledby={`settings-${group}`}
        >
          <h3 id={`settings-${group}`} className="settings-section-title">
            {title}
          </h3>
          <dl className="mt-2">
            {rows.map((row, rowIndex) => {
              const labelId = `${id}-${group}-${rowIndex}`
              return (
                <div
                  key={row.label}
                  className="flex min-h-8 items-center justify-between gap-4 py-1 text-xs"
                >
                  <dt id={labelId}>{row.label}</dt>
                  {row.action ? (
                    <ShortcutRecorder
                      row={{ ...row, action: row.action }}
                      group={group}
                      groups={groups}
                      shortcuts={shortcuts}
                      labelId={labelId}
                    />
                  ) : (
                    <dd className="max-w-[60%]">
                      <Keycaps keys={row.keys} />
                    </dd>
                  )}
                </div>
              )
            })}
          </dl>
        </section>
      ))}
      <div className="settings-section">
        <Button
          variant="outline"
          size="sm"
          disabled={!customized.length}
          onClick={() =>
            host.store.applyOperations(
              customized.map((action) => ({ kind: 'preferences.shortcut', action, value: null })),
            )
          }
        >
          {t('restoreShortcuts')}
        </Button>
      </div>
    </>
  )
}

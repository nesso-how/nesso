export const shortcutActions = [
  'search',
  'openShortcuts',
  'settings',
  'canvasTabs',
  'addConcept',
  'undo',
  'redo',
  'delete',
  'selectAll',
  'clearSelection',
  'notesBold',
  'notesItalic',
  'notesCode',
  'notesBulletList',
  'notesNumberedList',
  'notesTaskList',
  'notesFind',
  'mapRename',
  'mapBold',
  'mapItalic',
  'mapStrikethrough',
  'mapFitView',
  'mapGroupRelations',
] as const

export type ShortcutAction = (typeof shortcutActions)[number]
export type Shortcuts = Readonly<Partial<Record<ShortcutAction, string>>>

type ShortcutDefault = {
  readonly keys: readonly string[]
  readonly aliases: readonly string[]
}

function platformDefaults(mac: boolean): Record<ShortcutAction, ShortcutDefault> {
  const mod = mac ? 'Meta' : 'Control'
  const command = (key: string, shift = false) => {
    const control = `Control+${shift ? 'Shift+' : ''}${key}`
    const meta = `${shift ? 'Shift+' : ''}Meta+${key}`
    return mac ? { keys: [meta], aliases: [control] } : { keys: [control], aliases: [meta] }
  }
  const only = (...keys: string[]): ShortcutDefault => ({ keys, aliases: [] })
  const own = (key: string, shift = false) => only(command(key, shift).keys[0])
  return {
    search: command('K'),
    openShortcuts: only('?'),
    settings: only(`${mod}+,`),
    canvasTabs: only(`${mod}+1`),
    addConcept: command('Enter'),
    undo: command('Z'),
    redo: mac
      ? { keys: ['Shift+Meta+Z'], aliases: ['Control+Shift+Z', 'Control+Y', 'Control+Shift+Y'] }
      : { keys: ['Control+Y', 'Control+Shift+Z'], aliases: ['Shift+Meta+Z', 'Control+Shift+Y'] },
    delete: only('Backspace', 'Delete'),
    selectAll: command('A'),
    clearSelection: only('Escape'),
    notesBold: own('B'),
    notesItalic: own('I'),
    notesCode: own('E'),
    notesBulletList: own('8', true),
    notesNumberedList: own('7', true),
    notesTaskList: own('9', true),
    notesFind: command('F'),
    mapRename: only('Enter'),
    mapBold: command('B'),
    mapItalic: command('I'),
    mapStrikethrough: command('X', true),
    mapFitView: only('F'),
    mapGroupRelations: only('G'),
  }
}

const defaults = [platformDefaults(false), platformDefaults(true)]

const isMacPlatform = () =>
  /Mac|iPhone|iPad/.test(
    (globalThis as { navigator?: { platform: string } }).navigator?.platform ?? '',
  )

export const shortcutDefaults = (mac = isMacPlatform()) => defaults[Number(mac)]

export type KeyInput = {
  readonly key: string
  readonly code: string
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly shiftKey: boolean
  readonly metaKey: boolean
  readonly getModifierState?: (key: string) => boolean
}

const modifiers = ['Control', 'Alt', 'Shift', 'Meta'] as const
const namedKeys = new Set([
  'Enter',
  'Escape',
  'Tab',
  'Space',
  'Plus',
  'Backspace',
  'Delete',
  'Insert',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  ...Array.from({ length: 24 }, (_, index) => `F${index + 1}`),
])
const symbol = /^[!-*,-/:-@[-`{-~]$/
const alphanumeric = /^[A-Z0-9]$/

const isKey = (key: string) => alphanumeric.test(key) || symbol.test(key) || namedKeys.has(key)

export function eventShortcut(event: KeyInput): string | undefined {
  if (event.ctrlKey === event.altKey && event.getModifierState?.('AltGraph')) return undefined
  let key = event.key.length === 1 ? event.key.toUpperCase() : event.key
  const physical = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(event.code)
  const typed = symbol.test(key) && !event.ctrlKey && !event.altKey && !event.metaKey
  if (physical && !alphanumeric.test(key) && !typed) key = physical[1] ?? physical[2]
  if (key === ' ') key = 'Space'
  else if (key === '+') key = 'Plus'
  if (!isKey(key)) return undefined
  const shift = event.shiftKey && !symbol.test(key) && key !== 'Plus'
  const pressed = { Control: event.ctrlKey, Alt: event.altKey, Shift: shift, Meta: event.metaKey }
  return [...modifiers.filter((modifier) => pressed[modifier]), key].join('+')
}

export function isShortcut(value: string): boolean {
  const parts = value.split('+')
  const key = parts.pop()!
  const used = modifiers.filter((modifier) => parts.includes(modifier))
  return (
    isKey(key) &&
    used.length === parts.length &&
    used.every((modifier, index) => parts[index] === modifier) &&
    !(parts.includes('Shift') && (symbol.test(key) || key === 'Plus'))
  )
}

export const isActionShortcut = (action: ShortcutAction, value: string) =>
  isShortcut(value) && (action !== 'canvasTabs' || value.endsWith('+1'))

export function canvasTabKeys(shortcuts: Shortcuts | undefined, mac = isMacPlatform()): string[] {
  const first = shortcuts?.canvasTabs ?? shortcutDefaults(mac).canvasTabs.keys[0]
  return Array.from({ length: 9 }, (_, index) => `${first.slice(0, -1)}${index + 1}`)
}

export function matchesShortcut(
  event: KeyInput,
  shortcuts: Shortcuts | undefined,
  action: ShortcutAction,
  mac = isMacPlatform(),
): boolean {
  const shortcut = eventShortcut(event)
  if (!shortcut) return false
  const custom = shortcuts?.[action]
  if (custom) return shortcut === custom
  const { keys, aliases } = shortcutDefaults(mac)[action]
  return keys.includes(shortcut) || aliases.includes(shortcut)
}

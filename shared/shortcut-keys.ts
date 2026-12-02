const modifiers = ['Ctrl', 'Alt', 'Shift', 'Meta']
const alias: Record<string, string> = {
  '⌘': 'Meta',
  '⇧': 'Shift',
  Escape: 'Esc',
  ' ': 'Space',
  Control: 'Ctrl',
}
export function normalize(keys: readonly string[]) {
  const parts = keys.map((key) =>
    Object.hasOwn(alias, key) ? alias[key] : key.length === 1 ? key.toUpperCase() : key,
  )
  return [
    ...modifiers.filter((mod) => parts.includes(mod)),
    ...parts.filter((key) => !modifiers.includes(key)),
  ].join(' + ')
}
export function eventChord(event: {
  key: string
  code: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  isComposing?: boolean
}) {
  if (
    event.isComposing ||
    ['Control', 'Alt', 'Shift', 'Meta', 'AltGraph', 'Dead', 'Process', 'Unidentified'].includes(
      event.key,
    )
  )
    return ''
  let key = event.key
  if (event.shiftKey && /^Digit[0-9]$/.test(event.code)) key = event.code.slice(-1)
  return normalize([
    ...(event.ctrlKey ? ['Ctrl'] : []),
    ...(event.altKey ? ['Alt'] : []),
    ...(event.shiftKey && key !== '?' && key !== '+' ? ['Shift'] : []),
    ...(event.metaKey ? ['Meta'] : []),
    key,
  ])
}

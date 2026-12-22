import { defaultKeymap, historyKeymap, redo, selectAll, undo } from '@codemirror/commands'

const modifierNames: Record<string, readonly [mac: string, other: string]> = {
  Control: ['⌃', 'Ctrl'],
  Alt: ['⌥', 'Alt'],
  Shift: ['⇧', 'Shift'],
  Meta: ['⌘', 'Win'],
}
const keyNames: Record<string, string> = {
  Escape: 'Esc',
  Plus: '+',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
}

export const isMacPlatform = () =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export function shortcutKeys(shortcut: string, mac = isMacPlatform()): string[] {
  return shortcut
    .split('+')
    .map((part) => modifierNames[part]?.[mac ? 0 : 1] ?? keyNames[part] ?? part)
}

export function shortcutText(shortcut: string, mac = isMacPlatform()) {
  return shortcutKeys(shortcut, mac).join(mac ? '' : '+')
}

export function codeMirrorKey(shortcut: string) {
  return shortcut
    .split('+')
    .map((part) =>
      part === 'Control'
        ? 'Ctrl'
        : part === 'Plus'
          ? '+'
          : /^[A-Z]$/.test(part)
            ? part.toLowerCase()
            : part,
    )
    .join('-')
}

const codeMirrorModifiers: Record<string, string> = {
  Ctrl: 'Control',
  Alt: 'Alt',
  Shift: 'Shift',
  Cmd: 'Meta',
}
const modifierOrder = ['Control', 'Alt', 'Shift', 'Meta']

function fromCodeMirrorKey(spec: string, mac: boolean) {
  const parts = spec.split(/-(?!$)/)
  const name = parts.pop()!
  const used = new Set(
    parts.map((part) => (part === 'Mod' ? (mac ? 'Meta' : 'Control') : codeMirrorModifiers[part])),
  )
  if (/^[A-Z]$/.test(name)) used.add('Shift')
  let key = name.length === 1 ? name.toUpperCase() : name
  const shifted = "`-=[]\\;',./".indexOf(key)
  if (used.has('Shift') && shifted >= 0) {
    used.delete('Shift')
    key = '~_+{}|:"<>?'[shifted]
  }
  if (key === '+') key = 'Plus'
  return [...modifierOrder.filter((modifier) => used.has(modifier)), key].join('+')
}

export function markdownEditorShortcuts(mac = isMacPlatform()): string[] {
  const shortcuts = [...defaultKeymap, ...historyKeymap].flatMap((binding) => {
    if (binding.run === undo || binding.run === redo || binding.run === selectAll) return []
    const specs = mac
      ? [binding.mac ?? binding.key]
      : [binding.win ?? binding.key, binding.linux ?? binding.key]
    return specs.flatMap((spec) =>
      !spec || spec.includes(' ')
        ? []
        : [spec, ...(binding.shift ? [`Shift-${spec}`] : [])].map((variant) =>
            fromCodeMirrorKey(variant, mac),
          ),
    )
  })
  return [...new Set(shortcuts)]
}

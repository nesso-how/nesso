import { createContext, useEffect, useState } from 'react'
import { eventChord, normalize } from '../shared/shortcut-keys.ts'
import { shortcutGroups } from './shortcut-catalog'

type Bindings = Record<string, string>
export const ShortcutContext = createContext({
  bindings: {} as Bindings,
  change: (_action: string, _binding: string) => {},
  reset: () => {},
})

export function conflicts(a: string, b: string) {
  return a === b || a === 'general' || b === 'general' || (a !== 'notes' && b !== 'notes')
}
export function shortcutLabel(action: string, binding?: string) {
  return (
    binding ||
    (action === 'shortcuts' ? '?' : /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K')
  )
}
const storageKey = 'nesso.prototype.shortcuts.v2'
export function useShortcutBindings() {
  const [bindings, setBindings] = useState<Bindings>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey) || '{}')
      return Object.fromEntries(
        Object.entries(raw).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === 'string' && entry[0] !== 'shortcutNotesOpenLink',
        ),
      )
    } catch {
      return {}
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(bindings))
    } catch {}
  }, [bindings])
  useEffect(() => {
    const groups = shortcutGroups('en')
    const replayed = new WeakSet<Event>()
    function onKey(event: KeyboardEvent) {
      const target = event.target
      if (
        !(target instanceof Element) ||
        replayed.has(event) ||
        event.isComposing ||
        target.closest('[data-shortcut-recorder]')
      )
        return
      const notes = !!target.closest('.nesso-markdown-input')
      const editing = !!target.closest('input,textarea,select,[contenteditable=true]')
      const dialog = !!document.querySelector('[role=dialog],[role=alertdialog]')
      const graph = target.closest('[data-shortcut-canvas]')
      const chord = eventChord(event)
      if (!chord) return
      for (const group of groups) {
        if (group.id === 'notes' ? !notes : group.id !== 'general' && (editing || dialog)) continue
        if (group.id === 'concept-map' && !graph) continue
        for (const row of group.rows) {
          const custom = bindings[row.action]
          if (
            !custom ||
            custom !== chord ||
            (editing && !notes && !event.ctrlKey && !event.metaKey && !event.altKey)
          )
            continue
          event.preventDefault()
          event.stopImmediatePropagation()
          const keys = row.keys[0]
          const parts = normalize(keys).split(' + ')
          const last = parts.at(-1)!
          if (last === 'Click') return
          const key =
            last === 'Esc'
              ? 'Escape'
              : last === 'Space'
                ? ' '
                : last.length === 1 && !parts.includes('Shift')
                  ? last.toLowerCase()
                  : last
          const replacement = new KeyboardEvent('keydown', {
            key,
            code: /^[a-z]$/i.test(key)
              ? 'Key' + key.toUpperCase()
              : /^\d$/.test(key)
                ? 'Digit' + key
                : key,
            ctrlKey: parts.includes('Ctrl'),
            metaKey: parts.includes('Meta'),
            altKey: parts.includes('Alt'),
            shiftKey: parts.includes('Shift') || last === '?',
            bubbles: true,
            cancelable: true,
            repeat: event.repeat,
          })
          replayed.add(replacement)
          target.dispatchEvent(replacement)
          return
        }
      }
      for (const group of groups) {
        if (group.id === 'notes' ? !notes : group.id !== 'general' && (editing || dialog)) continue
        if (group.id === 'concept-map' && !graph) continue
        if (
          group.rows.some(
            (row) => bindings[row.action] && row.keys.some((keys) => normalize(keys) === chord),
          )
        ) {
          event.stopImmediatePropagation()
          if (!editing || event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1)
            event.preventDefault()
          return
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
    }
  }, [bindings])
  return {
    bindings,
    change(action: string, binding: string) {
      setBindings((current) => {
        const next = { ...current }
        if (binding) next[action] = binding
        else delete next[action]
        return next
      })
    },
    reset() {
      setBindings({})
    },
  }
}

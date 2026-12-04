import { useMemo, useRef } from 'react'
import { newIri } from '@nesso-how/schema'
import { Label, MarkdownInput } from '@nesso-how/ui'
import { nessoStore, useNessoStore } from '@/store'
import type { HostStore } from '@/store/types'
import { useTranslation } from '@/i18n'
import { openNotesLink } from './notes-link'

export function NotesField({
  store = nessoStore,
  id,
  value,
  placeholder,
  readonly,
  onChange,
}: {
  store?: HostStore
  id: string
  value: string
  placeholder: string
  readonly: boolean
  onChange: (value: string, historyGroup: string) => void
}) {
  const t = useTranslation(store)
  const group = useRef<string | undefined>(undefined)
  const custom = useNessoStore((state) => state.preferences.shortcuts, store)
  const shortcuts = useMemo(
    () => ({
      bold: custom?.notesBold,
      italic: custom?.notesItalic,
      code: custom?.notesCode,
      bullet: custom?.notesBulletList,
      numbered: custom?.notesNumberedList,
      task: custom?.notesTaskList,
      find: custom?.notesFind,
      undo: custom?.undo,
      redo: custom?.redo,
      selectAll: custom?.selectAll,
    }),
    [custom],
  )
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{t('notes')}</Label>
      <MarkdownInput
        id={id}
        className="max-h-[50vh]"
        aria-label={t('notes')}
        placeholder={placeholder}
        toolbar={{
          label: t('notesFormatting'),
          bold: t('notesBold'),
          italic: t('notesItalic'),
          code: t('notesInlineCode'),
          bullet: t('notesBulletList'),
          numbered: t('notesNumberedList'),
          task: t('notesTaskList'),
        }}
        find={{
          label: t('notesFind'),
          previous: t('notesFindPrevious'),
          next: t('notesFindNext'),
          close: t('notesFindClose'),
        }}
        shortcuts={shortcuts}
        compactToolbar
        tasks
        value={value}
        readOnly={readonly}
        history="focus"
        onFocus={() => {
          group.current = newIri()
        }}
        onBlur={() => {
          group.current = undefined
        }}
        onOpenLink={(url) => openNotesLink(url, t('notesLinkOpenFailed'))}
        onChange={(next) => {
          if (!readonly) onChange(next, (group.current ??= newIri()))
        }}
      />
    </div>
  )
}

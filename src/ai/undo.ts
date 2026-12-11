import { summarizeAiEffects, type AiEffects } from '@nesso-how/ai'
import type { translate } from '../i18n/index.ts'
import type { createNotifications } from '../notifications/create.ts'
import { historyLimit } from '../store/history.ts'
import type { HostState, HostStore } from '../store/types.ts'

type Summary = ReturnType<typeof summarizeAiEffects>
type Document = readonly unknown[]

const duration = 10_000

const documentOf = ({ documentId, graph, workspace }: HostState): Document => [
  documentId,
  graph,
  workspace.maps,
  workspace.pinnedMapIds,
  workspace.mapGroups,
]
const sameDocument = (left: Document, right: Document) =>
  left.every((value, index) => value === right[index])

const total = (summaries: readonly Summary[]): Summary => ({
  added: summaries.reduce((sum, { added }) => sum + added, 0),
  updated: summaries.reduce((sum, { updated }) => sum + updated, 0),
  removed: summaries.reduce((sum, { removed }) => sum + removed, 0),
  memberships: summaries.reduce((sum, { memberships }) => sum + memberships, 0),
})

export function createAiUndo(
  store: Pick<HostStore, 'getState' | 'subscribe' | 'applyOperations'>,
  notifications: ReturnType<typeof createNotifications>,
  getTranslation: () => ReturnType<typeof translate>,
) {
  let applied: Summary[] = []
  let undone: Summary[] = []
  let expected: Document | undefined
  let toast: string | undefined
  let writing = false

  const close = () => {
    const id = toast
    applied = []
    undone = []
    expected = undefined
    toast = undefined
    if (id !== undefined) notifications.api.dismiss(id)
  }

  const undoAll = () => {
    const count = applied.length
    toast = undefined
    close()
    for (let index = 0; index < count; index++) store.applyOperations([{ kind: 'history.undo' }])
  }

  const show = () => {
    if (!applied.length) return close()
    expected = documentOf(store.getState())
    const t = getTranslation()
    const notification = {
      tone: 'info',
      duration,
      title: t('mcpApplied', { count: applied.length }),
      description: t('aiEffectsSummary', total(applied)),
      action: { label: t('shortcutUndo'), onClick: undoAll },
    } as const
    if (toast === undefined) toast = notifications.api.notify(notification)
    else notifications.update(toast, notification)
  }

  const stopStore = store.subscribe(() => {
    if (!writing && expected && !sameDocument(expected, documentOf(store.getState()))) close()
  })
  const stopNotifications = notifications.subscribe(() => {
    if (toast !== undefined && !notifications.getSnapshot().some(({ id }) => id === toast)) {
      toast = undefined
      close()
    }
  })

  return {
    write: (apply: () => void) => {
      writing = true
      try {
        apply()
      } finally {
        writing = false
      }
    },
    owns: (action: 'undo' | 'redo') => (action === 'undo' ? applied : undone).length > 0,
    record: (change: AiEffects | 'undo' | 'redo') => {
      if (change === 'undo') undone.push(applied.pop()!)
      else if (change === 'redo') applied.push(undone.pop()!)
      else {
        if (applied.length === historyLimit) close()
        undone = []
        applied.push(summarizeAiEffects(change))
      }
      show()
    },
    close,
    dispose: () => {
      stopStore()
      stopNotifications()
      close()
    },
  }
}

export type AiUndo = ReturnType<typeof createAiUndo>

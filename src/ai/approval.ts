import type { translate } from '../i18n/index.ts'
import type { createNotifications } from '../notifications/create.ts'
import { editDetails, type EditSummary } from './edit-summary.ts'

type Notifications = ReturnType<typeof createNotifications>['api']
type Message = Pick<Parameters<Notifications['notify']>[0], 'title' | 'description' | 'details'>

const confirm = (
  notifications: Notifications,
  signal: AbortSignal,
  message: Message,
  t: ReturnType<typeof translate>,
): Promise<boolean> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false)
      return
    }
    let settled = false
    let id: string | undefined
    const finish = (approved: boolean) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', cancel)
      if (id !== undefined) notifications.dismiss(id)
      resolve(approved)
    }
    const cancel = () => finish(false)
    id = notifications.notify({
      tone: 'confirmation',
      ...message,
      action: { label: t('aiApply'), onClick: () => finish(true) },
      cancelAction: { label: t('cancel'), onClick: cancel },
    })
    if (settled) notifications.dismiss(id)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
  })

export function createAiApproval(
  notifications: Notifications,
  getTranslation: () => ReturnType<typeof translate>,
) {
  return (summary: EditSummary, signal: AbortSignal) => {
    const t = getTranslation()
    return confirm(
      notifications,
      signal,
      {
        title: t('mcpApproval'),
        description: t('aiEditApproval'),
        details: editDetails([summary], t),
      },
      t,
    )
  }
}

export function createAiHistoryApproval(
  notifications: Notifications,
  getTranslation: () => ReturnType<typeof translate>,
) {
  return (action: 'undo' | 'redo', signal: AbortSignal) => {
    const t = getTranslation()
    return confirm(
      notifications,
      signal,
      {
        title: t('mcpApproval'),
        description: t(action === 'undo' ? 'mcpUndoApproval' : 'mcpRedoApproval'),
      },
      t,
    )
  }
}

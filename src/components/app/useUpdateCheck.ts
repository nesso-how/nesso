import { useCallback, useRef, useState } from 'react'
import type { UpdateBridge, UpdateCheck } from '../../../electron/updates'
import { useTranslation } from '@/i18n'
import { notifications } from '@/notifications'
import appPackage from '../../../package.json'

export type UpdateChecker = {
  readonly run: () => Promise<UpdateCheck | undefined>
  readonly check: () => void
  readonly checking: boolean
}

export function useUpdateCheck(updater: UpdateBridge | undefined): UpdateChecker {
  const t = useTranslation()
  const [checking, setChecking] = useState(false)
  const pending = useRef<Promise<UpdateCheck>>(undefined)
  const run = useCallback(async () => {
    if (!updater) return
    if (!pending.current) {
      setChecking(true)
      pending.current = updater
        .check()
        .catch(() => 'failed' as const)
        .finally(() => {
          pending.current = undefined
          setChecking(false)
        })
    }
    return pending.current
  }, [updater])
  const check = useCallback(() => {
    function report(result: UpdateCheck | undefined) {
      if (result === 'failed')
        notifications.api.notify({
          tone: 'warning',
          title: t('updateCheckFailed'),
          description: t('updateCheckFailedDescription'),
          action: { label: t('updateRetry'), onClick: () => void run().then(report) },
        })
      else if (result === null)
        notifications.api.notify({
          tone: 'info',
          title: t('updateCurrent'),
          description: t('updateCurrentDescription', { version: appPackage.version }),
        })
      else if (result?.status === 'downloading' && !result.error)
        notifications.api.notify({
          tone: 'info',
          title: t('updateDownloading'),
          description: t('updateDownloadingDescription', { version: result.version }),
        })
    }
    void run().then(report)
  }, [run, t])
  return { run, check, checking }
}

import { useEffect, useRef, useState } from 'react'
import { Button } from '@nesso-how/ui'
import {
  Check,
  CircleAlert,
  Download,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  type LucideIcon,
} from 'lucide-react'
import type { UpdateBridge, UpdateState } from '../../../electron/updates'
import { useTranslation } from '@/i18n'
import { releasesUrl } from '../../../shared/link-policy.ts'
import type { UpdateChecker } from './useUpdateCheck'

const CURRENT_MS = 4000

type Face = {
  readonly Icon: LucideIcon
  readonly label: string
  readonly error?: string
  readonly title?: string
  readonly disabled?: boolean
  readonly restarting?: boolean
  readonly onClick?: () => void
}

const openReleases = () => window.open(releasesUrl, '_blank', 'noopener,noreferrer')

function updateFace(
  t: ReturnType<typeof useTranslation>,
  state: NonNullable<UpdateState>,
  restart: () => void,
): Face {
  const { status, error, version } = state
  if (error === 'download')
    return {
      Icon: ExternalLink,
      label: t('updateDownloadManually'),
      error: t('updateDownloadError'),
      onClick: openReleases,
    }
  if (error)
    return {
      Icon: RefreshCw,
      label: t('updateRetry'),
      error: t(error === 'save' ? 'updateSaveFailure' : 'updateInstallFailure'),
      onClick: restart,
    }
  if (status === 'downloading')
    return { Icon: Download, label: t('updateDownloadingVersion', { version }), disabled: true }
  return {
    Icon: RefreshCw,
    label: t('updateTo', { version }),
    title: t('updateReadyDescription'),
    disabled: status !== 'ready',
    restarting: status !== 'ready',
    onClick: restart,
  }
}

function checkFace(
  t: ReturnType<typeof useTranslation>,
  checking: boolean,
  result: 'current' | 'failed' | undefined,
  check: () => void,
): Face {
  const error = result === 'failed' ? t('updateCheckError') : undefined
  if (checking) return { Icon: LoaderCircle, label: t('updateChecking'), error, disabled: true }
  if (result === 'current') return { Icon: Check, label: t('updateUpToDate'), onClick: check }
  return { Icon: RefreshCw, label: t(error ? 'updateRetry' : 'updateCheck'), error, onClick: check }
}

export function AboutUpdate({
  updater,
  run,
  checking,
}: Omit<UpdateChecker, 'check'> & { updater: UpdateBridge }) {
  const t = useTranslation()
  const [state, setState] = useState<UpdateState>(null)
  const [result, setResult] = useState<'current' | 'failed'>()
  const pressed = useRef<string>(undefined)
  useEffect(() => updater.subscribe(setState), [updater])
  useEffect(() => {
    if (result !== 'current') return
    const timer = setTimeout(() => setResult(undefined), CURRENT_MS)
    return () => clearTimeout(timer)
  }, [result])
  const check = () => {
    setResult(undefined)
    void run().then((next) =>
      setResult(next === 'failed' ? 'failed' : next ? undefined : 'current'),
    )
  }
  const { Icon, label, error, title, disabled, restarting, onClick } = state
    ? updateFace(t, state, () => updater.restart())
    : checkFace(t, checking, result, check)

  return (
    <div className="ms-auto flex items-center gap-2" role="status" aria-live="polite">
      {error && (
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
          {error}
        </span>
      )}
      <Button
        size="sm"
        variant="ghost"
        className="data-disabled:opacity-50"
        title={title}
        disabled={disabled}
        focusableWhenDisabled
        onPointerDown={() => (pressed.current = label)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          if (event.repeat) event.preventDefault()
          else pressed.current = label
        }}
        onClick={() => {
          const stale = pressed.current !== undefined && pressed.current !== label
          pressed.current = undefined
          if (!stale) onClick?.()
        }}
      >
        <Icon aria-hidden="true" className={Icon === LoaderCircle ? 'animate-spin' : undefined} />
        {label}
      </Button>
      {restarting && <span className="sr-only">{t('updateRestarting')}</span>}
    </div>
  )
}

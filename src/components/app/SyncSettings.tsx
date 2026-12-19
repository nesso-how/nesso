import { useRef, useState, useSyncExternalStore } from 'react'
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogActions,
  DialogPopup,
  DirectoryField,
  PreferenceSelect,
} from '@nesso-how/ui'
import { useTranslation } from '@/i18n'
import { notifications } from '@/notifications'
import { host, useNessoStore } from '@/store'
import { syncActive, type SyncClient, type SyncConflict, type SyncStatus } from '@/sync/client'
import type { SyncCandidate } from '../../../shared/sync'

const issueKeys = [
  'syncFolderNested',
  'syncFolderUnavailable',
  'syncFolderInvalid',
  'syncFolderChanged',
  'syncFolderIncomplete',
  'syncFolderUnsupported',
  'syncConnected',
  'syncBusy',
] as const

const stateKeys = {
  unavailable: 'syncUnavailable',
  unsupported: 'syncUnsupported',
  removed: 'syncRemoved',
  invalid: 'syncInvalid',
} as const

const noteKey = ({ target }: SyncConflict) => `${target.kind} ${target.id}`

function useSyncStatus(sync: SyncClient) {
  return useSyncExternalStore(sync.subscribe, sync.status)
}

function useFormat() {
  const locale = useNessoStore((state) => state.preferences.locale)
  return (time: number) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(time)
}

function useStatusText(status: SyncStatus) {
  const t = useTranslation()
  const format = useFormat()
  if (status.state === 'disconnected') return t('syncOff')
  if (status.state !== 'synced' && status.state !== 'syncing') return t(stateKeys[status.state])
  const last = status.lastSync ? t('syncLast', { date: format(status.lastSync) }) : t('syncWaiting')
  return [
    last,
    t('syncDeviceCount', { count: status.devices.length }),
    t('syncConflictCount', { count: status.conflicts.length }),
  ].join(' · ')
}

export function SyncSettings({ sync, disabled }: { sync: SyncClient; disabled: boolean }) {
  const t = useTranslation()
  const status = useSyncStatus(sync)
  const text = useStatusText(status)
  const [candidate, setCandidate] = useState<SyncCandidate>()
  const [managing, setManaging] = useState(false)
  const [working, setWorking] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  const run = async (task: () => Promise<unknown>) => {
    setWorking(true)
    try {
      await task()
    } catch (error) {
      const issues = (error as { issues?: { message: string }[] }).issues ?? []
      notifications.api.notify({
        tone: 'warning',
        title: t('sync'),
        description: t(
          issueKeys.find((key) => issues.some(({ message }) => message === key)) ?? 'syncFailed',
        ),
      })
    } finally {
      setWorking(false)
    }
  }
  const choose = () =>
    run(async () => {
      const chosen = await sync.choose()
      if (!chosen) return
      if (chosen.state.status === 'unsupported' || chosen.state.status === 'invalid')
        notifications.api.notify({
          tone: 'warning',
          title: t('sync'),
          description: t(
            chosen.state.status === 'unsupported' ? 'syncFolderUnsupported' : 'syncFolderInvalid',
          ),
        })
      else setCandidate(chosen)
    })
  const connect = (keep: 'local' | 'folder') =>
    run(async () => {
      await sync.connect(candidate!, keep)
      setCandidate(undefined)
    })
  const connected = syncActive(status)
  const documentId = useNessoStore((state) => state.documentId)
  const ready = candidate?.state.status === 'ready'
  // Only a different graph needs a choice; the same one is rejoined.
  const choosing =
    candidate?.state.status === 'ready' && candidate.state.root.documentId !== documentId
  const sameGraph =
    candidate && sync.resumes(candidate) === 'merge' ? 'syncResume' : 'syncSameGraph'
  return (
    <section className="settings-section" aria-labelledby="settings-sync">
      <h3 id="settings-sync" className="settings-section-title">
        {t('sync')}
      </h3>
      <p className="mt-1 text-xs leading-[18px] text-muted-foreground">{t('syncDescription')}</p>
      {connected && (
        <DirectoryField
          label={t('syncFolder')}
          labelHidden
          value={status.folder}
          labels={{ open: t('storageOpen'), change: t('syncDisconnect'), restore: '' }}
          disabled={disabled || working}
          onOpen={() => void run(sync.open)}
          onChange={() => void run(sync.disconnect)}
        />
      )}
      <p
        role="status"
        className={`mt-2 text-xs leading-[18px] ${status.state in stateKeys ? 'text-destructive' : 'text-muted-foreground'}`}
      >
        {text}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {connected ? (
          <Button variant="outline" disabled={disabled} onClick={() => setManaging(true)}>
            {t('syncManage')}
          </Button>
        ) : (
          <Button variant="outline" disabled={disabled || working} onClick={() => void choose()}>
            {t(status.folder ? 'syncReconnect' : 'syncSetUp')}
          </Button>
        )}
      </div>
      <Dialog.Root
        open={!!candidate}
        onOpenChange={(open) => {
          if (!open && !working) setCandidate(undefined)
        }}
      >
        <DialogPopup initialFocus={cancel} className="w-[min(480px,calc(100vw-32px))]">
          <Dialog.Title className="text-sm font-medium">{t('syncSetUpTitle')}</Dialog.Title>
          <p className="mt-5 break-all text-xs leading-[18px] text-muted-foreground">
            <code className="inline-code">{candidate?.folder}</code>
          </p>
          <p className="mt-2 text-xs leading-[18px] text-muted-foreground">
            {t('syncUnencrypted')}
          </p>
          <p className="mt-2 text-xs leading-[18px] text-muted-foreground">{t('syncDataFolder')}</p>
          {ready && (
            <p className="mt-2 text-xs leading-[18px] text-muted-foreground">
              {t(choosing ? 'syncChooseGraph' : sameGraph)}
            </p>
          )}
          <DialogActions className="flex-wrap">
            <Button
              ref={cancel}
              variant="outline"
              disabled={working}
              onClick={() => setCandidate(undefined)}
            >
              {t('cancel')}
            </Button>
            {choosing && (
              <Button variant="outline" disabled={working} onClick={() => void connect('folder')}>
                {t('syncKeepFolder')}
              </Button>
            )}
            <Button
              disabled={working}
              onClick={() => void connect(ready && !choosing ? 'folder' : 'local')}
            >
              {t(choosing ? 'syncKeepLocal' : 'syncTurnOn')}
            </Button>
          </DialogActions>
        </DialogPopup>
      </Dialog.Root>
      <Dialog.Root open={managing && connected} onOpenChange={setManaging}>
        <DialogPopup className="w-[min(640px,calc(100vw-32px))]">
          <ManageSync sync={sync} status={status} run={run} working={working} />
        </DialogPopup>
      </Dialog.Root>
    </section>
  )
}

function ManageSync({
  sync,
  status,
  run,
  working,
}: {
  sync: SyncClient
  status: SyncStatus
  run: (task: () => Promise<unknown>) => Promise<void>
  working: boolean
}) {
  const t = useTranslation()
  const format = useFormat()
  const [reviewing, setReviewing] = useState<string>()
  const [removing, setRemoving] = useState<SyncStatus['devices'][number]>()
  const notes = useNessoStore((state) => state.graph.concepts)
  const maps = useNessoStore((state) => state.workspace.maps)
  const owner = ({ target }: SyncConflict) =>
    target.kind === 'concept'
      ? notes.find(({ id }) => id === target.id)?.label
      : maps.find(({ id }) => id === target.id)?.name
  const groups = new Map<string, SyncConflict[]>()
  for (const conflict of status.conflicts)
    if (owner(conflict) !== undefined)
      groups.set(noteKey(conflict), [...(groups.get(noteKey(conflict)) ?? []), conflict])
  const copies = reviewing ? groups.get(reviewing) : undefined
  if (copies)
    return (
      <ReviewCopy
        sync={sync}
        status={status}
        title={owner(copies[0])!}
        copies={copies}
        current={
          (copies[0].target.kind === 'concept'
            ? notes.find(({ id }) => id === copies[0].target.id)?.notes
            : maps.find(({ id }) => id === copies[0].target.id)?.notes) ?? ''
        }
        run={run}
        working={working}
        onBack={() => setReviewing(undefined)}
      />
    )
  return (
    <>
      <Dialog.Title className="text-sm font-medium">{t('syncManage')}</Dialog.Title>
      <h4 className="mt-5 text-xs font-medium">{t('syncDevices')}</h4>
      <p className="mt-1 text-xs leading-[18px] text-muted-foreground">{t('syncDevicesHint')}</p>
      <ul className="mt-2 flex flex-col gap-2">
        {status.devices.map((device) => (
          <li key={device.device} className="flex items-center gap-3 text-xs">
            <div className="min-w-0 flex-1">
              <p className="truncate">
                {device.name || t('syncUnnamedDevice')}
                {device.current && (
                  <span className="text-muted-foreground"> · {t('syncThisDevice')}</span>
                )}
              </p>
              <p className="text-muted-foreground">
                {t('syncActivity', { date: format(device.activity) })}
              </p>
            </div>
            {!device.current && (
              <Button
                variant="outline"
                size="sm"
                disabled={working}
                onClick={() => setRemoving(device)}
              >
                {t('syncRemoveDevice')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <h4 className="mt-5 text-xs font-medium">{t('syncConflicts')}</h4>
      {groups.size ? (
        <ul className="mt-2 flex flex-col gap-2">
          {[...groups].map(([key, copies]) => (
            <li key={key} className="flex items-center gap-3 text-xs">
              <div className="min-w-0 flex-1">
                <p className="truncate">{owner(copies[0])}</p>
                <p className="text-muted-foreground">
                  {t('syncCopyCount', { count: copies.length })}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setReviewing(key)}>
                {t('syncReview')}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-xs leading-[18px] text-muted-foreground">{t('syncNoConflicts')}</p>
      )}
      <DialogActions>
        <Dialog.Close render={<Button variant="outline" />}>{t('close')}</Dialog.Close>
      </DialogActions>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(undefined)}
        title={t('syncRemoveTitle', { name: removing?.name || t('syncUnnamedDevice') })}
        description={t('syncRemoveConfirm')}
        cancelLabel={t('cancel')}
        confirmLabel={t('syncRemoveDevice')}
        disabled={working}
        onConfirm={() => {
          const device = removing!.device
          setRemoving(undefined)
          void run(() => sync.remove(device))
        }}
      />
    </>
  )
}

function ReviewCopy({
  sync,
  status,
  title,
  copies,
  current,
  run,
  working,
  onBack,
}: {
  sync: SyncClient
  status: SyncStatus
  title: string
  copies: SyncConflict[]
  current: string
  run: (task: () => Promise<unknown>) => Promise<void>
  working: boolean
  onBack: () => void
}) {
  const t = useTranslation()
  const format = useFormat()
  const [selected, setSelected] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const copy = copies[Math.min(selected, copies.length - 1)]
  const edit = (value?: { device: string; time: number }) =>
    value &&
    t('syncEditBy', {
      device:
        status.devices.find(({ device }) => device === value.device)?.name ||
        t('syncUnnamedDevice'),
      date: format(value.time),
    })
  const pane = (label: string, detail: string | undefined, text: string) => (
    <section className="min-w-0">
      <h5 className="text-xs font-medium">{label}</h5>
      <p className="break-words text-xs text-muted-foreground">{detail}</p>
      <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border p-2 font-sans text-xs">
        {text}
      </pre>
    </section>
  )
  const use = () =>
    run(async () => {
      const { kind, id } = copy.target
      host.store.applyOperations([
        kind === 'concept'
          ? { kind: 'concept.notes', id, value: copy.text }
          : { kind: 'map.notes', id, value: copy.text },
      ])
      await sync.discard(copy)
      setConfirming(false)
    })
  return (
    <>
      <Dialog.Title className="text-sm font-medium">{title}</Dialog.Title>
      {copies.length > 1 && (
        <div className="mt-3">
          <PreferenceSelect
            label={t('syncChooseCopy')}
            items={copies.map((item, index) => ({ value: String(index), label: edit(item.edit)! }))}
            value={String(selected)}
            onChange={(value) => setSelected(Number(value))}
          />
        </div>
      )}
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        {pane(t('syncCurrentVersion'), edit(copy.current), current)}
        {pane(t('syncCopy'), edit(copy.edit), copy.text)}
      </div>
      <DialogActions className="flex-wrap">
        <Button variant="outline" onClick={onBack}>
          {t('syncBack')}
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            void navigator.clipboard.writeText(copy.text).then(
              () => notifications.api.notify({ tone: 'info', title: t('copied') }),
              () => {},
            )
          }}
        >
          {t('syncCopyText')}
        </Button>
        <Button
          variant="outline"
          disabled={working}
          onClick={() => void run(() => sync.discard(copy))}
        >
          {t('syncDiscard')}
        </Button>
        <Button disabled={working} onClick={() => setConfirming(true)}>
          {t('syncReplaceWithCopy')}
        </Button>
      </DialogActions>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('syncReplaceTitle')}
        description={t('syncReplaceConfirm')}
        cancelLabel={t('cancel')}
        confirmLabel={t('syncReplaceWithCopy')}
        disabled={working}
        onConfirm={() => void use()}
      />
    </>
  )
}

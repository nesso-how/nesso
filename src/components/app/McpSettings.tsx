import { useEffect, useId, useRef, useState } from 'react'
import {
  Button,
  ConfirmDialog,
  Field,
  IconButton,
  Input,
  Label,
  ListRow,
  ListRowDetail,
  ListRowTitle,
} from '@nesso-how/ui'
import { Check, Copy, Eye, EyeOff, Play, RefreshCw, Square } from 'lucide-react'
import type { AiResult } from '@nesso-how/ai'
import type { McpBridge, McpClient, McpState } from '../../../electron/mcp/bridge'
import { useTranslation } from '@/i18n'
import { host, useNessoStore } from '@/store'
import { notifications } from '@/notifications'
import { mcpIssueText, mcpStatus, setMcpEnabled, watchMcpState } from '@/ai/mcp'

type Translate = ReturnType<typeof useTranslation>
type Key = Parameters<Translate>[0]
const clients: Record<
  McpClient,
  {
    title: Key
    description: Key
    connected: Key
    confirm?: { title: Key; description: Key }
  }
> = {
  claude: {
    title: 'mcpClaude',
    description: 'mcpClaudeDescription',
    connected: 'mcpClaudeOpened',
  },
  codex: {
    title: 'mcpCodex',
    description: 'mcpCodexDescription',
    connected: 'mcpCodexConnected',
    confirm: { title: 'mcpCodexConfirmTitle', description: 'mcpCodexConfirmDescription' },
  },
  lmstudio: {
    title: 'mcpLmStudio',
    description: 'mcpLmStudioDescription',
    connected: 'mcpLmStudioOpened',
  },
}
const warn = (t: Translate, issue?: string, title = t('mcpFailure')) =>
  notifications.api.notify({ tone: 'warning', title, description: issue && mcpIssueText(issue, t) })
const issues = (result: { issues: readonly { message: string }[] }) =>
  result.issues.map(({ message }) => message).join('\n')

export function McpSettings({ bridge }: { bridge: McpBridge }) {
  const t = useTranslation()
  const enabled = useNessoStore((state) => state.preferences.mcpEnabled ?? false)
  const id = useId()
  const [state, setState] = useState<McpState | null>(null)
  const [busy, setBusy] = useState(false)
  const [showToken, setShowToken] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [failed, setFailed] = useState(false)
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [copiedToken, setCopiedToken] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const clearCopied = () => {
    clearTimeout(copiedTimer.current)
    setCopiedUrl(false)
    setCopiedToken(false)
  }
  useEffect(() => {
    const unwatch = watchMcpState(
      bridge,
      (next) => {
        setState(next)
        clearCopied()
        setShowToken(false)
      },
      (message) => {
        setFailed(true)
        warn(t, message)
      },
    )
    return () => {
      unwatch()
      clearTimeout(copiedTimer.current)
    }
  }, [bridge, t])
  const run = async (action: () => Promise<AiResult<McpState>>) => {
    setBusy(true)
    clearCopied()
    try {
      const result = await action()
      if (!('issues' in result)) setState(result.value)
      else if (issues(result) === 'mcpCodexStale') warn(t, 'mcpCodexStale', t('mcpCodex'))
      else warn(t, issues(result))
    } catch {
      warn(t)
    } finally {
      setBusy(false)
    }
  }
  const copy = async (kind: 'url' | 'token') => {
    try {
      const result = await (kind === 'url' ? bridge.copyUrl() : bridge.copyToken())
      if ('issues' in result) return warn(t, 'mcpCopyFailure')
      if (kind === 'url') setCopiedUrl(true)
      else setCopiedToken(true)
      clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(clearCopied, 2500)
    } catch {
      warn(t, 'mcpCopyFailure')
    }
  }
  const running = state?.running ?? false
  const active = enabled || running
  const working = busy || (!state && !failed) || !!state?.changing
  return (
    <>
      <section className="settings-section settings-section-first" aria-labelledby={`${id}-title`}>
        <div className="ai-section-heading">
          <div className="mcp-title-group">
            <h3 id={`${id}-title`}>{t('mcp')}</h3>
            <span className="mcp-status" data-status={mcpStatus(state, enabled)} role="status">
              <span className="mcp-status-dot" aria-hidden="true" />
              {t(mcpStatus(state, enabled))}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {enabled && !running && (
              <Button
                size="sm"
                variant="ghost"
                disabled={working || !state}
                onClick={() => void run(() => setMcpEnabled(bridge, host.store, true))}
              >
                <RefreshCw />
                {t('mcpRetry')}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="ai-new-connection"
              disabled={working || !state}
              onClick={() => void run(() => setMcpEnabled(bridge, host.store, !active))}
            >
              {active ? <Square /> : <Play />}
              {t(working ? 'aiSettingsWorking' : active ? 'mcpStop' : 'mcpStart')}
            </Button>
          </div>
        </div>
        <p className="settings-page-description">
          {t('mcpDescription')} {t('mcpAutoStartHint')} {t('mcpClientHint')}
        </p>
        {state && (
          <>
            <h4 className="settings-section-title mt-5 mb-1">{t('mcpConnectTitle')}</h4>
            <McpClients bridge={bridge} state={state} disabled={working} setBusy={setBusy} />
            <h4 className="settings-section-title mt-5 mb-3">{t('mcpOtherClients')}</h4>
          </>
        )}
        {state && (
          <div className="mcp-credentials">
            <Field className="mcp-field">
              <Label htmlFor={`${id}-url`}>{t('mcpUrl')}</Label>
              <div className="mcp-credential">
                <Input
                  id={`${id}-url`}
                  value={state.url}
                  readOnly
                  spellCheck={false}
                  className="mcp-credential-input"
                />
                <div className="mcp-credential-actions">
                  <IconButton
                    aria-label={t(copiedUrl ? 'mcpUrlCopied' : 'mcpCopyUrl')}
                    title={t(copiedUrl ? 'mcpUrlCopied' : 'mcpCopyUrl')}
                    disabled={working}
                    onClick={() => void copy('url')}
                  >
                    {copiedUrl ? <Check /> : <Copy />}
                  </IconButton>
                </div>
              </div>
            </Field>
            <Field className="mcp-field">
              <Label htmlFor={`${id}-token`}>{t('mcpToken')}</Label>
              <div className="mcp-credential">
                <Input
                  id={`${id}-token`}
                  type={showToken ? 'text' : 'password'}
                  value={state.token}
                  readOnly
                  autoComplete="off"
                  spellCheck={false}
                  className="mcp-credential-input mcp-credential-input-multiple"
                />
                <div className="mcp-credential-actions">
                  <IconButton
                    aria-label={t(showToken ? 'mcpHideToken' : 'mcpShowToken')}
                    title={t(showToken ? 'mcpHideToken' : 'mcpShowToken')}
                    aria-pressed={showToken}
                    disabled={working}
                    onClick={() => setShowToken(!showToken)}
                  >
                    {showToken ? <EyeOff /> : <Eye />}
                  </IconButton>
                  <IconButton
                    aria-label={t('mcpRegenerate')}
                    title={t('mcpRegenerate')}
                    disabled={working}
                    onClick={() => setConfirming(true)}
                  >
                    <RefreshCw />
                  </IconButton>
                  <IconButton
                    aria-label={t(copiedToken ? 'mcpTokenCopied' : 'mcpCopyToken')}
                    title={t(copiedToken ? 'mcpTokenCopied' : 'mcpCopyToken')}
                    disabled={working}
                    onClick={() => void copy('token')}
                  >
                    {copiedToken ? <Check /> : <Copy />}
                  </IconButton>
                </div>
              </div>
            </Field>
          </div>
        )}
      </section>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('mcpRegenerateTitle')}
        description={t('mcpRegenerateDescription')}
        cancelLabel={t('cancel')}
        confirmLabel={t('mcpRegenerate')}
        onConfirm={() => {
          setConfirming(false)
          void run(bridge.regenerateAccess)
        }}
      />
    </>
  )
}

function McpClients({
  bridge,
  state,
  disabled,
  setBusy,
}: {
  bridge: McpBridge
  state: McpState
  disabled: boolean
  setBusy: (busy: boolean) => void
}) {
  const t = useTranslation()
  const id = useId()
  const [confirming, setConfirming] = useState<McpClient>()
  const connect = async (client: McpClient) => {
    setConfirming(undefined)
    setBusy(true)
    const { title, connected } = clients[client]
    try {
      if (!state.running) {
        const started = await setMcpEnabled(bridge, host.store, true)
        if ('issues' in started) return warn(t, issues(started), t(title))
      }
      const result = await bridge.connect(client)
      if ('issues' in result) warn(t, issues(result), t(title))
      else notifications.api.notify({ tone: 'info', title: t(title), description: t(connected) })
    } catch {
      warn(t, 'mcpConnectFailure', t(title))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      {(Object.keys(clients) as McpClient[]).map((client) => {
        const { title, description, confirm } = clients[client]
        return (
          <ListRow key={client} className="plugin-row gap-3 px-3 py-3.5 hover:bg-transparent">
            <div className="min-w-0 flex-1">
              <ListRowTitle>
                <span id={`${id}-${client}`}>{t(title)}</span>
              </ListRowTitle>
              <ListRowDetail>{t(description)}</ListRowDetail>
            </div>
            <Button
              id={`${id}-${client}-connect`}
              aria-labelledby={`${id}-${client}-connect ${id}-${client}`}
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => (confirm ? setConfirming(client) : void connect(client))}
            >
              {t('mcpConnect')}
            </Button>
            {confirm && (
              <ConfirmDialog
                open={confirming === client}
                onOpenChange={(open) => setConfirming(open ? client : undefined)}
                title={t(confirm.title)}
                description={t(confirm.description, { path: state.configFiles[client] ?? '' })}
                cancelLabel={t('cancel')}
                confirmLabel={t('mcpConnect')}
                onConfirm={() => void connect(client)}
              />
            )}
          </ListRow>
        )
      })}
    </div>
  )
}

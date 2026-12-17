'use strict'

const plugin = require('@opencode/plugin')
const ui = require('@opencode/ui')

const modes = {
  web: ['Web', 'dev', 'Browser preview'],
  desktop: ['Desktop', 'desktop:dev', 'Electron window'],
  mobile: ['Mobile', 'dev:mobile', 'Phone-sized window'],
  site: ['Site', 'site:dev', 'Website preview'],
}
const browserModes = ['web', 'site']
const checks = {
  'format:check': 'Formatting',
  'check:architecture': 'Architecture',
  'analyze --summary': 'Code analysis',
  typecheck: 'Type checking',
  lint: 'Lint',
}
const checkStatuses = {
  idle: ['Not run', 'text-weak'],
  pending: ['Queued', 'text-weak'],
  running: ['Running…', 'status-info'],
  passed: ['Passed', 'status-success'],
  failed: ['Failed', 'status-danger'],
}
const folderName = (directory) => directory.split('/').filter(Boolean).pop() || directory
const card = { w: 'full', border: 'border-weak', radius: 8, fill: 'surface-1', px: 12, py: 6 }
const button = (text, onPress, options = {}) =>
  ui.button({ text, onPress, size: 'small', ...options })
const title = (text) => ui.text(text, { size: 13, weight: 'semibold' })
const description = (text, color = 'text-weak') => ui.text(text, { size: 11, color, wrap: true })
const between = (children, props = {}) =>
  ui.row({ w: 'full', gap: 8, justify: 'between', align: 'center', ...props }, children)

module.exports = plugin.defineWindow((ctx) => {
  const { Browser, Contracts, Dialog, Sessions, System, Workspace } = ctx.services
  const live = Contracts.Use('nesso')
  const changed = ctx.CreateSignal()
  const pending = new Map()
  let launchable = []
  let directory
  let openLog
  let lookup = 0

  async function refreshModes() {
    const session = Sessions.Routed()
    const next = session && session.serverId === 'local' ? session.directory : undefined
    const ticket = ++lookup
    if (directory !== next) {
      directory = next
      launchable = []
      openLog = undefined
      changed.Fire()
    }
    if (!directory) return
    let supported = []
    try {
      const { text } = await Workspace.ReadFileAsync(`${directory}/package.json`)
      const manifest = JSON.parse(text)
      if (manifest.name === 'nesso') {
        supported = Object.keys(modes).filter(
          (mode) =>
            typeof manifest.scripts?.[modes[mode][1]] === 'string' &&
            (mode !== 'desktop' || typeof manifest.scripts.dev === 'string'),
        )
      }
    } catch {
      // Other checkouts may have no package manifest.
    }
    if (ticket !== lookup) return
    launchable = supported
    changed.Fire()
  }

  async function open(url, session) {
    if (session?.serverId === 'local' && Browser.Available()) {
      try {
        if (await Browser.OpenAsync({ url, sessionId: session.id })) return
      } catch {
        // The pane can be unavailable while a session or the browser engine closes.
      }
    }
    System.OpenExternal(url)
  }

  function request(method, input, session) {
    const id = System.RandomId()
    if (live.Get()?.request(id, method, input) && session) pending.set(id, session)
  }

  function previewActions(target, mode, run, session) {
    const [label] = modes[mode]
    const browser = browserModes.includes(mode)
    if (!run) {
      return [
        button(
          'Start',
          () => {
            Dialog.Close()
            request('start', { directory: target, mode }, browser ? session : undefined)
          },
          { label: `Start ${label} preview` },
        ),
      ]
    }
    if (run.stopping) return []
    const actions = []
    if (run.ready && browser) {
      const local = session?.serverId === 'local'
      actions.push(
        button(
          'Open',
          () => {
            Dialog.Close()
            return open(run.url, session)
          },
          { variant: 'primary', label: `Open ${label} preview` },
        ),
      )
      if (local)
        actions.push(
          button(
            'External',
            () => {
              Dialog.Close()
              System.OpenExternal(run.url)
            },
            { variant: 'ghost', label: `Open ${label} in external browser` },
          ),
        )
    }
    actions.push(
      button('Stop', () => request('stop', { directory: target, mode }), {
        variant: 'ghost',
        label: `Stop ${label} preview`,
      }),
    )
    return actions
  }

  function previewRow(target, mode, run, session) {
    const [label, , hint] = modes[mode]
    let detail = description(hint)
    if (run?.stopping) {
      detail = description('Stopping…', 'status-info')
    } else if (run?.ready) {
      const port = run.url.match(/:(\d+)\/$/)?.[1]
      detail = description(port ? `Running · Port ${port}` : 'Running', 'status-success')
    } else if (run) {
      detail = description('Starting…', 'status-info')
    }
    return between(
      [
        ui.col({ gap: 2, grow: 1, shrink: true, minW: 0 }, [title(label), detail]),
        ui.row({ gap: 4 }, previewActions(target, mode, run, session)),
      ],
      { key: mode, py: 5 },
    )
  }

  function development(servers, session) {
    const directories = new Set(launchable.length ? [directory] : [])
    for (const run of servers) directories.add(run.directory)
    const groups = [...directories].map((target) => {
      const current = target === directory
      const rows = []
      for (const mode of Object.keys(modes)) {
        const run = servers.find((item) => item.directory === target && item.mode === mode)
        if (run || (current && launchable.includes(mode)))
          rows.push(previewRow(target, mode, run, session))
      }
      return ui.col({ ...card, key: target }, [
        between(
          [
            ui.text(folderName(target), {
              size: 12,
              weight: 'medium',
              truncate: true,
              help: target,
            }),
            ui.badge({ text: current ? 'Current checkout' : 'Other checkout' }),
          ],
          { pb: 6 },
        ),
        ui.divider(),
        ...rows,
      ])
    })
    const active = servers.filter((run) => !run.stopping)
    const heading = [title('Previews')]
    if (active.length > 1)
      heading.push(
        button(
          'Stop all',
          () => {
            for (const { directory, mode } of active) request('stop', { directory, mode })
          },
          { variant: 'danger', label: 'Stop all previews' },
        ),
      )
    return ui.col({ gap: 8 }, [
      between(heading),
      ...(groups.length
        ? groups
        : [description('Open a local Nesso checkout to start a preview.')]),
    ])
  }

  function checkRow(script, name, result, run, running) {
    const [status, color] = checkStatuses[result?.status || 'idle']
    const detail = result?.stale
      ? description(`${status} · Outdated`, 'status-warning')
      : description(status, color)
    const output = result?.output
    const expanded = openLog === script
    const actions = []
    if (output)
      actions.push(
        button(
          expanded ? 'Hide log' : 'Show log',
          () => {
            openLog = expanded ? undefined : script
            changed.Fire()
          },
          {
            variant: 'ghost',
            pressed: expanded,
            label: `${expanded ? 'Hide' : 'Show'} ${name} log`,
          },
        ),
      )
    actions.push(
      button('Run', () => run([script]), {
        variant: 'ghost',
        label: `Run ${name}`,
        disabled: running,
      }),
    )
    const rows = [
      between([
        ui.text(name, { size: 12, weight: 'medium', help: `pnpm ${script}` }),
        ui.row({ gap: 8, align: 'center' }, [detail, ...actions]),
      ]),
    ]
    if (expanded && output)
      rows.push(
        ui.col({ w: 'full', maxH: 144, scrollY: true, pad: 8, radius: 6, fill: 'bg-base' }, [
          ui.text(output, { mono: true, selectable: true, size: 11, wrap: true }),
        ]),
      )
    return ui.col({ key: script, gap: 6, py: 5 }, rows)
  }

  function checkSection(entry) {
    const target = directory
    const running = Boolean(entry?.running)
    const run = (scripts) => request('check', { directory: target, scripts })
    return ui.col({ gap: 8 }, [
      between([
        title('Checks'),
        button('Run all', () => run(Object.keys(checks)), {
          variant: 'primary',
          loading: running,
          label: 'Run all checks',
        }),
      ]),
      ui.col(
        card,
        Object.entries(checks).map(([script, name]) =>
          checkRow(
            script,
            name,
            entry?.results.find((item) => item.script === script),
            run,
            running,
          ),
        ),
      ),
    ])
  }

  ctx.AddDialog({
    id: 'dev',
    title: 'Nesso',
    render: (view) =>
      view.Memo('nesso', `${changed.Version()}:${live.Generation()}`, () => {
        const state = live.Get()
        const sections = [development(state?.servers || [], Sessions.Routed())]
        if (launchable.length)
          sections.push(checkSection(state?.checks.find((entry) => entry.directory === directory)))
        return ui.col({ w: 'full' }, [
          ui.dialogHeader({ title: 'Nesso', description: 'Development previews and checks' }),
          ui.col({ gap: 16, px: 16, pb: 16, w: 'full' }, sections),
        ])
      }),
  })

  const pill = ctx.AddTitlebarItem({
    id: 'dev',
    show: () => {
      const count = live.Get()?.servers.length || 0
      if (count || launchable.length)
        return {
          label: count ? `Nesso (${count})` : 'Nesso',
          title: 'Nesso',
          icon: 'nesso',
          pressed: count > 0,
        }
    },
    run: () => Dialog.Open('dev'),
  })

  live.Changed.Connect(() => {
    pill.Refresh()
    for (const { id, url } of live.Get()?.completedStarts || []) {
      const session = pending.get(id)
      if (!session) continue
      pending.delete(id)
      if (url) task.spawn(() => open(url, session))
    }
  })
  Sessions.RoutedChanged.Connect(refreshModes)
  Workspace.FileChanged.Connect((path) => {
    if (directory && (path === 'package.json' || path === `${directory}/package.json`))
      return refreshModes()
  })
  task.spawn(refreshModes)
})

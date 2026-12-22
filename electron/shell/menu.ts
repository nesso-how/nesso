import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  shell,
  type MenuItemConstructorOptions,
  type WebContents,
} from 'electron'
import type { TrustedRequest } from '../ipc.ts'
import { ElectronError } from '../errors.ts'
import { logError } from '../logs.ts'
import { canvasTabKeys, eventShortcut, shortcutDefaults } from '@nesso-how/core'
import { menuShortcuts, menuState, type MenuCommand, type MenuState } from '../../shared/menu.ts'
import { isAllowedExternalLink } from '../../shared/link-policy.ts'
import en from './menu-locales/en.json' with { type: 'json' }
import es from './menu-locales/es.json' with { type: 'json' }
import it from './menu-locales/it.json' with { type: 'json' }
import ptBR from './menu-locales/pt-BR.json' with { type: 'json' }
import zhCN from './menu-locales/zh-CN.json' with { type: 'json' }

function openLink(url: string) {
  if (!isAllowedExternalLink(url)) return
  void shell
    .openExternal(url)
    .catch((error: unknown) =>
      logError(
        new ElectronError([
          { path: 'menu.link', message: error instanceof Error ? error.message : String(error) },
        ]),
      ),
    )
}

const empty: MenuState = {
  locale: 'en',
  shortcuts: {},
  recording: false,
  enabled: {
    undo: false,
    redo: false,
    selectAll: false,
    settings: false,
    shortcuts: false,
    about: false,
    whatsNew: false,
    checkUpdates: false,
  },
}
let state = empty

const acceleratorKeys: Record<string, string> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
}

function createMenuTemplate(dev: boolean): MenuItemConstructorOptions[] {
  const mac = process.platform === 'darwin'
  const t = { en, es, it, 'pt-BR': ptBR, 'zh-CN': zhCN }[state.locale]
  const command = (id: MenuCommand): MenuItemConstructorOptions => {
    const action = menuShortcuts.find((action) => action === id)
    const shortcut = action && (state.shortcuts[action] ?? shortcutDefaults(mac)[action].keys[0])
    return {
      id,
      label: t[id],
      enabled: state.enabled[id],
      accelerator: shortcut
        ?.split('+')
        .map((key) => acceleratorKeys[key] ?? key)
        .join('+'),
      click: (_item, window) => {
        if (window instanceof BrowserWindow) window.webContents.send('menu:command', id)
      },
    }
  }
  const settings = command('settings')
  const about = command('about')
  const checkUpdates = command('checkUpdates')
  return [
    ...(mac
      ? [
          {
            label: 'Nesso',
            submenu: [
              about,
              checkUpdates,
              { type: 'separator' },
              settings,
              { type: 'separator' },
              { role: 'services', label: t.services },
              { type: 'separator' },
              { role: 'hide', label: t.hide },
              { role: 'hideOthers', label: t.hideOthers },
              { role: 'unhide', label: t.unhide },
              { type: 'separator' },
              { role: 'quit', label: t.quit },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: t.file,
      submenu: [
        ...(!mac ? [settings, { type: 'separator' } as const] : []),
        { role: 'close', label: t.close },
        ...(!mac ? [{ role: 'quit', label: t.quit } as const] : []),
      ],
    },
    {
      label: t.edit,
      submenu: [
        command('undo'),
        command('redo'),
        { type: 'separator' },
        { role: 'cut', label: t.cut },
        { role: 'copy', label: t.copy },
        { role: 'paste', label: t.paste },
        { type: 'separator' },
        command('selectAll'),
      ],
    },
    {
      label: t.view,
      submenu: [
        { role: 'zoomIn', label: t.zoomIn },
        {
          role: 'zoomIn',
          label: t.zoomIn,
          accelerator: 'CmdOrCtrl+=',
          visible: false,
        },
        { role: 'zoomOut', label: t.zoomOut },
        { role: 'resetZoom', label: t.actualSize },
        { type: 'separator' },
        { role: 'togglefullscreen', label: t.fullscreen },
        ...(dev
          ? [
              { type: 'separator' } as const,
              { role: 'reload', label: t.reload } as const,
              { role: 'toggleDevTools', label: t.devTools } as const,
            ]
          : []),
      ],
    },
    {
      role: 'windowMenu',
      label: t.window,
      submenu: [
        { role: 'minimize', label: t.minimize },
        ...(mac
          ? [
              { role: 'zoom', label: t.zoom } as const,
              { type: 'separator' } as const,
              { role: 'front', label: t.front } as const,
            ]
          : []),
      ],
    },
    {
      role: 'help',
      label: t.help,
      submenu: [
        command('whatsNew'),
        command('shortcuts'),
        {
          label: t.documentation,
          click: () => openLink('https://github.com/nesso-how/nesso#readme'),
        },
        {
          label: t.reportIssue,
          click: () => openLink('https://github.com/nesso-how/nesso/issues/new/choose'),
        },
        {
          label: t.openLogs,
          click: () =>
            void shell.openPath(app.getPath('logs')).then((message) => {
              if (message)
                logError(new ElectronError([{ path: 'menu.logs', message: 'Could not open logs' }]))
            }),
        },
        ...(!mac ? [{ type: 'separator' } as const, checkUpdates, about] : []),
      ],
    },
  ]
}

export function connectTabShortcuts(contents: WebContents) {
  const mac = process.platform === 'darwin'
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || state.recording) return
    const shortcut = eventShortcut({
      key: input.key,
      code: input.code,
      ctrlKey: input.control,
      altKey: input.alt,
      shiftKey: input.shift,
      metaKey: input.meta,
    })
    const index = shortcut ? canvasTabKeys(state.shortcuts, mac).indexOf(shortcut) : -1
    if (index < 0) return
    event.preventDefault()
    if (!input.isAutoRepeat) contents.send('menu:tab', index)
  })
}

export function connectMenu(trusted: TrustedRequest, dev: boolean) {
  const install = () => Menu.setApplicationMenu(Menu.buildFromTemplate(createMenuTemplate(dev)))
  install()
  ipcMain.on('menu:state', (event, input: unknown) => {
    if (!trusted(event)) return
    const parsed = menuState.safeParse(input)
    if (!parsed.success) return
    event.sender.setIgnoreMenuShortcuts(parsed.data.recording)
    const rebuild =
      state.locale !== parsed.data.locale ||
      JSON.stringify(state.shortcuts) !== JSON.stringify(parsed.data.shortcuts)
    state = parsed.data
    if (rebuild) return install()
    const menu = Menu.getApplicationMenu()
    for (const [id, enabled] of Object.entries(state.enabled)) {
      const item = menu?.getMenuItemById(id)
      if (item) item.enabled = enabled
    }
  })
  ipcMain.on('menu:edit', (event, command: unknown) => {
    if (trusted(event) && (command === 'undo' || command === 'redo' || command === 'selectAll'))
      event.sender[command]()
  })
  app.on('window-all-closed', () => {
    state = { ...empty, locale: state.locale, shortcuts: state.shortcuts }
    install()
  })
}

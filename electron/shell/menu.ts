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
import { menuState, type MenuCommand, type MenuState } from '../../shared/menu.ts'
import { eventChord } from '../../shared/shortcut-keys.ts'
import { isAllowedExternalLink } from '../../shared/link-policy.ts'
import en from './menu-locales/en.json' with { type: 'json' }
import it from './menu-locales/it.json' with { type: 'json' }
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

function createMenuTemplate(state: MenuState, dev: boolean): MenuItemConstructorOptions[] {
  const mac = process.platform === 'darwin'
  const t = { en, it, 'zh-CN': zhCN }[state.locale]
  const command = (id: MenuCommand, accelerator?: string): MenuItemConstructorOptions => ({
    id,
    label: t[id],
    enabled: state.enabled[id],
    accelerator,
    click: (_item, window) => {
      if (window instanceof BrowserWindow) window.webContents.send('menu:command', id)
    },
  })
  function accelerator(action: string, fallback?: string) {
    const chord = state.bindings?.[action]
    if (!chord) return fallback
    return chord
      .split(' + ')
      .map((key) =>
        key === 'Meta'
          ? mac
            ? 'Command'
            : 'Super'
          : key === '+'
            ? 'Plus'
            : key === 'Esc'
              ? 'Escape'
              : key,
      )
      .join('+')
  }
  const settings = command('settings', accelerator('settings', 'CmdOrCtrl+,'))
  const about = command('about')
  return [
    ...(mac
      ? [
          {
            label: 'Nesso',
            submenu: [
              about,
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
        command('undo', accelerator('shortcutUndo', 'CmdOrCtrl+Z')),
        command('redo', accelerator('shortcutRedo', mac ? 'Cmd+Shift+Z' : 'Ctrl+Y')),
        { type: 'separator' },
        {
          role: 'cut',
          ...(state.bindings?.shortcutCut ? { accelerator: accelerator('shortcutCut') } : {}),
          label: t.cut,
        },
        {
          role: 'copy',
          ...(state.bindings?.shortcutCopy ? { accelerator: accelerator('shortcutCopy') } : {}),
          label: t.copy,
        },
        {
          role: 'paste',
          ...(state.bindings?.shortcutPaste ? { accelerator: accelerator('shortcutPaste') } : {}),
          label: t.paste,
        },
        { type: 'separator' },
        command('selectAll', accelerator('shortcutSelectAll', 'CmdOrCtrl+A')),
      ],
    },
    {
      label: t.view,
      submenu: [
        {
          role: 'zoomIn',
          ...(state.bindings?.shortcutZoomIn ? { accelerator: accelerator('shortcutZoomIn') } : {}),
          label: t.zoomIn,
        },
        {
          role: 'zoomIn',
          label: t.zoomIn,
          accelerator: state.bindings?.shortcutZoomIn
            ? accelerator('shortcutZoomIn')
            : 'CmdOrCtrl+=',
          visible: false,
        },
        {
          role: 'zoomOut',
          ...(state.bindings?.shortcutZoomOut
            ? { accelerator: accelerator('shortcutZoomOut') }
            : {}),
          label: t.zoomOut,
        },
        {
          role: 'resetZoom',
          ...(state.bindings?.shortcutActualSize
            ? { accelerator: accelerator('shortcutActualSize') }
            : {}),
          label: t.actualSize,
        },
        { type: 'separator' },
        {
          role: 'togglefullscreen',
          ...(state.bindings?.shortcutFullscreen
            ? { accelerator: accelerator('shortcutFullscreen') }
            : {}),
          label: t.fullscreen,
        },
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
        ...(!mac ? [{ type: 'separator' } as const, about] : []),
      ],
    },
  ]
}

const perWindow = new WeakMap<WebContents, MenuState>()

export function connectTabShortcuts(contents: WebContents) {
  const mac = process.platform === 'darwin'
  contents.on('before-input-event', (event, input) => {
    const state = perWindow.get(contents)
    if (input.type !== 'keyDown' || state?.recording) return
    const chord = eventChord({
      key: input.key,
      code: input.code,
      ctrlKey: input.control,
      altKey: input.alt,
      shiftKey: input.shift,
      metaKey: input.meta,
      isComposing: input.isComposing,
    })
    for (let digit = 1; digit <= 9; digit++) {
      if ((state?.bindings?.['tab' + digit] ?? (mac ? 'Meta' : 'Ctrl') + ' + ' + digit) !== chord)
        continue
      event.preventDefault()
      if (!input.isAutoRepeat) contents.send('menu:tab', digit - 1)
      return
    }
  })
}

export function connectMenu(trusted: TrustedRequest, dev: boolean) {
  const empty: MenuState = {
    locale: 'en',
    enabled: {
      undo: false,
      redo: false,
      selectAll: false,
      settings: false,
      shortcuts: false,
      about: false,
      whatsNew: false,
    },
  }
  let state = empty
  const install = () =>
    Menu.setApplicationMenu(Menu.buildFromTemplate(createMenuTemplate(state, dev)))
  install()
  ipcMain.on('menu:state', (event, input: unknown) => {
    if (!trusted(event)) return
    const parsed = menuState.safeParse(input)
    if (!parsed.success) return
    perWindow.set(event.sender, parsed.data)
    event.sender.setIgnoreMenuShortcuts(!!parsed.data.recording)
    const changedLocale =
      state.locale !== parsed.data.locale ||
      JSON.stringify(state.bindings) !== JSON.stringify(parsed.data.bindings)
    state = parsed.data
    if (changedLocale) return install()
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
    state = { ...empty, locale: state.locale }
    install()
  })
}

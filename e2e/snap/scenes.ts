import { createTranslator, type Locale } from '@nesso-how/i18n'
import { aiProviders } from '@nesso-how/ai/providers'
import reviewPackage from '../../plugins/review/package.json' with { type: 'json' }
import { messages as reviewMessages } from '../../plugins/review/src/i18n.ts'
import { createSeedDocument } from '../../src/data/seed.ts'
import en from '../../src/i18n/en.json' with { type: 'json' }
import it from '../../src/i18n/it.json' with { type: 'json' }
import zhCN from '../../src/i18n/zh-CN.json' with { type: 'json' }
import type { HostOperation, HostState } from '../../src/store/types.ts'
import type { PersistenceSection } from '../../shared/persistence.ts'
import type { FixtureSettings } from '../helpers.ts'
import type { Platform } from '../shell.ts'
import type { Step } from './steps.ts'

export type Labels = ReturnType<typeof labels>
export type Scene = {
  readonly platforms?: readonly Platform[]
  readonly fixture?: (state: HostState) => readonly HostOperation[]
  readonly records?: Partial<Record<PersistenceSection, unknown>>
  readonly examplePlugin?: true
  readonly blockedAsset?: string
  readonly startupRecovery?: true
  readonly settings?: FixtureSettings
  readonly updater?: 'ready' | 'checking' | 'error'
  readonly steps?: (labels: Labels, compact: boolean) => readonly Step[]
  readonly compact?: false
}

const translate = createTranslator(en, { it, 'zh-CN': zhCN })
const exampleConnection = 'Example connection'

export function labels(lang: Locale) {
  const t = translate(lang)
  const { graph, workspace } = createSeedDocument(lang)
  const coffee = workspace.maps.find(({ id }) => id === 'coffee')!
  const name = ({ i18n }: { i18n: { metadata: { name: Partial<Record<Locale, string>> } } }) =>
    i18n.metadata.name[lang] ?? i18n.metadata.name.en!
  const review = name(reviewPackage)
  return {
    coffeeMap: `${coffee.name} ${t('conceptCount', { count: coffee.members.length })}`,
    graph: `${t('completeGraph')} ${t('conceptCount', { count: graph.concepts.length })}`,
    coffee: graph.concepts.find(({ id }) => id === 'urn:nesso:example:coffee')!.label,
    mapActions: t('actionsFor', { name: coffee.name }),
    details: t('details'),
    quiz: 'Concept Quiz',
    reviewTab: `${review}, ${t('actionBadgeCount', { count: coffee.members.length })}`,
    unavailableReview: `${review} ${reviewPackage.name}@${reviewPackage.version} ${t('pluginOriginBuiltIn')} ${t('pluginUnavailable')}`,
    pluginUnavailableDescription: t('pluginUnavailableDescription'),
    start: reviewMessages[lang].start,
    settings: t('settings'),
    plugins: t('plugins'),
    shortcuts: t('shortcuts'),
    about: t('about'),
    ai: t('ai'),
    aiConnection: t('aiActiveConnection', { name: exampleConnection }),
    mcpStart: t('mcpStart'),
    updateAction: t('updateActionLabel'),
    updateCheck: t('updateCheck'),
    updateChecking: t('updateChecking'),
    updateRetry: t('updateRetry'),
  }
}

const click = (role: string, name: string): Step => ({ kind: 'click', role, name })
const wait = (role: string, name: string): Step => ({ kind: 'wait', role, name })
const openCoffee = (labels: Labels, compact: boolean) =>
  compact ? [click('button', labels.coffeeMap)] : []
const openMenuItem = (labels: Labels, name: string) => [
  click('button', labels.coffeeMap),
  click('button', labels.mapActions),
  click('menuitem', name),
]
const openPanel = (panel: 'quiz') => (labels: Labels, compact: boolean) =>
  compact ? openMenuItem(labels, labels[panel]) : [click('tab', labels[panel])]
const seen: HostOperation = { kind: 'preferences.intro-seen' }
const openAbout = (labels: Labels) => [
  click('button', labels.settings),
  click('button', labels.about),
]
const desktopSettings = { platforms: ['desktop'], compact: false, fixture: () => [seen] } as const
const notes = `# Why coffee keeps me awake

Caffeine blocks **adenosine**, the signal that builds *sleep pressure* during the day.

- Half-life of about five hours
- Effects vary with [genetics](https://en.wikipedia.org/wiki/CYP1A2)
- [x] Stop coffee after 2 pm
- [ ] Track sleep for a week

| Dose | Effect |
| ---- | ------ |
| 50 mg | Alert |
| 400 mg | Upper daily limit |

\`\`\`text
cut-off = bedtime - 8 h
\`\`\`
`

export const scenes: Record<string, Scene> = {
  intro: {},
  map: { fixture: () => [seen], steps: openCoffee },
  'plugin-tab-menu': {
    compact: false,
    fixture: () => [seen],
    steps: (labels) => [
      { kind: 'click', role: 'tab', name: labels.reviewTab, button: 'right' },
      wait('menuitem', labels.details),
    ],
  },
  graph: {
    fixture: () => [seen, { kind: 'map.activate', id: null }],
    steps: (labels, compact) => (compact ? [click('button', labels.graph)] : []),
  },
  'map-groups': {
    fixture: () => [
      seen,
      { kind: 'map-group.create', id: 'urn:nesso:snap:study', name: 'Study' },
      { kind: 'map-group.create', id: 'urn:nesso:snap:archive', name: 'Archive' },
      { kind: 'map.group', id: 'energy', groupId: 'urn:nesso:snap:study' },
      { kind: 'map.group', id: 'rest', groupId: 'urn:nesso:snap:archive' },
      { kind: 'map-group.setOpen', id: 'urn:nesso:snap:archive', open: false },
      { kind: 'map.pin', id: 'coffee', pinned: true },
    ],
  },
  concept: {
    fixture: () => [seen],
    steps: (labels, compact) => [...openCoffee(labels, compact), click('group', labels.coffee)],
  },
  notes: {
    fixture: ({ workspace }) => [
      seen,
      { kind: 'map.notes', id: workspace.activeMapId!, value: notes },
    ],
    steps: (labels, compact) => (compact ? openMenuItem(labels, labels.details) : []),
  },
  'plugin-panel': {
    platforms: ['desktop'],
    fixture: () => [seen],
    examplePlugin: true,
    steps: openPanel('quiz'),
  },
  'plugin-unavailable': {
    ...desktopSettings,
    blockedAsset: '/preinstalled/review/index.js',
    steps: (labels) => [
      click('button', labels.settings),
      click('button', labels.plugins),
      click('button', labels.unavailableReview),
      wait('StaticText', labels.pluginUnavailableDescription),
    ],
  },
  review: {
    fixture: () => [seen],
    steps: (labels, compact) => [
      ...(compact ? openMenuItem(labels, labels.reviewTab) : [click('tab', labels.reviewTab)]),
      click('button', labels.start),
    ],
  },
  settings: {
    fixture: () => [seen],
    steps: (labels) => [click('button', labels.settings)],
    compact: false,
  },
  shortcuts: {
    fixture: () => [
      seen,
      { kind: 'preferences.shortcut', action: 'search', value: 'Alt+K' },
      { kind: 'preferences.shortcut', action: 'mapFitView', value: 'Shift+F' },
    ],
    steps: (labels) => [click('button', labels.settings), click('button', labels.shortcuts)],
    compact: false,
  },
  mcp: {
    ...desktopSettings,
    settings: {
      ai: {
        accounts: [],
        activeId: 'example',
        connections: [
          {
            id: 'example',
            name: exampleConnection,
            endpoint: aiProviders.openai.endpoint,
            provider: 'openai',
            model: 'gpt-5.4-mini',
            hasKey: true,
          },
        ],
      },
      mcp: {
        url: 'http://127.0.0.1:3210/mcp',
        token: 'example-token',
        running: false,
        changing: false,
        configFiles: { codex: '~/.codex/config.toml' },
      },
    },
    steps: (labels) => [
      click('button', labels.settings),
      click('button', labels.ai),
      wait('radio', labels.aiConnection),
      wait('button', labels.mcpStart),
    ],
  },
  about: {
    ...desktopSettings,
    steps: openAbout,
  },
  'update-ready': {
    ...desktopSettings,
    updater: 'ready',
    steps: (labels) => [wait('button', labels.updateAction)],
  },
  'update-checking': {
    ...desktopSettings,
    updater: 'checking',
    steps: (labels) => [
      ...openAbout(labels),
      click('button', labels.updateCheck),
      wait('button', labels.updateChecking),
    ],
  },
  'update-error': {
    ...desktopSettings,
    updater: 'error',
    steps: (labels) => [
      ...openAbout(labels),
      click('button', labels.updateCheck),
      wait('button', labels.updateRetry),
    ],
  },
  'storage-error': { fixture: () => [seen], records: { 'plugin-storage': 'unreadable' } },
  'startup-recovery': {
    blockedAsset: '/preinstalled/kernel-theme/definition.json',
    startupRecovery: true,
  },
}

import { createTranslator, type Locale } from '@nesso-how/i18n'
import reviewPackage from '../../plugins/review/package.json' with { type: 'json' }
import { messages as reviewMessages } from '../../plugins/review/src/i18n.ts'
import { createSeedDocument } from '../../src/data/seed.ts'
import en from '../../src/i18n/en.json' with { type: 'json' }
import es from '../../src/i18n/es.json' with { type: 'json' }
import it from '../../src/i18n/it.json' with { type: 'json' }
import ptBR from '../../src/i18n/pt-BR.json' with { type: 'json' }
import zhCN from '../../src/i18n/zh-CN.json' with { type: 'json' }
import type { HostOperation, HostState } from '../../src/store/types.ts'
import type { PersistenceSection } from '../../shared/persistence.ts'
import type { FixtureSettings } from '../helpers.ts'
import type { Platform } from '../shell.ts'
import type { Step } from './steps.ts'

export type Labels = ReturnType<typeof labels>
export type Scene = {
  readonly platforms?: readonly Platform[]
  readonly path?: string
  readonly fixture?: (state: HostState) => readonly HostOperation[]
  readonly records?: Partial<Record<PersistenceSection, unknown>>
  readonly examplePlugin?: true
  readonly blockedAsset?: string
  readonly startupRecovery?: true
  readonly settings?: FixtureSettings
  readonly updater?: 'ready' | 'checking' | 'error'
  // A sync folder where another computer left a copy of this concept's note. A recovered one
  // last synced another document, so the local one goes to a backup.
  readonly sync?: { readonly concept: string; readonly copy: string; readonly recovered?: true }
  readonly steps?: (labels: Labels, compact: boolean) => readonly Step[]
  readonly compact?: false
}

const translate = createTranslator(en, { es, it, 'pt-BR': ptBR, 'zh-CN': zhCN })

export function labels(lang: Locale) {
  const t = translate(lang)
  const { graph, workspace } = createSeedDocument(lang)
  const coffee = workspace.maps.find(({ id }) => id === 'coffee')!
  const rest = workspace.maps.find(({ id }) => id === 'rest')!
  const filterRow = (map: typeof coffee) => `${map.name}, ${t('conceptCount', { count: 5 })}`
  const review = reviewPackage.nesso.panels[0].label
  return {
    coffeeMap: `${coffee.name} ${t('conceptCount', { count: coffee.members.length })}`,
    coffeeFilter: filterRow(coffee),
    restFilter: filterRow(rest),
    asyncMap: `Async ${t('conceptCount', { count: 4 })}`,
    graph: `${t('completeGraph')} ${t('conceptCount', { count: graph.concepts.length })}`,
    coffee: graph.concepts.find(({ id }) => id === 'urn:nesso:example:coffee')!.label,
    sleep: graph.concepts.find(({ id }) => id === 'urn:nesso:example:sleep')!.label,
    searchPlaceholder: t('searchPlaceholder'),
    mapActions: t('actionsFor', { name: coffee.name }),
    details: t('details'),
    quiz: 'Concept Quiz',
    quizShowConcept: 'Show concept',
    reviewTab: review[lang] ?? review.en,
    pluginPanelFailed: t('pluginPanelFailed'),
    start: reviewMessages[lang].start,
    settings: t('settings'),
    data: t('data'),
    syncManage: t('syncManage'),
    storageOpen: t('storageOpen'),
    syncReview: t('syncReview'),
    plugins: t('plugins'),
    shortcuts: t('shortcuts'),
    about: t('about'),
    ai: t('ai'),
    mcpStart: t('mcpStart'),
    mcpApplied: t('mcpApplied'),
    mcpApply: t('aiApply'),
    mcpShowAll: t('aiShowAllChanges'),
    mcpShowSummary: t('aiShowSummary'),
    mcpGroupAdded: t('aiChangeNames', {
      summary: t('aiGroupsAdded', { count: 1 }),
      names: 'Research',
    }),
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
const seen: HostOperation = { kind: 'preferences.intro-seen' }
const openAbout = (labels: Labels) => [
  click('button', labels.settings),
  click('button', labels.about),
]
const desktopSettings = { platforms: ['desktop'], compact: false, fixture: () => [seen] } as const
const mcpUndo: Scene = {
  ...desktopSettings,
  settings: {
    mcpTools: [
      {
        type: 'tool',
        id: 'add',
        name: 'edit',
        input: {
          operations: [
            { kind: 'concept.add', id: 'urn:nesso:snap:ai', position: { x: 190, y: 115 } },
            { kind: 'concept.label', id: 'urn:nesso:snap:ai', value: 'AI' },
          ],
        },
      },
      {
        type: 'tool',
        id: 'link',
        name: 'edit',
        input: {
          operations: [
            {
              kind: 'relation.connect',
              source: 'urn:nesso:example:coffee',
              target: 'urn:nesso:snap:ai',
            },
          ],
        },
      },
    ],
  },
  steps: (labels) => [wait('heading', labels.mcpApplied)],
}
const mcpApprovalSettings: FixtureSettings = {
  mcpTools: [
    {
      type: 'tool',
      id: 'edit',
      name: 'edit',
      input: {
        operations: [
          ...[
            ['water', 'H₂O'],
            ['tea', 'Tea'],
            ['milk', 'Milk'],
            ['cocoa', 'Cocoa'],
            ['matcha', 'Matcha'],
            ['decaf', 'Decaf'],
            ['chicory', 'Chicory'],
          ].flatMap(([key, value]) => [
            { kind: 'concept.add', id: `urn:nesso:snap:${key}` },
            { kind: 'concept.label', id: `urn:nesso:snap:${key}`, value },
          ]),
          { kind: 'concept.label', id: 'urn:nesso:example:coffee', value: 'Espresso' },
          {
            kind: 'relation.connect',
            source: 'urn:nesso:example:coffee',
            target: 'urn:nesso:snap:water',
          },
          { kind: 'map.pin', id: 'coffee', pinned: true },
          { kind: 'map-group.create', id: 'urn:nesso:snap:research', name: 'Research' },
        ],
      },
    },
  ],
}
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
  'missing-map-link': {
    platforms: ['static-web'],
    path: '/maps/missing',
  },
  'missing-plugin-link': {
    platforms: ['static-web'],
    path: '/settings/plugins/@example/missing',
  },
  'plugin-detail-link': {
    platforms: ['static-web'],
    path: '/settings/plugins/@nesso-how/review',
  },
  graph: {
    fixture: () => [seen, { kind: 'map.activate', id: null }],
    steps: (labels, compact) => (compact ? [click('button', labels.graph)] : []),
  },
  'graph-relation-labels': {
    compact: false,
    fixture: () => [
      seen,
      { kind: 'map.activate', id: null },
      {
        kind: 'graph-filter.set',
        terms: [
          { kind: 'map', id: 'coffee', exclude: false },
          { kind: 'map', id: 'rest', exclude: false },
        ],
      },
      { kind: 'preferences.shortcut', action: 'search', value: 'Alt+K' },
    ],
    steps: (labels) => [
      { kind: 'press', key: 'Alt+K' },
      wait('combobox', labels.searchPlaceholder),
      { kind: 'type', text: labels.sleep },
      click('option', labels.sleep),
    ],
  },
  'graph-review-link': {
    platforms: ['static-web'],
    path: '/graph?panel=review',
    steps: (labels) => [wait('button', labels.start)],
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
  'graph-filter': {
    compact: false,
    fixture: () => {
      const id = (name: string) => `urn:nesso:example:${name.toLowerCase()}`
      const concepts = [
        ['Caffeine', 'coffee'],
        ['Espresso', 'coffee'],
        ['Tea', 'coffee'],
        ['Melatonin', 'rest'],
        ['Bedtime', 'rest'],
        ['Exercise', null],
        ['Water', null],
      ] as const
      return [
        seen,
        { kind: 'map-group.create', id: 'urn:nesso:snap:study', name: 'Study' },
        { kind: 'map.remove', id: 'energy' },
        { kind: 'map.group', id: 'coffee', groupId: 'urn:nesso:snap:study' },
        { kind: 'map.membership', mapId: 'coffee', conceptId: id('Sleep'), included: false },
        { kind: 'map.membership', mapId: 'coffee', conceptId: id('Focus'), included: false },
        { kind: 'map.activate', id: null },
        ...concepts.flatMap(([label, mapId]): HostOperation[] => [
          { kind: 'selection.set', value: [] },
          { kind: 'concept.add', id: id(label), position: { x: 0, y: 0 } },
          { kind: 'concept.label', id: id(label), value: label },
          ...(mapId
            ? [{ kind: 'map.membership' as const, mapId, conceptId: id(label), included: true }]
            : []),
        ]),
        ...[
          ['Espresso', 'Caffeine'],
          ['Caffeine', 'Energy'],
          ['Caffeine', 'Sleep'],
          ['Tea', 'Sleep'],
          ['Melatonin', 'Sleep'],
          ['Exercise', 'Energy'],
        ].map(([source, target]): HostOperation => ({
          kind: 'relation.connect',
          source: id(source),
          target: id(target),
        })),
        { kind: 'selection.set', value: [] },
      ]
    },
    steps: (labels) => [click('button', labels.coffeeFilter), click('button', labels.restFilter)],
  },
  'relation-group': {
    fixture: () => {
      const id = (name: string) => `urn:nesso:snap:${name}`
      const concepts = [
        ['poll', 'poll()', 0, 30],
        ['await', 'await', 0, 180],
        ['pending', 'Pending', 260, 0],
        ['ready', 'Ready', 260, 60],
      ] as const
      return [
        seen,
        { kind: 'map.create', id: id('async'), name: 'Async', conceptIds: [] },
        { kind: 'map.activate', id: id('async') },
        ...concepts.flatMap(([name, label, x, y]): HostOperation[] => [
          { kind: 'selection.set', value: [] },
          { kind: 'concept.add', id: id(name), position: { x, y } },
          { kind: 'concept.label', id: id(name), value: label },
        ]),
        ...['pending', 'ready'].map((name): HostOperation => ({
          kind: 'relation.connect',
          source: id('poll'),
          target: id(name),
        })),
        { kind: 'selection.set', value: [] },
      ]
    },
    steps: (labels, compact) => [
      ...(compact ? [click('button', labels.asyncMap)] : []),
      click('button', 'Pending, Ready'),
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
  search: {
    fixture: () => [
      seen,
      { kind: 'preferences.shortcut', action: 'search', value: 'Alt+K' },
      { kind: 'map.notes', id: 'coffee', value: notes },
      {
        kind: 'concept.notes',
        id: 'urn:nesso:example:coffee',
        value: 'Caffeine blocks adenosine.',
      },
    ],
    steps: (labels, compact) => [
      compact ? click('button', labels.searchPlaceholder) : { kind: 'press', key: 'Alt+K' },
      wait('combobox', labels.searchPlaceholder),
      { kind: 'type', text: 'adenosine' },
    ],
  },
  'plugin-panel': {
    platforms: ['desktop'],
    fixture: () => [seen],
    examplePlugin: true,
    steps: (labels, compact) => [
      ...(compact ? openMenuItem(labels, labels.quiz) : [click('tab', labels.quiz)]),
      wait('button', labels.quizShowConcept),
    ],
  },
  'plugin-unavailable': {
    ...desktopSettings,
    blockedAsset: '/preinstalled/review/index.js',
    steps: (labels) => [
      click('tab', labels.reviewTab),
      wait('StaticText', labels.pluginPanelFailed),
    ],
  },
  review: {
    fixture: () => [seen],
    steps: (labels, compact) => [
      ...(compact ? openMenuItem(labels, labels.reviewTab) : [click('tab', labels.reviewTab)]),
      click('button', labels.start),
    ],
  },
  sync: {
    ...desktopSettings,
    sync: {
      concept: 'urn:nesso:example:coffee',
      copy: 'Brew at 92 °C; boiling water makes it bitter.',
    },
    steps: (labels) => [
      click('button', labels.settings),
      click('button', labels.data),
      click('button', labels.syncManage),
    ],
  },
  'sync-conflict': {
    ...desktopSettings,
    sync: {
      concept: 'urn:nesso:example:coffee',
      copy: 'Brew at 92 °C; boiling water makes it bitter.',
    },
    steps: (labels) => [
      click('button', labels.settings),
      click('button', labels.data),
      click('button', labels.syncManage),
      click('button', labels.syncReview),
    ],
  },
  'sync-recovered': {
    ...desktopSettings,
    sync: {
      concept: 'urn:nesso:example:coffee',
      copy: 'Brew at 92 °C; boiling water makes it bitter.',
      recovered: true,
    },
    steps: (labels) => [wait('button', labels.storageOpen)],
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
      mcp: {
        command:
          "/Applications/Nesso.app/Contents/Helpers/bin/nesso-mcp '/Users/me/Library/Application Support/Nesso/mcp.sock'",
        running: false,
        changing: false,
        configFiles: {
          codex: '~/.codex/config.toml',
          opencode: '~/.config/opencode/opencode.jsonc',
        },
      },
    },
    steps: (labels) => [
      click('button', labels.settings),
      click('button', labels.ai),
      wait('button', labels.mcpStart),
    ],
  },
  'mcp-undo': mcpUndo,
  'mcp-undo-settings': {
    ...mcpUndo,
    steps: (labels) => [
      wait('heading', labels.mcpApplied),
      click('button', labels.settings),
      wait('heading', labels.mcpApplied),
    ],
  },
  'mcp-approval': {
    ...desktopSettings,
    settings: mcpApprovalSettings,
    steps: (labels) => [wait('DisclosureTriangle', labels.mcpShowAll)],
  },
  'mcp-undo-expanded': {
    ...desktopSettings,
    settings: mcpApprovalSettings,
    steps: (labels) => [
      click('button', labels.mcpApply),
      wait('heading', labels.mcpApplied),
      click('DisclosureTriangle', labels.mcpShowAll),
      wait('DisclosureTriangle', labels.mcpShowSummary),
      wait('StaticText', labels.mcpGroupAdded),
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

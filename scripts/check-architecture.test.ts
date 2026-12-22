import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  electronMainFindings,
  gitFindings,
  manifestFindings,
  sourceFindings,
  type Finding,
} from './check-architecture.ts'

const rules = (findings: Finding[]) => findings.map(({ at, rule }) => `${at} ${rule}`)

test('sourceFindings allows comments and reports JavaScript, React Flow selectors and compact imports', () => {
  assert.deepEqual(
    rules(
      sourceFindings(
        'electron/probe.ts',
        "/* Keep probes independent of renderer internals. */\nquery('.react-flow') // Legacy selector\n",
      ),
    ),
    ['electron/probe.ts:2 Keep React Flow selectors in packages/concept-map.'],
  )
  assert.deepEqual(rules(sourceFindings('scripts/tool.mjs', 'export {}\n')), [
    'scripts/tool.mjs Write code in TypeScript.',
  ])
  assert.deepEqual(
    rules(
      sourceFindings(
        'src/components/Probe.tsx',
        "import { a } from '@/compact/a'\nexport * from '../compact/b.ts'\nimport('@/components/../compact/c')\n",
      ),
    ),
    [1, 2, 3].map(
      (line) => `src/components/Probe.tsx:${line} Only src/App.tsx loads src/compact, lazily.`,
    ),
  )
  assert.deepEqual(
    rules(
      sourceFindings(
        'src/App.tsx',
        "import a from './compact/a'\nlazy(() => import('@/compact/b'))\n",
      ),
    ),
    ['src/App.tsx:1 Only src/App.tsx loads src/compact, lazily.'],
  )
})

test('electronMainFindings checks runtime imports reachable from Electron main', () => {
  const overlay = '@nesso-how/knowledge-graph/overlay'
  const files: Record<string, string> = {
    'electron/index.ts': "await import('./main.ts')",
    'electron/main.ts': [
      "export * from '../src/store/graph-filter.js'",
      "import type { Probe } from './types.ts'",
    ].join('\n'),
    'electron/types.ts': `import '${overlay}'`,
    'src/store/graph-filter.ts': [
      `import { outlineColors, type GraphOverlay } from '${overlay}'`,
      `import { type GraphOverlay as Inline } from '${overlay}'`,
      `import('${overlay}')`,
      `export * from '${overlay}'`,
      `import type { GraphOverlay as Overlay } from '${overlay}'`,
      `export type { GraphOverlay } from '${overlay}'`,
      "import { createGraph } from '@nesso-how/core'",
    ].join('\n'),
  }
  const findings = electronMainFindings((file) => files[file])
  assert.deepEqual(
    rules(findings),
    [1, 2, 3, 4].map(
      (line) =>
        `src/store/graph-filter.ts:${line} Electron main loads ${overlay} at runtime, but it resolves to TypeScript.`,
    ),
  )
})

test('sync imports stay inside the package boundary, including in type positions', () => {
  const file = 'packages/sync/src/probe.ts'
  const contents = [
    "import './local.ts'",
    "import { z } from 'zod'",
    "export type { WorkspaceMap } from '@nesso-how/core'",
    "import type { GraphSnapshot } from '@nesso-how/core'",
    "import type { Change } from '../../../src/store/delta.ts'",
    "import { createGraph } from '@nesso-how/core'",
    "import { type WorkspaceMap as Inline } from '@nesso-how/core'",
    "export * from 'react'",
    "await import('electron')",
    "type Stat = import('node:fs').Stats",
    "const module = require('node:fs')",
    'const dynamic = await import(name)',
    "import '../test/merge.test.ts'",
  ].join('\n')
  assert.deepEqual(
    rules(sourceFindings(file, contents)),
    [5, 6, 7, 8, 9, 10, 11, 12, 13].map(
      (line) => `${file}:${line} Keep packages/sync transport-independent.`,
    ),
  )
  assert.deepEqual(sourceFindings('packages/sync/test/merge.test.ts', "import 'node:test'"), [])
})

test('manifestFindings checks schema dependencies and release order', () => {
  const files: Record<string, object> = {
    'packages/schema/package.json': {
      dependencies: { zod: '*' },
      peerDependencies: { react: '*' },
    },
    'packages/sync/package.json': {
      private: true,
      dependencies: { '@nesso-how/schema': '*', electron: '*' },
      devDependencies: { '@nesso-how/core': '*' },
    },
    'scripts/release-packages.json': ['packages/example', 'packages/ui'],
    'packages/example/package.json': { name: 'example', devDependencies: { '@nesso-how/ui': '*' } },
    'packages/ui/package.json': { name: '@nesso-how/ui' },
  }
  assert.deepEqual(rules(manifestFindings((file) => JSON.stringify(files[file], null, 2))), [
    'packages/schema/package.json:6 @nesso-how/schema depends at runtime only on zod and @nesso-how/errors.',
    'packages/sync/package.json:5 Limit @nesso-how/sync dependencies to its portable contracts.',
    'scripts/release-packages.json:2 List published packages dependency-first.',
  ])
})

test('gitFindings follows the PR title convention', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/pr-title.yml', import.meta.url),
    'utf8',
  )
  const check = (branch: string, subject: string, includesMain: boolean, fork = false) =>
    gitFindings({ branch, fork, commits: [{ hash: 'abc', subject }], includesMain }, workflow).map(
      ({ rule }) => rule.split(' ')[0],
    )
  assert.deepEqual(check('ci/architecture-checks', 'feat(maps)!: add map groups', true), [])
  assert.deepEqual(check('ci/architecture-checks', `feat: ${'a'.repeat(65)}🔍`, true), [])
  assert.deepEqual(check('feature/Map_groups', 'Added map groups.', false), [
    'Name',
    'Write',
    'Include',
  ])
  assert.deepEqual(check('feature/Map_groups', 'Added map groups.', false, true), [
    'Write',
    'Include',
  ])
})

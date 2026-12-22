import { existsSync, globSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { NessoError } from '@nesso-how/errors'
import { scenarios } from './scenarios.ts'
import { runElectron } from './spawn.ts'

const harness = fileURLToPath(new URL('./harness.ts', import.meta.url))
const filters = process.argv.slice(2)
const runs = Object.entries(scenarios).flatMap(([scenario, { platforms, args = [] }]) =>
  platforms.map((platform) => ({ scenario, platform, args })),
)
const known = new Set(runs.flatMap(({ scenario, platform }) => [scenario, platform]))
const unknown = filters.filter((filter) => !known.has(filter))
if (unknown.length)
  throw new NessoError(
    unknown.map((filter) => ({
      path: 'e2e',
      message: `Unknown scenario or platform "${filter}"; expected one of ${[...known].join(', ')}`,
    })),
  )
const scenarioFilters = filters.filter((filter) => filter in scenarios)
const platformFilters = filters.filter((filter) => !(filter in scenarios))
const selected = runs.filter(
  ({ scenario, platform }) =>
    (!scenarioFilters.length || scenarioFilters.includes(scenario)) &&
    (!platformFilters.length || platformFilters.includes(platform)),
)
if (!selected.length)
  throw new NessoError([{ path: 'e2e', message: 'No matching scenario or platform' }])

const built = existsSync('dist/index.html') ? statSync('dist/index.html').mtimeMs : 0
const stale = globSync(['index.html', '{src,shared,electron}/**', '{packages,plugins}/*/src/**'], {
  exclude: ['**/*.test.ts'],
})
  .filter((file) => statSync(file).isFile() && statSync(file).mtimeMs > built)
  .slice(0, 3)
if (stale.length)
  throw new NessoError([
    {
      path: 'e2e',
      message: `dist is older than ${stale.join(', ')}; run pnpm build or pnpm test:e2e`,
    },
  ])

describe('e2e', { concurrency: Math.max(1, Math.floor(availableParallelism() / 2)) }, () => {
  for (const [index, { scenario, platform, args }] of selected.entries())
    it(`${scenario}/${platform}`, async () => {
      const profile = mkdtempSync(path.join(tmpdir(), `nesso-${scenario}-${platform}-`))
      const { status, signal, output } = await runElectron(
        [harness, scenario, platform, profile, ...args],
        index,
        75_000,
      )
      if (status !== 0)
        throw new NessoError([
          {
            path: `${scenario}/${platform}`,
            message: `${signal ? `Terminated by ${signal}` : `Exited with status ${status}`}; profile retained at ${profile}\n${output}`,
          },
        ])
      rmSync(profile, { recursive: true, force: true })
    })
})

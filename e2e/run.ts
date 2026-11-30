import { mkdtempSync, rmSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { NessoError } from '@nesso-how/errors'
import { scenarios } from './scenarios.ts'
import { runElectron } from './spawn.ts'

const harness = fileURLToPath(new URL('./harness.ts', import.meta.url))
const filters = process.argv.slice(2)
const selected = Object.entries(scenarios)
  .flatMap(([scenario, { platforms, args = [] }]) =>
    platforms.map((platform) => ({ scenario, platform, args })),
  )
  .filter(({ scenario, platform }) =>
    filters.every((filter) => filter === scenario || filter === platform),
  )

if (!selected.length)
  throw new NessoError([{ path: 'e2e', message: 'No matching scenario or platform' }])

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

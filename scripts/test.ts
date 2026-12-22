import { spawnSync } from 'node:child_process'

const files = process.argv.slice(2)
const { status, error } = spawnSync(
  process.execPath,
  ['--test', '--', ...(files.length ? files : ['**/*.test.ts'])],
  { stdio: 'inherit' },
)
if (error) throw error
process.exitCode = status ?? 1

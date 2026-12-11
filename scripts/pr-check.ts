import { execFileSync, spawnSync } from 'node:child_process'

const run = (command: string) => {
  const { status, error } = spawnSync(command, { shell: true, stdio: 'inherit' })
  if (error) throw error
  if (status !== 0) process.exit(status ?? 1)
}
const gitPaths = (...args: string[]) =>
  execFileSync('git', [...args, '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)

run('pnpm check:architecture --git')
const changed = [
  ...gitPaths('diff', '--name-only', '--no-renames', 'origin/main'),
  ...gitPaths('ls-files', '--others', '--exclude-standard'),
]
if (changed.some((file) => !/^(?:scripts\/|\.github\/|\.opencode\/|docs\/)|\.md$/.test(file))) {
  run('pnpm test:e2e')
  for (const platform of ['desktop', 'static-web'])
    for (const layout of ['', ' --compact'])
      run(`pnpm snap --no-build --platform ${platform}${layout}`)
} else console.log('Skipping pnpm test:e2e and pnpm snap: only tooling or documentation changed.')

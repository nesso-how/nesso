import { execFileSync, execSync } from 'node:child_process'

const [number, ...extra] = process.argv.slice(2)
if (!/^[1-9]\d*$/.test(number ?? '') || extra.length) {
  console.error('Usage: pnpm pr:checkout <number>')
  process.exit(1)
}

execFileSync('gh', ['pr', 'checkout', number], { stdio: 'inherit' })
execSync('pnpm install', { stdio: 'inherit' })

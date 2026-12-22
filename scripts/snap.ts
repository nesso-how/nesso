import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { NessoError } from '@nesso-how/errors'
import { isLocale, locales } from '@nesso-how/i18n'
import type { CaptureOptions } from '../e2e/snap/capture.ts'
import { scenes } from '../e2e/snap/scenes.ts'
import { parseStep, parseTarget } from '../e2e/snap/steps.ts'
import { runElectron } from '../e2e/spawn.ts'

const usage = 'usage: pnpm snap [scene...] [options] | pnpm snap --backup <file> [options]'
const help = `${usage}

Build the app, render each scene in a hidden window, and write what you need to
inspect it to .snap/<scene>[-<variant>]/, replacing earlier output. The variant
names the options that differ from the defaults, such as map-dark-it-compact.
Without scenes, every scene available on the platform and layout is rendered. See
docs/visual-checks.md.

Scenes: ${Object.keys(scenes).join(', ')}
Desktop fixtures: update-ready, update-checking, update-error, mcp (AI and MCP settings), and mcp-undo (undo notification for MCP edits).

Options:
  --theme light|dark        System appearance (default light)
  --lang <locale>           App and system language: ${locales.join(', ')} (default en)
  --viewport <W>x<H>        Window size in CSS pixels (default 1280x800)
  --compact                 Phone layout with touch input, 390x844 unless --viewport is set
  --platform <name>         desktop or static-web (default desktop, or the one
                            platform that the requested scenes require)
  --element '<role> "<name>"'
                            Also capture the first matching element to element.png
  --step '<step>'           Run a step after the scene's own steps; repeatable:
                              click <role> "<name>"   real click on the element's center
                              wait <role> "<name>"    wait until the element appears
                              type "<text>"           insert text into the focused element
                              press <key>             press a key, such as Enter or Shift+Tab
  --backup <file>           Render an exported app backup instead of a scene
  --no-build                Reuse the existing build

Roles and names follow tree.txt, so you can copy a line such as tab "Review".

Output:
  window.png    the window at device scale 1
  element.png   the --element capture
  tree.txt      accessibility tree with role, name, value and state, including plugin frames
  console.txt   errors and warnings from every frame and the main process

The command fails only when a scene cannot be reached; console errors are reported.

--help, -h  Show this help.`

function fail(message: string): never {
  throw new NessoError([{ path: 'snap', message: `${message}\n${usage}` }])
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  allowNegative: true,
  options: {
    theme: { type: 'string', default: 'light' },
    lang: { type: 'string', default: 'en' },
    viewport: { type: 'string' },
    compact: { type: 'boolean', default: false },
    platform: { type: 'string' },
    element: { type: 'string' },
    step: { type: 'string', multiple: true, default: [] },
    backup: { type: 'string' },
    build: { type: 'boolean', default: true },
    help: { type: 'boolean', short: 'h' },
  },
})

if (values.help) {
  console.log(help)
  process.exit(0)
}

const { theme, lang } = values
// Scenes limited to one platform select it unless --platform says otherwise.
const required = new Set(
  positionals.flatMap((scene) => {
    const platforms = Object.hasOwn(scenes, scene) ? scenes[scene].platforms : undefined
    return platforms?.length === 1 ? platforms : []
  }),
)
const platform = values.platform ?? (required.size === 1 ? [...required][0] : 'desktop')
if (theme !== 'light' && theme !== 'dark') fail('Expected --theme light or dark')
if (!isLocale(lang)) fail(`Expected --lang ${locales.join(', ')}`)
if (platform !== 'desktop' && platform !== 'static-web')
  fail('Expected --platform desktop or static-web')
const size = /^(\d+)x(\d+)$/.exec(values.viewport ?? (values.compact ? '390x844' : '1280x800'))
if (!size) fail('Expected --viewport <width>x<height>')
const [width, height] = [Number(size[1]), Number(size[2])]
const element = values.element ? parseTarget(values.element) : undefined
const steps = values.step.map(parseStep)
if (values.backup && positionals.length) fail('Expected either scenes or --backup')
const available = (scene: string) =>
  (scenes[scene].platforms ?? [platform]).includes(platform) &&
  !(values.compact && scenes[scene].compact === false)
for (const scene of positionals)
  if (!Object.hasOwn(scenes, scene)) fail(`Unknown scene: ${scene}`)
  else if (!available(scene))
    fail(
      `The ${scene} scene is not available on ${platform}${values.compact ? ' in the compact layout' : ''}`,
    )
const selected = values.backup
  ? [undefined]
  : positionals.length
    ? positionals
    : Object.keys(scenes).filter(available)
const variant = [
  platform === 'static-web' && 'web',
  theme !== 'light' && theme,
  lang !== 'en' && lang,
  values.compact && 'compact',
  values.viewport,
].filter(Boolean)

const root = fileURLToPath(new URL('..', import.meta.url))
if (values.build) execFileSync('pnpm', ['build'], { cwd: root, stdio: 'inherit' })

const capture = fileURLToPath(new URL('../e2e/snap/capture.ts', import.meta.url))
const queue = selected.entries()
let failed = 0
const worker = async () => {
  for (const [index, scene] of queue) {
    const profile = mkdtempSync(path.join(tmpdir(), 'nesso-snap-'))
    const options: CaptureOptions = {
      scene,
      backup: values.backup && path.resolve(values.backup),
      platform,
      profile,
      output: path.join(root, '.snap', [scene ?? 'backup', ...variant].join('-')),
      theme,
      lang,
      width,
      height,
      compact: values.compact,
      element,
      steps,
    }
    const { status, signal, output, stdout } = await runElectron(
      [capture, JSON.stringify(options)],
      index,
      120_000,
    )
    if (status === 0) process.stdout.write(stdout)
    else {
      failed++
      process.stderr.write(output)
      if (signal) console.error(`${scene ?? 'backup'}: terminated by ${signal}`)
    }
    rmSync(profile, { recursive: true, force: true })
  }
}
await Promise.all(
  Array.from({ length: Math.max(1, Math.floor(availableParallelism() / 2)) }, worker),
)
if (failed) {
  console.error(`${failed} of ${selected.length} captures failed`)
  process.exitCode = 1
}

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { releaseNotes } from './release-notes.ts'

function fixture(context: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'nesso-release-'))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const cwd = join(directory, 'project')
  mkdirSync(join(cwd, 'scripts'), { recursive: true })
  mkdirSync(join(cwd, 'shared'))
  for (const file of [
    'scripts/release.ts',
    'scripts/release-notes.ts',
    'shared/whats-new.ts',
    'cliff.toml',
  ]) {
    copyFileSync(new URL(`../${file}`, import.meta.url), join(cwd, file))
  }
  mkdirSync(join(cwd, 'node_modules', '@nesso-how'), { recursive: true })
  for (const dependency of ['@nesso-how/errors', '@nesso-how/i18n', 'git-cliff', 'zod'])
    symlinkSync(
      realpathSync(fileURLToPath(new URL(`../node_modules/${dependency}`, import.meta.url))),
      join(cwd, 'node_modules', dependency),
      'junction',
    )
  writeFileSync(join(cwd, '.gitignore'), 'node_modules\n')
  writeFileSync(join(cwd, 'package.json'), '{"type":"module","version":"1.0.0-alpha.1"}\n')
  writeFileSync(join(cwd, 'scripts/release-packages.json'), '[]\n')
  writeFileSync(join(cwd, 'CHANGELOG.md'), '# Changelog\n\n')
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  git('init', '-b', 'main')
  git('config', 'user.name', 'Release Test')
  git('config', 'user.email', 'release@example.com')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'tag.gpgsign', 'false')
  git('add', '.')
  git('commit', '-m', 'chore: initialize')
  git('tag', 'v1.0.0-alpha.1')
  git('init', '--bare', join(directory, 'remote.git'))
  git('remote', 'add', 'origin', join(directory, 'remote.git'))
  const commit = (message: string) => git('commit', '--allow-empty', '-m', message)
  const runRelease = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/release.ts', ...args], {
      cwd,
      encoding: 'utf8',
    })
  const release = (...args: string[]) => {
    const result = runRelease(...args)
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
  }
  const changelog = () => readFileSync(join(cwd, 'CHANGELOG.md'), 'utf8')
  return {
    cwd,
    git,
    commit,
    release,
    runRelease,
    changelog,
    highlightsFile: join(directory, 'highlights.json'),
  }
}

test('releases commit incremental prerelease notes and roll them up for stable versions', (context) => {
  const project = fixture(context)
  project.commit('feat(canvas): add zoom')
  project.commit('fix: keep selection')
  project.commit('perf: speed up rendering')
  project.commit('chore: update tooling')
  project.commit(
    'refactor(storage)!: replace document format\n\nBREAKING CHANGE: saved documents need reimporting',
  )
  const before = project.git('rev-parse', 'HEAD')
  const preview = project.release('--alpha', '--preview').trim()
  assert.equal(project.runRelease('--alpha').status, 1)
  writeFileSync(project.highlightsFile, '{"en":["Zoom"]}')
  const invalid = project.runRelease('--alpha', '--highlights', project.highlightsFile)
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /highlights\.json:it/)
  assert.equal(project.git('rev-parse', 'HEAD'), before)
  assert.equal(project.git('status', '--porcelain'), '')
  assert.equal(project.git('tag', '--list', 'v1.0.0-alpha.2'), '')

  const highlights = {
    en: ['Zoom the canvas'],
    es: ['Amplía el lienzo'],
    it: ['Ingrandisci la mappa'],
    'pt-BR': ['Ampliar a tela'],
    'zh-CN': ['缩放画布'],
  }
  writeFileSync(project.highlightsFile, JSON.stringify(highlights))
  project.release('--alpha', '--highlights', project.highlightsFile)
  const alpha = releaseNotes(project.changelog(), 'v1.0.0-alpha.2')
  assert.equal(alpha.trim(), preview)
  assert.match(alpha, /### Features/)
  assert.match(alpha, /### Fixes/)
  assert.match(alpha, /### Performance/)
  assert.match(alpha, /### Breaking Changes/)
  assert.match(alpha, /saved documents need reimporting/)
  assert.doesNotMatch(alpha, /update tooling/)
  assert.equal(project.git('status', '--porcelain'), '')
  assert.equal(
    project.git('show', '--format=', '--name-only', 'HEAD'),
    'CHANGELOG.md\npackage.json\nsrc/whats-new/notes/1.0.0-alpha.2.json',
  )
  assert.deepEqual(
    JSON.parse(project.git('show', 'v1.0.0-alpha.2:src/whats-new/notes/1.0.0-alpha.2.json')),
    highlights,
  )
  assert.equal(project.git('rev-parse', 'HEAD'), project.git('rev-parse', 'v1.0.0-alpha.2'))
  assert.match(
    project.git('ls-remote', 'origin', 'refs/heads/main', 'refs/tags/v1.0.0-alpha.2'),
    /refs\/tags\/v1\.0\.0-alpha\.2/,
  )
  project.commit('fix: restore viewport')
  project.release('--beta', '--no-highlights')
  const beta = releaseNotes(project.changelog(), 'v1.0.0-beta.1')
  assert.match(beta, /Restore viewport/)
  assert.doesNotMatch(beta, /add zoom/i)
  project.release('1.0.0', '--no-highlights')
  const stable = releaseNotes(project.changelog(), 'v1.0.0')
  assert.match(stable, /Add zoom/)
  assert.match(stable, /Restore viewport/)
  project.commit('feat: export images')
  project.release('1.1.0-alpha.1', '--no-highlights')
  project.commit('fix: preserve image size')
  project.release('1.1.0', '--no-highlights')
  const next = releaseNotes(project.changelog(), 'v1.1.0')
  assert.match(next, /Export images/)
  assert.match(next, /Preserve image size/)
  assert.doesNotMatch(next, /add zoom|restore viewport/i)
  const published = execFileSync(process.execPath, ['scripts/release-notes.ts', 'v1.1.0'], {
    cwd: project.cwd,
    encoding: 'utf8',
  })
  assert.equal(published, next)
})

test('releasing the current version still commits its changelog before tagging', (context) => {
  const project = fixture(context)
  project.git('tag', '-d', 'v1.0.0-alpha.1')
  project.commit('chore: refresh dependencies')
  project.release('--no-highlights')
  assert.match(releaseNotes(project.changelog(), 'v1.0.0-alpha.1'), /No user-facing changes/)
  assert.equal(project.git('show', '--format=', '--name-only', 'HEAD'), 'CHANGELOG.md')
  assert.equal(project.git('rev-parse', 'HEAD'), project.git('rev-parse', 'v1.0.0-alpha.1'))
  project.release('--alpha', '--no-highlights')
  assert.match(releaseNotes(project.changelog(), 'v1.0.0-alpha.2'), /No user-facing changes/)
})

test('releases sync published packages, built-in plugins and example dependencies with the app version', (context) => {
  const project = fixture(context)
  const listed = ['packages/ui', 'packages/plugin', 'packages/plugin/example']
  copyFileSync(
    new URL('./release-packages.json', import.meta.url),
    join(project.cwd, 'scripts/release-packages.json'),
  )
  const packages = [
    ...listed,
    ...[
      'kernel-theme',
      'paper-theme',
      'mist-theme',
      'base-vocab',
      'import',
      'export',
      'review',
    ].map((plugin) => `plugins/${plugin}`),
  ]
  for (const path of packages) {
    mkdirSync(join(project.cwd, path), { recursive: true })
    writeFileSync(
      join(project.cwd, path, 'package.json'),
      '{"name":"@nesso/test","version":"1.0.0-alpha.1"}\n',
    )
  }
  const examplePath = 'packages/plugin/example/package.json'
  writeFileSync(
    join(project.cwd, examplePath),
    '{"version":"0.4.0","dependencies":{"@nesso-how/ui":"1.0.0-alpha.1"},"devDependencies":{"@nesso-how/plugin":"0.4.0","vite":"^8.3.0"},"nesso":{"apiVersion":3}}\n',
  )
  project.git('add', '.')
  project.commit('feat: add plugins and published packages')
  project.release('--beta', '--no-highlights')
  for (const path of packages) {
    const manifest = JSON.parse(readFileSync(join(project.cwd, path, 'package.json'), 'utf8')) as {
      version?: unknown
    }
    assert.equal(manifest.version, '1.0.0-beta.1')
  }
  const example = JSON.parse(readFileSync(join(project.cwd, examplePath), 'utf8')) as {
    dependencies: Record<string, string>
    devDependencies: Record<string, string>
    nesso: { apiVersion: number }
  }
  assert.equal(example.dependencies['@nesso-how/ui'], '1.0.0-beta.1')
  assert.equal(example.devDependencies['@nesso-how/plugin'], '1.0.0-beta.1')
  assert.equal(example.devDependencies.vite, '^8.3.0')
  assert.equal(example.nesso.apiVersion, 3)
  const committed = project.git('show', '--format=', '--name-only', 'HEAD').split('\n')
  for (const path of packages) assert.ok(committed.includes(`${path}/package.json`))
  assert.equal(project.git('status', '--porcelain'), '')
})

test('invalid release metadata fails before changing versions, history or tags', (context) => {
  for (const manifest of [
    '{"version":"0.8.0","dependencies":{"@nesso-how/ui":"1.0.0-alpha.1"}}',
    '{"version":"0.8.0","devDependencies":{"@nesso-how/plugin":"0.8.0"}}',
    '{"dependencies":{"@nesso-how/ui":"1.0.0-alpha.1","@nesso-how/plugin":"0.8.0"}}',
    '{"version":"0.8.0","dependencies":{"@nesso-how/ui":"0.8.0","@nesso-how/plugin":"0.8.0"},}',
  ]) {
    const project = fixture(context)
    const example = 'packages/plugin/example'
    mkdirSync(join(project.cwd, example), { recursive: true })
    writeFileSync(join(project.cwd, example, 'package.json'), manifest)
    writeFileSync(join(project.cwd, 'scripts/release-packages.json'), JSON.stringify([example]))
    project.git('add', '.')
    project.commit('test: use invalid release metadata')
    const head = project.git('rev-parse', 'HEAD')
    const result = project.runRelease('--alpha', '--no-highlights')
    assert.equal(result.status, 1)
    assert.match(result.stderr, /expected exactly one|JSON/)
    assert.equal(project.git('status', '--porcelain'), '')
    assert.equal(project.git('rev-parse', 'HEAD'), head)
    assert.equal(project.git('tag', '--list', 'v1.0.0-alpha.2'), '')
  }
})

test('releases refuse an existing tag without changing files or history', (context) => {
  const project = fixture(context)
  project.git('tag', 'v1.0.0-alpha.2')
  const head = project.git('rev-parse', 'HEAD')
  const result = project.runRelease('--alpha', '--no-highlights')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /tag v1.0.0-alpha.2 already exists/)
  assert.equal(project.git('status', '--porcelain'), '')
  assert.equal(project.git('rev-parse', 'HEAD'), head)
})

test('changelog generation failures leave the version, history and tags unchanged', (context) => {
  const project = fixture(context)
  writeFileSync(join(project.cwd, 'cliff.toml'), 'invalid = [')
  project.git('add', 'cliff.toml')
  project.git('commit', '-m', 'chore: configure changelog')
  const head = project.git('rev-parse', 'HEAD')
  const result = project.runRelease('--alpha', '--no-highlights')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /TOML parse error/)
  assert.equal(project.git('status', '--porcelain'), '')
  assert.equal(project.git('rev-parse', 'HEAD'), head)
  assert.equal(project.git('tag', '--list', 'v1.0.0-alpha.2'), '')
})

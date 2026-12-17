import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { parseSync, Visitor } from 'rolldown/utils'
import { NessoError } from '@nesso-how/errors'

const help = `usage: pnpm check:architecture [--git]

Check Fallow boundaries and policies, source rules (including Electron main
imports), and package manifests. Source checks cover tracked files and
untracked files that Git does not ignore. No fetch or commit is needed.

--git       Also fetch origin and check the branch name, the commit subjects
            since origin/main, and that the branch includes origin/main.
            Branches tracking a pull request head ref or a remote other than
            origin skip the branch name check.
--help, -h  Show this help.`

export type Finding = { at: string; rule: string; fix: string }

const root = fileURLToPath(new URL('..', import.meta.url))
const fallow = fileURLToPath(import.meta.resolve('fallow/bin/fallow'))
const source = /\.[cm]?[jt]sx?$/
const typescriptSource = /\.(?:[cm]?ts|tsx)$/
const javascript = /\.(?:[cm]?js|jsx)$/
const reactFlowScope =
  /^(?:src|electron|shared|packages|plugins|site)\/.*\.(?:[cm]?[jt]sx?|css|html)$/
const reactFlowSelector = /\.react-flow\b|react-flow__/
const runtimeFields = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const
const dependencyFields = [...runtimeFields, 'devDependencies'] as const
const schemaDependencies = new Set(['zod', '@nesso-how/errors'])
const syncDependencies = new Set([...schemaDependencies, '@nesso-how/schema'])
const syncCore = '@nesso-how/core'
const syncSource = 'packages/sync/src/'

const lineAt = (text: string, offset: number) => text.slice(0, offset).split('\n').length

const inCompact = (file: string, specifier: string) => {
  const target = specifier.startsWith('@/')
    ? path.posix.normalize(`src/${specifier.slice(2)}`)
    : specifier.startsWith('.')
      ? path.posix.join(path.posix.dirname(file), specifier)
      : undefined
  return target === 'src/compact' || !!target?.startsWith('src/compact/')
}

export function sourceFindings(file: string, text: string): Finding[] {
  const findings: Finding[] = []
  if (javascript.test(file))
    findings.push({
      at: file,
      rule: 'Write code in TypeScript.',
      fix: 'Rename the file to .ts or .tsx. If a tool requires JavaScript, add an exception to scripts/check-architecture.ts and explain it in the PR.',
    })
  if (reactFlowScope.test(file) && !file.startsWith('packages/concept-map/'))
    text.split('\n').forEach((line, index) => {
      if (reactFlowSelector.test(line))
        findings.push({
          at: `${file}:${index + 1}`,
          rule: 'Keep React Flow selectors in packages/concept-map.',
          fix: 'Use a renderer-independent signal, such as an ARIA role or a host-owned element.',
        })
    })
  if (!source.test(file) || file.startsWith('src/compact/')) return findings
  const parsed = parseSync(file, text)
  if (file.startsWith(syncSource)) {
    const check = (start: number, specifier: unknown, typeOnly = false) => {
      if (typeof specifier === 'string') {
        if (syncDependencies.has(specifier) || (typeOnly && specifier === syncCore)) return
        if (
          (specifier.startsWith('./') || specifier.startsWith('../')) &&
          !/[\\%]/.test(specifier) &&
          path.posix.join(path.posix.dirname(file), specifier).startsWith(syncSource)
        )
          return
      }
      findings.push({
        at: `${file}:${lineAt(text, start)}`,
        rule: 'Keep packages/sync transport-independent.',
        fix: 'Import only local modules, @nesso-how/schema, @nesso-how/errors, zod, or types from @nesso-how/core.',
      })
    }
    new Visitor({
      ImportDeclaration(node) {
        check(node.start, node.source.value, node.importKind === 'type')
      },
      ExportNamedDeclaration(node) {
        if (node.source) check(node.start, node.source.value, node.exportKind === 'type')
      },
      ExportAllDeclaration(node) {
        check(node.start, node.source.value, node.exportKind === 'type')
      },
      ImportExpression({ start, source }) {
        check(start, source.type === 'Literal' ? source.value : undefined)
      },
      TSImportType(node) {
        check(node.start, node.source.value, true)
      },
      TSImportEqualsDeclaration(node) {
        if (node.moduleReference.type === 'TSExternalModuleReference')
          check(node.start, node.moduleReference.expression.value, node.importKind === 'type')
      },
      CallExpression({ start, callee }) {
        if (callee.type === 'Identifier' && callee.name === 'require') check(start, undefined)
      },
    }).visit(parsed.program)
  }
  const { staticImports, staticExports, dynamicImports } = parsed.module
  const requests = [
    ...staticImports.map(({ start, moduleRequest }) => ({ start, specifier: moduleRequest.value })),
    ...staticExports.flatMap(({ entries }) =>
      entries.flatMap(({ start, moduleRequest }) =>
        moduleRequest ? [{ start, specifier: moduleRequest.value }] : [],
      ),
    ),
    ...(file === 'src/App.tsx'
      ? []
      : dynamicImports.map(({ start, moduleRequest }) => ({
          start,
          specifier: text.slice(moduleRequest.start + 1, moduleRequest.end - 1),
        }))),
  ]
  for (const { start, specifier } of requests)
    if (inCompact(file, specifier))
      findings.push({
        at: `${file}:${lineAt(text, start)}`,
        rule: 'Only src/App.tsx loads src/compact, lazily.',
        fix: 'Move shared code out of src/compact, or load the module in src/App.tsx with a dynamic import().',
      })
  return findings
}

export function electronMainFindings(readSource: (file: string) => string | undefined): Finding[] {
  const findings: Finding[] = []
  const files = new Set(['electron/index.ts'])
  for (const file of files) {
    if (!typescriptSource.test(file)) continue
    const text = readSource(file)
    if (text === undefined) continue
    const check = (specifier: unknown, start: number) => {
      if (typeof specifier !== 'string') return
      if (specifier.startsWith('./') || specifier.startsWith('../')) {
        files.add(
          path.posix.join(path.posix.dirname(file), specifier.replace(/\.(c|m)?js$/, '.$1ts')),
        )
        return
      }
      let target: string
      try {
        target = import.meta.resolve(specifier)
      } catch {
        return
      }
      if (target.startsWith('file:') && typescriptSource.test(new URL(target).pathname))
        findings.push({
          at: `${file}:${lineAt(text, start)}`,
          rule: `Electron main loads ${specifier} at runtime, but it resolves to TypeScript.`,
          fix: 'Use a JavaScript package entry point, or use import type or export type for types.',
        })
    }
    new Visitor({
      ImportDeclaration(node) {
        if (node.importKind !== 'type') check(node.source.value, node.start)
      },
      ExportNamedDeclaration(node) {
        if (node.exportKind !== 'type' && node.source) check(node.source.value, node.start)
      },
      ExportAllDeclaration(node) {
        if (node.exportKind !== 'type') check(node.source.value, node.start)
      },
      ImportExpression({ source, start }) {
        if (source.type === 'Literal') check(source.value, start)
        if (source.type === 'TemplateLiteral' && !source.expressions.length)
          check(source.quasis[0].value.cooked, start)
      },
    }).visit(parseSync(file, text).program)
  }
  return findings
}

const manifestLine = (text: string, key: string) => {
  const index = text.indexOf(JSON.stringify(key))
  return index < 0 ? 1 : lineAt(text, index)
}

export function manifestFindings(read: (file: string) => string): Finding[] {
  const findings: Finding[] = []
  const schemaFile = 'packages/schema/package.json'
  const schemaText = read(schemaFile)
  const schema = JSON.parse(schemaText) as Record<string, Record<string, string> | undefined>
  for (const field of runtimeFields)
    for (const name of Object.keys(schema[field] ?? {}))
      if (!schemaDependencies.has(name))
        findings.push({
          at: `${schemaFile}:${manifestLine(schemaText, name)}`,
          rule: '@nesso-how/schema depends at runtime only on zod and @nesso-how/errors.',
          fix: `Remove ${name} from ${field}, or move it to devDependencies if only tests or builds use it.`,
        })
  const syncFile = 'packages/sync/package.json'
  const syncText = read(syncFile)
  const sync = JSON.parse(syncText) as { private?: boolean } & Partial<
    Record<(typeof dependencyFields)[number], Record<string, string>>
  >
  if (!sync.private)
    findings.push({
      at: syncFile,
      rule: 'Keep @nesso-how/sync private.',
      fix: 'Set private to true.',
    })
  for (const field of dependencyFields)
    for (const name of Object.keys(sync[field] ?? {}))
      if (!syncDependencies.has(name) && !(name === syncCore && field === 'devDependencies'))
        findings.push({
          at: `${syncFile}:${manifestLine(syncText, name)}`,
          rule: 'Limit @nesso-how/sync dependencies to its portable contracts.',
          fix: `Remove ${name} from ${field}. Only @nesso-how/core is allowed as a types-only dev dependency.`,
        })
  const listFile = 'scripts/release-packages.json'
  const listText = read(listFile)
  const directories = JSON.parse(listText) as string[]
  const manifests = directories.map(
    (directory) =>
      JSON.parse(read(`${directory}/package.json`)) as {
        name: string
      } & Partial<Record<(typeof dependencyFields)[number], Record<string, string>>>,
  )
  manifests.forEach((manifest, index) => {
    const dependencies = new Set(
      dependencyFields.flatMap((field) => Object.keys(manifest[field] ?? {})),
    )
    manifests.forEach(({ name }, later) => {
      if (later > index && dependencies.has(name))
        findings.push({
          at: `${listFile}:${manifestLine(listText, directories[index])}`,
          rule: 'List published packages dependency-first.',
          fix: `Move ${directories[later]} before ${directories[index]}, which depends on ${name}.`,
        })
    })
  })
  return findings
}

export function gitFindings(
  {
    branch,
    fork = false,
    commits,
    includesMain,
  }: {
    branch?: string
    fork?: boolean
    commits: { hash: string; subject: string }[]
    includesMain: boolean
  },
  workflow: string,
): Finding[] {
  const convention = /pattern='([^']+)'[\s\S]*?-gt (\d+)/.exec(workflow)
  const types = convention && /^\^\(([a-z|]+)\)/.exec(convention[1])
  if (!convention || !types)
    throw new NessoError([
      {
        path: '.github/workflows/pr-title.yml',
        message: 'Expected a title pattern with commit types and a length limit',
      },
    ])
  const subject = new RegExp(convention[1])
  const limit = Number(convention[2])
  const branchName = new RegExp(`^(?:${types[1]})/[a-z0-9]+(?:-[a-z0-9]+)*$`)
  const findings: Finding[] = []
  const at = `branch ${branch ?? '(detached HEAD)'}`
  if (!fork && (!branch || !branchName.test(branch) || branch.length > 30))
    findings.push({
      at,
      rule: 'Name branches <type>/<name> in lowercase kebab-case, at most 30 characters, with a type from .github/workflows/pr-title.yml.',
      fix: 'Rename the branch with git branch -m, such as fix/map-selection.',
    })
  for (const commit of commits)
    if (!subject.test(commit.subject) || [...commit.subject].length > limit)
      findings.push({
        at: `commit ${commit.hash} "${commit.subject}"`,
        rule: `Write commit subjects as Conventional Commits of at most ${limit} characters, with a type from .github/workflows/pr-title.yml.`,
        fix: "Reword it with git rebase -i origin/main, such as 'fix(maps): preserve selection after rename'.",
      })
  if (!includesMain)
    findings.push({
      at,
      rule: 'Include the latest origin/main before opening a PR.',
      fix: 'Rebase the branch onto origin/main or merge origin/main into it.',
    })
  return findings
}

function git(args: string[]) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  if (result.error || result.status === null || result.status > 1)
    throw new NessoError([
      { path: `git ${args.join(' ')}`, message: result.stderr || String(result.error) },
    ])
  return { ok: result.status === 0, output: result.stdout.trim() }
}

function main() {
  const { values } = parseArgs({
    options: { git: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  })
  if (values.help) {
    console.log(help)
    return
  }
  const read = (file: string) => readFileSync(path.join(root, file), 'utf8')
  const architecture = spawnSync(process.execPath, [fallow, 'architecture', '--quiet'], {
    cwd: root,
    stdio: 'inherit',
  })
  if (architecture.error)
    throw new NessoError([{ path: 'fallow architecture', message: architecture.error.message }])
  const files = new Set(
    git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
      .output.split('\0')
      .filter((file) => file && existsSync(path.join(root, file))),
  )
  const findings = [
    ...[...files].flatMap((file) =>
      source.test(file) || reactFlowScope.test(file) ? sourceFindings(file, read(file)) : [],
    ),
    ...electronMainFindings((file) => (files.has(file) ? read(file) : undefined)),
    ...manifestFindings(read),
  ]
  if (values.git) {
    execFileSync('git', ['fetch', 'origin'], { cwd: root, stdio: 'inherit' })
    const branch = git(['symbolic-ref', '--quiet', '--short', 'HEAD'])
    const tracking = (key: 'remote' | 'merge') =>
      branch.ok ? git(['config', '--get', `branch.${branch.output}.${key}`]).output : ''
    const fork =
      !['', '.', 'origin'].includes(tracking('remote')) ||
      /^refs\/pull\/\d+\/head$/.test(tracking('merge'))
    const commits = git([
      'log',
      '--no-merges',
      '--no-show-signature',
      '--format=%h %s',
      'origin/main..HEAD',
    ])
      .output.split('\n')
      .filter(Boolean)
      .map((line) => {
        const [hash] = line.split(' ', 1)
        return { hash, subject: line.slice(hash.length + 1) }
      })
    findings.push(
      ...gitFindings(
        {
          branch: branch.ok ? branch.output : undefined,
          fork,
          commits,
          includesMain: git(['merge-base', '--is-ancestor', 'origin/main', 'HEAD']).ok,
        },
        read('.github/workflows/pr-title.yml'),
      ),
    )
  }
  for (const { at, rule, fix } of findings) console.error(`${at}: ${rule} ${fix}`)
  if (architecture.status !== 0 || findings.length) process.exitCode = 1
}

if (import.meta.main) main()

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'

const directory = new URL('./', import.meta.url)
const source = new URL('gui/', directory)
const output = new URL('dist/', directory)
const { version } = JSON.parse(await readFile(new URL('package.json', directory), 'utf8'))
const manifest = await readFile(new URL('plugin.toml', source), 'utf8')
const app = stripTypeScriptTypes(await readFile(new URL('app.cts', source), 'utf8'))
const window = stripTypeScriptTypes(await readFile(new URL('init.cts', source), 'utf8'))

const bundle = await rolldown({
  input: fileURLToPath(new URL('worker.mts', import.meta.url)),
  platform: 'node',
})
const {
  output: [worker],
} = await bundle.generate({ format: 'cjs' })
await bundle.close()

await rm(output, { recursive: true, force: true })
await mkdir(output, { recursive: true })
await Promise.all([
  cp(new URL('icons/', source), new URL('icons/', output), { recursive: true }),
  cp(new URL('../../LICENSE', import.meta.url), new URL('LICENSE', output)),
  writeFile(new URL('plugin.toml', output), `${manifest}version = "${version}"\n`),
  writeFile(new URL('init.js', output), window),
  // The host exposes GUI modules only. Give Node the packaged worker source without
  // making the app half discover the package's install directory.
  writeFile(
    new URL('app.js', output),
    `${app}\nmodule.exports = module.exports(${JSON.stringify(worker.code)})\n`,
  ),
])

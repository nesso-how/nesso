import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as bundle } from 'rolldown'
import { defineConfig } from 'vite'
import { defaultLocale, locales } from '@nesso-how/i18n'
import { renderSite } from './i18n.ts'

const root = import.meta.dirname
const stylesheet = new URL('./styles.css', import.meta.url)
const { version } = JSON.parse(readFileSync(resolve(root, '../package.json'), 'utf8')) as {
  version: string
}

async function headScript() {
  const { output } = await bundle({
    input: resolve(root, 'head.ts'),
    write: false,
    output: { format: 'iife', minify: true },
  })
  return output[0].code.trim()
}

export default defineConfig({
  root,
  build: {
    rolldownOptions: {
      input: {
        index: resolve(root, 'index.html'),
        notFound: resolve(root, '404.html'),
        privacy: resolve(root, 'privacy.html'),
      },
    },
  },
  plugins: [
    {
      name: 'nesso-site',
      configureServer(server) {
        server.watcher.on('change', (file) => {
          if (resolve(file) === fileURLToPath(stylesheet)) server.ws.send({ type: 'full-reload' })
        })
      },
      transformIndexHtml: {
        order: 'pre',
        async handler(html, context) {
          let styled = html.replace('{{styles}}', () => readFileSync(stylesheet, 'utf8'))
          if (styled.includes('<!-- head-script -->')) {
            const script = await headScript()
            styled = styled.replace('<!-- head-script -->', () => `<script>${script}</script>`)
          }
          if (!context.server) return styled
          const path = new URL(context.originalUrl ?? context.path, 'https://nesso.how').pathname
          const locale =
            locales.find((language) => path === `/${language}/` || path === `/${language}`) ??
            defaultLocale
          return renderSite(styled, locale, version)
        },
      },
      generateBundle: {
        order: 'post',
        handler(_, bundle) {
          for (const page of Object.values(bundle)) {
            if (page.type !== 'asset' || typeof page.source !== 'string') continue
            const html = page.source
            page.source = renderSite(html, defaultLocale, version)
            if (page.fileName !== 'index.html') continue
            for (const locale of locales.filter((language) => language !== defaultLocale)) {
              const source = renderSite(html, locale, version)
              this.emitFile({ type: 'asset', fileName: `${locale}/index.html`, source })
            }
          }
        },
      },
    },
  ],
})

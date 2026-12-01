import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { defaultLocale, locales } from '@nesso-how/i18n'
import { renderSite } from './i18n.ts'

const root = import.meta.dirname
const stylesheet = new URL('./styles.css', import.meta.url)
const { version } = JSON.parse(readFileSync(resolve(root, '../package.json'), 'utf8')) as {
  version: string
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
        handler(html, context) {
          const styled = html.replace('{{styles}}', () => readFileSync(stylesheet, 'utf8'))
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

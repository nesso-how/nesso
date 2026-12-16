import { desktopDownload, detectDesktopPlatform } from './platform.ts'
import { localeKey } from './locale.ts'

for (const link of document.querySelectorAll<HTMLAnchorElement>('.language-switcher a')) {
  link.addEventListener('click', () => {
    try {
      localStorage.setItem(localeKey, link.lang)
    } catch {
      return
    }
  })
}

const platform = detectDesktopPlatform(navigator.userAgent, navigator.maxTouchPoints)
for (const download of document.querySelectorAll<HTMLAnchorElement>('[data-download-version]')) {
  const version = download.dataset.downloadVersion
  const target = version && desktopDownload(platform, version)
  if (!target) continue
  download.href = target.href
  download.dataset.umamiEventPlatform = platform
}

const hero = document.querySelector('.hero')
const backToTop = document.querySelector<HTMLAnchorElement>('.back-to-top')
if (hero && backToTop) {
  new IntersectionObserver(([entry]) => {
    backToTop.hidden = entry.isIntersecting || entry.boundingClientRect.bottom > 0
  }).observe(hero)
}

const copyPrompt = document.querySelector<HTMLButtonElement>('[data-copy-plugin-prompt]')
const promptDetails = document.querySelector<HTMLDetailsElement>('#plugin-prompt')
const promptText = promptDetails?.querySelector('textarea')
const promptStatus = document.querySelector('#plugin-prompt-status')
if (copyPrompt && promptDetails && promptText && promptStatus) {
  copyPrompt.addEventListener('click', async () => {
    copyPrompt.disabled = true
    promptStatus.textContent = ''
    try {
      await navigator.clipboard.writeText(promptText.value)
      promptStatus.textContent = copyPrompt.dataset.copied ?? ''
    } catch {
      promptDetails.open = true
      promptText.focus()
      promptText.select()
      promptStatus.textContent = copyPrompt.dataset.copyFailed ?? ''
    } finally {
      copyPrompt.disabled = false
    }
  })
}

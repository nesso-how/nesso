import { localeKey, siteLocaleRedirect } from './locale.ts'
import { detectDesktopPlatform } from './platform.ts'

let savedLocale: string | null | undefined
try {
  savedLocale = localStorage.getItem(localeKey)
} catch {
  savedLocale = undefined
}

if (savedLocale !== undefined) {
  const redirect = siteLocaleRedirect(location.pathname, savedLocale, navigator.languages)
  if (redirect) location.replace(`${redirect}${location.search}${location.hash}`)
}

const platform = detectDesktopPlatform(navigator.userAgent, navigator.maxTouchPoints)
if (platform !== 'other') document.documentElement.dataset.desktop = platform

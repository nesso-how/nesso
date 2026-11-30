import { useSyncExternalStore } from 'react'

const subscribe = (onChange: () => void) => {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  return () => observer.disconnect()
}

const isDark = () => document.documentElement.style.colorScheme === 'dark'

export const useDark = () => useSyncExternalStore(subscribe, isDark)

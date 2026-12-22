export const appearances = ['system', 'light', 'dark'] as const

export type AppearanceBridge = {
  set: (appearance: (typeof appearances)[number]) => void
}

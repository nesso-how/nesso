import type { ExtensionContributions } from '@nesso-how/plugin'
import { ReviewPanel } from './ui/panel.tsx'

export const create = (): ExtensionContributions => ({
  panels: [
    {
      id: 'review',
      component: ReviewPanel,
    },
  ],
})

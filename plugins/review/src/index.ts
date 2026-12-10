import type { ExtensionContributions } from '@nesso-how/plugin'
import { ReviewPanel } from './ui/panel.tsx'

export const create = (): ExtensionContributions => ({
  panels: [
    {
      id: 'review',
      label: { en: 'Review', it: 'Ripasso', 'zh-CN': '复习' },
      icon: 'repeat',
      component: ReviewPanel,
    },
  ],
})

import type { ActionContribution } from '@nesso-how/plugin'
import { ReviewPanel } from './ui/panel.tsx'

export const create = (): readonly ActionContribution[] => [
  {
    id: 'review',
    label: { en: 'Review', it: 'Ripasso', 'zh-CN': '复习' },
    icon: 'repeat',
    ui: ReviewPanel,
  },
]

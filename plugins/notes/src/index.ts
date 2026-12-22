import type { ActionContribution } from '@nesso-how/plugin'
import { NotesPanel } from './panel.tsx'

export const create = (): readonly ActionContribution[] => [
  {
    id: 'notes',
    label: { en: 'Notes', es: 'Notas', it: 'Note', 'pt-BR': 'Notas', 'zh-CN': '笔记' },
    icon: 'pencil',
    ui: NotesPanel,
  },
]

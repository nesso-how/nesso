import { createLucideIcon } from 'lucide-react'

export const WorkflowPlus = createLucideIcon('workflow-plus', [
  ['rect', { width: '8', height: '8', x: '3', y: '3', rx: '2', key: 'source' }],
  ['path', { d: 'M7 11v4a2 2 0 0 0 2 2h4', key: 'link' }],
  ['rect', { width: '8', height: '8', x: '13', y: '13', rx: '2', key: 'target' }],
  ['path', { d: 'M18 3v6', key: 'plus-vertical' }],
  ['path', { d: 'M15 6h6', key: 'plus-horizontal' }],
])

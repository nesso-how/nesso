import type { Command, ExtensionContributions, PluginOperation, Panel } from '@nesso-how/plugin'
import { Quiz } from './Quiz.js'

export const create = (): ExtensionContributions => {
  const uppercase: Command = {
    id: 'uppercase-labels',
    run: async ({ document }) => {
      const state = document.getState()

      const operations: readonly PluginOperation[] = state.mapGraph.concepts.map(
        ({ id, label }) => ({
          kind: 'concept.label',
          id,
          value: label.toUpperCase(),
        }),
      )

      await document.applyOperations(operations)
    },
  }

  const quiz: Panel = {
    id: 'concept-quiz',
    component: Quiz,
  }

  return { commands: [uppercase], panels: [quiz] }
}

import { createWriteCommands, type NessoStore } from '@nesso-how/core'
import { conceptPlacementOffset } from './operations.ts'

export const createCommands = (
  applyOperations: NessoStore['applyOperations'],
): Omit<NessoStore, 'getState' | 'subscribe' | 'getMapGraph'> => ({
  ...createWriteCommands(applyOperations, (id) => id),
  conceptPlacementOffset,
  applyOperations,
  setViewport: (rendererId, value, mapId) =>
    applyOperations([{ kind: 'viewport.set', rendererId, value, mapId }]),
  setActiveRenderer: (id) => applyOperations([{ kind: 'preferences.renderer', id }]),
})

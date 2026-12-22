import type { AiEffects } from './results.ts'

export function hasAiEffects(effects: AiEffects): boolean {
  return (
    effects.memberships > 0 ||
    [
      effects.concepts,
      effects.relations,
      effects.relationTypes,
      effects.maps,
      effects.mapGroups,
    ].some((group) => group.added + group.updated + group.removed > 0)
  )
}

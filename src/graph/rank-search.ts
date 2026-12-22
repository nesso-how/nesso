export const normalizeSearchText = (value: string) =>
  value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

export function rankSearch<T extends { readonly notes?: string }>(
  items: readonly T[],
  query: string | undefined,
  getLabel: (item: T) => string,
): readonly T[] {
  const text = normalizeSearchText(query ?? '')
  if (!text) return items
  const tokens = text.split(/\s+/)
  const score = (item: T) => {
    const label = normalizeSearchText(getLabel(item))
    if (label === text) return 5
    if (label.startsWith(text)) return 4
    if (label.includes(text)) return 3
    if (tokens.every((token) => label.includes(token))) return 2
    const notes = normalizeSearchText(item.notes ?? '')
    return tokens.every((token) => label.includes(token) || notes.includes(token)) ? 1 : 0
  }
  return items
    .map((item) => ({ item, score: score(item) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item)
}

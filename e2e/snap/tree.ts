export type AxValue = { readonly value?: unknown }
export type AxNode = {
  readonly nodeId: string
  readonly ignored?: boolean
  readonly role?: AxValue
  readonly name?: AxValue
  readonly value?: AxValue
  readonly properties?: readonly { readonly name: string; readonly value: AxValue }[]
  readonly childIds?: readonly string[]
  readonly parentId?: string
}
export type TreeEntry<T extends AxNode> = {
  readonly depth: number
  readonly role: string
  readonly name: string
  readonly line: string
  readonly node: T
}

const hidden = new Set(['InlineTextBox', 'LineBreak'])
const transparent = new Set([
  'generic',
  'none',
  'GenericContainer',
  'LayoutTable',
  'LayoutTableRow',
])
const flags = [
  'focused',
  'disabled',
  'selected',
  'pressed',
  'required',
  'readonly',
  'modal',
  'busy',
]
const text = (value: AxValue | undefined) =>
  value?.value === undefined || value.value === null ? '' : String(value.value).trim()
const truncate = (value: string) => (value.length > 200 ? `${value.slice(0, 199)}…` : value)

const states = (node: AxNode) => {
  const properties = new Map(node.properties?.map(({ name, value }) => [name, value.value]))
  const result = flags.filter((flag) => properties.get(flag) === true)
  const checked = properties.get('checked')
  if (checked === 'true' || checked === true) result.push('checked')
  if (checked === 'mixed') result.push('mixed')
  const expanded = properties.get('expanded')
  if (expanded !== undefined) result.push(expanded ? 'expanded' : 'collapsed')
  if (properties.get('invalid') === 'true') result.push('invalid')
  const level = properties.get('level')
  if (text(node.role) === 'heading' && typeof level === 'number') result.push(`level ${level}`)
  return result
}

export function flattenTree<T extends AxNode>(nodes: readonly T[]): TreeEntry<T>[] {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]))
  const children = new Set(nodes.flatMap((node) => node.childIds ?? []))
  const entries: TreeEntry<T>[] = []
  const visit = (node: T, depth: number, label: string) => {
    const role = text(node.role)
    const name = text(node.name)
    if (hidden.has(role)) return
    const shown =
      !node.ignored &&
      !(transparent.has(role) && !name) &&
      !(role === 'StaticText' && (!name || label.includes(name)))
    if (shown) {
      const value = text(node.value)
      const details = states(node)
      entries.push({
        depth,
        role,
        name,
        node,
        line: `${'  '.repeat(depth)}${role}${name ? ` ${JSON.stringify(name)}` : ''}${value && value !== name ? ` value=${JSON.stringify(truncate(value))}` : ''}${details.length ? ` [${details.join(', ')}]` : ''}`,
      })
    }
    for (const id of node.childIds ?? []) {
      const child = byId.get(id)
      if (child) visit(child, shown ? depth + 1 : depth, shown ? name : label)
    }
  }
  for (const node of nodes) if (!node.parentId && !children.has(node.nodeId)) visit(node, 0, '')
  return entries
}

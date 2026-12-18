export type GraphOverlay = {
  readonly filtered: ReadonlySet<string> | null
  readonly focus: ReadonlySet<string> | null
  readonly hidden: ReadonlySet<string>
  readonly outlines: readonly {
    readonly id: string
    readonly color: string
    readonly members: ReadonlySet<string>
  }[]
  readonly unmapped: ReadonlySet<string>
}

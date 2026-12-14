export type GraphOverlay = {
  readonly focus: ReadonlySet<string> | null
  readonly outlines: readonly {
    readonly id: string
    readonly color: string
    readonly members: ReadonlySet<string>
  }[]
  readonly unmapped: ReadonlySet<string>
}

import type { ExtensionState } from '@nesso-how/plugin'
import { MarkdownInput } from '@nesso-how/ui'
import { cues } from '../cues.ts'
import type { messages } from '../i18n.ts'

export function Recall({
  current,
  state,
  t,
  revealed,
}: {
  current: ExtensionState['mapGraph']['concepts'][number]
  state: ExtensionState
  t: (typeof messages)[keyof typeof messages]
  revealed: boolean
}) {
  const items = cues(current.id, state)
  const labels = new Map(state.mapGraph.concepts.map(({ id, label }) => [id, label]))
  const notes = current.notes?.trim()
  const self = <span>{current.label}</span>
  return (
    <>
      <p className="review-prompt">{!items.length ? t.prompt : notes ? t.explainAll : t.recall}</p>
      {items.length > 0 && (
        <section className="review-connections">
          {items.map(({ key, outgoing, label, others }) => {
            const other = revealed ? (
              <span className="review-revealed">
                {others.map((id) => labels.get(id)).join(', ')}
              </span>
            ) : (
              <span className="review-blank">?</span>
            )
            return (
              <div className="review-relation" key={key}>
                {outgoing ? self : other}
                <span className="review-predicate">{label} →</span>
                {outgoing ? other : self}
              </div>
            )
          })}
        </section>
      )}
      {revealed && <Notes notes={notes} label={current.label} t={t} />}
    </>
  )
}

function Notes({
  notes,
  label,
  t,
}: {
  notes: string | undefined
  label: string
  t: (typeof messages)[keyof typeof messages]
}) {
  return (
    <div className="review-answer review-revealed">
      {notes ? (
        <MarkdownInput
          className="review-reference min-h-0 overflow-visible border-0 bg-transparent p-0"
          aria-label={label}
          value={notes}
          onChange={() => {}}
          readOnly
          history={false}
        />
      ) : (
        <p className="review-reference">{t.noReference}</p>
      )}
    </div>
  )
}

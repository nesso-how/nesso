import { useRef, type RefObject } from 'react'
import { PluginContent, useMediaQuery } from '@nesso-how/ui'
import type { ActionState } from '@nesso-how/plugin'
import type { Review } from '../scheduler.ts'
import type { messages } from '../i18n.ts'
import { ConceptDot } from './concept-dot.tsx'
import { formatInterval } from './format.ts'
import { Prompt, Reference } from './reference.tsx'
import { useSwipeRating } from './swipe.ts'

export function StudyCard({
  state,
  current,
  session,
  previews,
  time,
  t,
  heading,
  ready,
  onReveal,
  onRate,
}: {
  state: ActionState
  current: ActionState['mapGraph']['concepts'][number]
  session: NonNullable<ReturnType<Review['getSnapshot']>['session']>
  previews: ReturnType<Review['preview']>
  time: Date
  t: (typeof messages)[keyof typeof messages]
  heading: RefObject<HTMLHeadingElement | null>
  ready: boolean
  onReveal: () => void
  onRate: (grade: 1 | 3) => void
}) {
  const card = useRef<HTMLDivElement>(null)
  const compact = useMediaQuery('(pointer: coarse) and (max-width: 767px)')
  const { revealed, index, ids } = session
  useSwipeRating(card, compact && revealed && ready, onRate)
  return (
    <div className={`review-deck${index + 1 < ids.length ? ' has-next' : ''}`}>
      <PluginContent
        ref={card}
        key={current.id}
        className="review-study nesso-scroll"
        onClick={compact && !revealed && ready ? onReveal : undefined}
      >
        {revealed && (
          <div className="review-verdicts" aria-hidden="true">
            {previews
              .filter(({ grade }) => grade === 1 || grade === 3)
              .map(({ grade, card }) => (
                <span key={grade} className={`review-verdict review-verdict-${grade}`}>
                  {grade === 1 ? t.again : t.good} · {formatInterval(card.dueAt, time, t)}
                </span>
              ))}
          </div>
        )}
        <p className="review-step">
          {index + 1} / {ids.length}
        </p>
        <div className="review-progress" aria-hidden="true">
          <span style={{ transform: `scaleX(${index / ids.length})` }} />
        </div>
        <div className="review-question">
          <ConceptDot color={current.color} />
          <h1 ref={heading} tabIndex={-1}>
            {current.label}
          </h1>
        </div>
        {revealed ? (
          <Reference current={current} state={state} t={t} />
        ) : (
          <Prompt current={current} state={state} t={t} />
        )}
      </PluginContent>
    </div>
  )
}

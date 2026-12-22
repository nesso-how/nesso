import { Button } from '@nesso-how/ui'
import { ArrowRight, GraduationCap, Laptop, Map as MapIcon, Waypoints } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { IntroDescription } from '@/components/app/IntroDescription'
import { useDark } from './dark'

const points = [
  [MapIcon, 'introCompactMapsTitle', 'introCompactMaps'],
  [Waypoints, 'introCompactConceptsTitle', 'introCompactConcepts'],
  [GraduationCap, 'introCompactReviewTitle', 'introCompactReview'],
] as const

export function CompactIntro({ onFinish }: { onFinish: () => void }) {
  const t = useTranslation()
  const dark = useDark()
  return (
    <section className="intro compact-intro" aria-labelledby="compact-intro-title">
      <div className="compact-intro-scroll nesso-scroll">
        <div className="compact-intro-content">
          <header className="compact-intro-heading">
            <img
              className="compact-intro-icon"
              src={dark ? '/icon-dark.svg' : '/icon.svg'}
              width="56"
              height="56"
              alt="Nesso"
            />
            <h1 id="compact-intro-title">{t('introCompactTitle')}</h1>
          </header>
          <IntroDescription>{t('introCompactDescription')}</IntroDescription>
          <ul className="compact-intro-points">
            {points.map(([Icon, title, description]) => (
              <li key={title}>
                <Icon aria-hidden="true" />
                <div>
                  <h2>{t(title)}</h2>
                  <p>{t(description)}</p>
                </div>
              </li>
            ))}
          </ul>
          {!window.nessoMenu && (
            <aside className="compact-intro-desktop">
              <Laptop aria-hidden="true" />
              <div>
                <h2>{t('introCompactDesktopTitle')}</h2>
                <p>{t('introCompactDesktopNote')}</p>
              </div>
            </aside>
          )}
        </div>
      </div>
      <footer className="compact-intro-footer">
        <Button onClick={onFinish}>
          {t('introExplore')}
          <ArrowRight aria-hidden="true" />
        </Button>
      </footer>
    </section>
  )
}

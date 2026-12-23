import { useEffect, useRef } from 'react'
import { config } from '../config'
import './Portfolio.css'

// Logos are private content served by the API, so their paths are relative to it.
const logoSource = url => url.startsWith('/') ? `${config.interviewApiBaseUrl}${url}` : url

const CompanyIcon = ({ company, className = '' }) => (
  <span className={`company-icon${company.logoBackground === 'dark' ? ' logo-dark' : ''} ${className}`} aria-hidden="true">
    {company.logoUrl ? (
      <img
        alt=""
        onError={event => {
          event.currentTarget.hidden = true
          event.currentTarget.nextElementSibling.hidden = false
        }}
        src={logoSource(company.logoUrl)}
      />
    ) : null}
    <span hidden={Boolean(company.logoUrl)}>{company.mark}</span>
  </span>
)

const CompanyPanel = ({ company, panelRef }) => (
  <section className="company-entry" ref={panelRef}>
    <div className="company-detail-header">
      <CompanyIcon company={company} />
      <div>
        <h3>{company.name}</h3>
        <p className="company-role">{company.role}</p>
        <p className="company-period">{company.period}</p>
      </div>
    </div>
    <p className="company-summary">{company.summary}</p>
    <ul className="company-highlights">
      {company.highlights.map(highlight => <li key={highlight}>{highlight}</li>)}
    </ul>
    <div className="technology-list" aria-label="Technologies">
      {company.technologies.map(technology => <span key={technology}>{technology}</span>)}
    </div>
  </section>
)

const Portfolio = ({ portfolio, chapters, error, selection, onSelect }) => {
  const activePanelRef = useRef(null)
  const tabsRef = useRef(null)
  const activeChapter = chapters.find(chapter => chapter.id === selection?.chapterId) ?? chapters[0]
  const activeCompanyId = selection?.companyId ?? activeChapter?.companies[0].id

  useEffect(() => {
    if (!selection) return
    activePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    // On narrow screens the tab bar scrolls sideways too.
    const tab = tabsRef.current?.querySelector('[aria-selected="true"]')
    if (tab) tabsRef.current.scrollTo({ left: tab.offsetLeft - (tabsRef.current.clientWidth - tab.offsetWidth) / 2, behavior: 'smooth' })
  }, [selection])

  if (error) return <aside className="portfolio-panel portfolio-status">{error}</aside>
  if (!portfolio) return <aside className="portfolio-panel portfolio-status">Loading profile…</aside>

  return (
    <section className="portfolio-panel" aria-label="Professional profile">
      <header className="portfolio-header">
        <p className="portfolio-eyebrow">Professional profile</p>
        <h1>{portfolio.profile.name}</h1>
        <p className="portfolio-title">{portfolio.profile.title}</p>
        <p className="portfolio-intro">{portfolio.profile.intro}</p>
      </header>

      <div className="portfolio-tabs" ref={tabsRef} role="tablist" aria-label="Career chapters">
        {chapters.map(chapter => (
          <button
            aria-controls={`${chapter.id}-panel`}
            aria-selected={chapter.id === activeChapter.id}
            className={`portfolio-tab${chapter.id === activeChapter.id ? ' is-active' : ''}`}
            id={`${chapter.id}-tab`}
            key={chapter.id}
            onClick={() => onSelect(chapter.id)}
            role="tab"
            type="button"
          >
            <CompanyIcon company={chapter.companies[0]} className="company-icon-tab" />
            {chapter.name}
          </button>
        ))}
      </div>

      {activeChapter && (
        <article
          aria-labelledby={`${activeChapter.id}-tab`}
          className="company-detail"
          id={`${activeChapter.id}-panel`}
          role="tabpanel"
        >
          <h2 className="selected-category">Selected career chapter: {activeChapter.name}</h2>
          {activeChapter.companies.map(company => (
            <CompanyPanel
              company={company}
              key={company.id}
              panelRef={company.id === activeCompanyId ? activePanelRef : undefined}
            />
          ))}
        </article>
      )}

      <p className="portfolio-disclaimer">{portfolio.profile.disclaimer}</p>
    </section>
  )
}

export default Portfolio

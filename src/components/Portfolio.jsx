import { useEffect, useState } from 'react'
import { config } from '../config'
import './Portfolio.css'

const Portfolio = () => {
  const [portfolio, setPortfolio] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const loadPortfolio = async () => {
      try {
        const response = await fetch(`${config.interviewApiBaseUrl}/Portfolio`)
        if (!response.ok) throw new Error('Unable to load profile details.')
        setPortfolio(await response.json())
      } catch (loadError) {
        console.error('Error loading portfolio:', loadError)
        setError('Profile details are temporarily unavailable.')
      }
    }

    if (config.interviewApiBaseUrl) loadPortfolio()
  }, [])

  if (error) return <aside className="portfolio-panel portfolio-status">{error}</aside>
  if (!portfolio) return <aside className="portfolio-panel portfolio-status">Loading profile…</aside>

  const companyGroups = portfolio.companies.reduce((groups, company) => {
    const category = company.category || 'Experience'
    groups[category] = [...(groups[category] || []), company]
    return groups
  }, {})

  return (
    <aside className="portfolio-panel" aria-label="Professional profile">
      <header className="portfolio-header">
        <p className="portfolio-eyebrow">Professional profile</p>
        <h1>{portfolio.profile.name}</h1>
        <p className="portfolio-title">{portfolio.profile.title}</p>
        <p className="portfolio-intro">{portfolio.profile.intro}</p>
      </header>

      <div className="portfolio-groups">
        {Object.entries(companyGroups).map(([category, companies]) => (
          <section className="portfolio-group" key={category}>
            <h2 className="portfolio-group-title">{category}</h2>
            <div className="portfolio-companies">
              {companies.map(company => (
                <article className="company-card" key={company.id}>
                  <div className="company-card-heading">
                    <span className="company-mark" aria-hidden="true">{company.mark}</span>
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
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>

      <p className="portfolio-disclaimer">{portfolio.profile.disclaimer}</p>
    </aside>
  )
}

export default Portfolio
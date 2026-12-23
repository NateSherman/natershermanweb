// Helpers for the portfolio document served by the API. No personal content belongs in this repo.

const CONSULTING_CATEGORY = 'Consulting work'
const CONSULTING_CHAPTER_ID = 'consulting-work'

// One tab per job; consulting companies share a tab.
export function buildChapters(portfolio) {
  const companies = portfolio?.companies ?? []
  const consulting = companies.filter(company => company.category === CONSULTING_CATEGORY)
  const jobs = companies
    .filter(company => company.category !== CONSULTING_CATEGORY)
    .map(company => ({ id: company.id, name: company.name, companies: [company] }))
  return consulting.length > 0
    ? [...jobs, { id: CONSULTING_CHAPTER_ID, name: CONSULTING_CATEGORY, companies: consulting }]
    : jobs
}

// Accepts a tab id or a company id. Returns what to call it and which tab and company to select.
export function resolveSelection(chapters, id) {
  for (const chapter of chapters) {
    if (chapter.id === id) return { id, name: chapter.name, chapterId: chapter.id, companyId: chapter.companies[0].id }
    const company = chapter.companies.find(item => item.id === id)
    if (company) return { id, name: company.name, chapterId: chapter.id, companyId: company.id }
  }
  return null
}

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Ids of the companies named in the text.
export function findMentions(portfolio, text) {
  return (portfolio?.companies ?? [])
    .filter(company => [company.name, ...(company.aliases ?? [])]
      .some(name => new RegExp(`(?<!\\w)${escapeRegExp(name)}(?!\\w)`, 'i').test(text)))
    .map(company => company.id)
}

import { useCallback, useEffect, useMemo, useState } from 'react'
import Chatbot from './components/Chatbot'
import Portfolio from './components/Portfolio'
import { config } from './config'
import { buildChapters, resolveSelection } from './portfolio'
import './App.css'

function App() {
  const [portfolio, setPortfolio] = useState(null)
  const [selection, setSelection] = useState(null)
  const [error, setError] = useState('')
  const chapters = useMemo(() => buildChapters(portfolio), [portfolio])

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
    loadPortfolio()
  }, [])

  const showPortfolio = useCallback(id => {
    const next = resolveSelection(chapters, id)
    if (next) setSelection(next)
  }, [chapters])

  return (
    <div className="app">
      <div className="app-content">
        <Chatbot portfolio={portfolio} chapters={chapters} onShowPortfolio={showPortfolio} />
        <Portfolio portfolio={portfolio} chapters={chapters} error={error} selection={selection} onSelect={showPortfolio} />
      </div>
    </div>
  )
}

export default App

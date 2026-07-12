import { useState } from 'react'
import { AppStateProvider } from './state/AppState'
import { SettingsPage } from './pages/SettingsPage'
import { SoundsPage } from './pages/SoundsPage'
import { Toasts } from './components/Toasts'
import { FeedbackWarning } from './components/FeedbackWarning'

type Page = 'soundboard' | 'sounds' | 'settings'

const NAV: Array<{ id: Page; label: string; icon: string }> = [
  { id: 'soundboard', label: 'Soundboard', icon: '🎛️' },
  { id: 'sounds', label: 'Sounds', icon: '📚' },
  { id: 'settings', label: 'Audio settings', icon: '🎚️' }
]

export default function App({ initialPage }: { initialPage?: string | null }): React.JSX.Element {
  const start: Page = NAV.some((n) => n.id === initialPage) ? (initialPage as Page) : 'soundboard'
  return (
    <AppStateProvider>
      <Shell initialPage={start} />
    </AppStateProvider>
  )
}

function Shell({ initialPage }: { initialPage: Page }): React.JSX.Element {
  const [page, setPage] = useState<Page>(initialPage)

  return (
    <div className="shell">
      <nav className="sidebar">
        <div className="brand">
          <span className="brand-icon">🔊</span> Soundboard
        </div>
        {NAV.map((item) => (
          <button
            key={item.id}
            className={`nav-item ${page === item.id ? 'active' : ''}`}
            onClick={() => setPage(item.id)}
          >
            <span className="nav-icon">{item.icon}</span>
            {item.label}
          </button>
        ))}
      </nav>
      <main className="content">
        <FeedbackWarning />
        {page === 'soundboard' && <Placeholder title="Soundboard" milestone="M3" />}
        {page === 'sounds' && <SoundsPage />}
        {page === 'settings' && <SettingsPage />}
      </main>
      <Toasts />
    </div>
  )
}

function Placeholder({ title, milestone }: { title: string; milestone: string }): React.JSX.Element {
  return (
    <div className="page">
      <h1>{title}</h1>
      <p className="hint">Arrives in {milestone}.</p>
    </div>
  )
}

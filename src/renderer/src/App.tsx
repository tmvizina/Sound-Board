import { useState } from 'react'
import { AppStateProvider } from './state/AppState'
import { SettingsPage } from './pages/SettingsPage'
import { SoundsPage } from './pages/SoundsPage'
import { SoundboardPage } from './pages/SoundboardPage'
import { OverviewPage } from './pages/OverviewPage'
import { TransmitPage } from './pages/TransmitPage'
import { Toasts } from './components/Toasts'
import { FeedbackWarning } from './components/FeedbackWarning'
import { TransmitBar } from './components/TransmitBar'

type Page = 'soundboard' | 'overview' | 'sounds' | 'transmit' | 'settings'

const NAV: Array<{ id: Page; label: string; icon: string }> = [
  { id: 'soundboard', label: 'Soundboard', icon: '🎛️' },
  { id: 'overview', label: 'All slots', icon: '🗺️' },
  { id: 'sounds', label: 'Sounds', icon: '📚' },
  { id: 'transmit', label: 'Push-to-talk', icon: '🎙️' },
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
        {/* A held push-to-talk key is invisible everywhere else — the bar
            keeps it on screen whatever page is open. */}
        <TransmitBar />
      </nav>
      {/* The overview is a fill-the-box wall view: flex column, no scrolling,
          so the 72-slot board absorbs whatever space the banner leaves. */}
      <main className={`content ${page === 'overview' ? 'content-fill' : ''}`}>
        <FeedbackWarning />
        {page === 'soundboard' && <SoundboardPage />}
        {page === 'overview' && <OverviewPage />}
        {page === 'sounds' && <SoundsPage />}
        {page === 'transmit' && <TransmitPage />}
        {page === 'settings' && <SettingsPage />}
      </main>
      <Toasts />
    </div>
  )
}

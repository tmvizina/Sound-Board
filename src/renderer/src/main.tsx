import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { runSelfTest } from './selftest'
import './styles/global.css'

async function boot(): Promise<void> {
  const flags = await window.soundboard.app.getLaunchFlags()
  if (flags.selfTest) {
    // Self-test mode: no UI, run the automated audio-graph check and exit.
    await runSelfTest()
    return
  }
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App initialPage={flags.initialPage} />
    </React.StrictMode>
  )
}

void boot()

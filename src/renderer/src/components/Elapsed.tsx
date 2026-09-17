import { useEffect, useState } from 'react'

/** mm:ss since a push-to-talk latch went live; nothing when it isn't. */
export function Elapsed({ since }: { since: number | null }): React.JSX.Element | null {
  const [, tick] = useState(0)

  useEffect(() => {
    if (since === null) return
    const timer = window.setInterval(() => tick((n) => n + 1), 1000)
    return () => window.clearInterval(timer)
  }, [since])

  if (since === null) return null
  const seconds = Math.max(0, Math.floor((Date.now() - since) / 1000))
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
  const ss = String(seconds % 60).padStart(2, '0')
  return <span className="transmit-elapsed">{`${mm}:${ss}`}</span>
}

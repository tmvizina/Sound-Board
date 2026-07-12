import { useEffect, useRef } from 'react'

/**
 * Live level meter driven by rAF polling of an AnalyserNode-backed getter
 * (spec §3.1: meters are required). Animates its own DOM directly — no React
 * state — so 60fps metering never re-renders the tree.
 */
export function Meter({
  read,
  label
}: {
  read: () => { rms: number; peak: number }
  label: string
}): React.JSX.Element {
  const fillRef = useRef<HTMLDivElement>(null)
  const peakRef = useRef<HTMLDivElement>(null)
  const holdRef = useRef(0)

  useEffect(() => {
    let raf = 0
    const tick = (): void => {
      const { rms, peak } = read()
      // Perceptual-ish scaling: full mix RMS ~0.35 should read near the top.
      const level = Math.min(1, rms * 2.6)
      holdRef.current = Math.max(holdRef.current * 0.96, Math.min(1, peak * 2.6))
      if (fillRef.current) fillRef.current.style.width = `${(level * 100).toFixed(1)}%`
      if (peakRef.current) peakRef.current.style.left = `${(holdRef.current * 100).toFixed(1)}%`
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [read])

  return (
    <div className="meter">
      <span className="meter-label">{label}</span>
      <div className="meter-track">
        <div ref={fillRef} className="meter-fill" />
        <div ref={peakRef} className="meter-peak" />
      </div>
    </div>
  )
}

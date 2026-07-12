import { useAppState } from '../state/AppState'

/** Non-blocking notification stack (spec §3.6): bottom-right, auto-expiring. */
export function Toasts(): React.JSX.Element {
  const { toasts, dismissToast } = useAppState()
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`} onClick={() => dismissToast(t.id)}>
          {t.message}
        </div>
      ))}
    </div>
  )
}

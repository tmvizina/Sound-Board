import type { Layer } from '../../../shared/types'

/**
 * Modifier layer controls (spec §7.2). IMPORTANT SEMANTICS: these buttons
 * change which layer is *displayed and edited* in the UI only. At playback
 * time the physical modifier keys held with the numpad key pick the layer —
 * these buttons never remap what unmodified hotkeys do.
 */
const MODS = ['ctrl', 'shift', 'alt'] as const
type Mod = (typeof MODS)[number]

export function toggleMod(layer: Layer, mod: Mod): Layer {
  const mods = new Set<string>(layer === 'none' ? [] : layer.split('+'))
  if (mods.has(mod)) mods.delete(mod)
  else mods.add(mod)
  const ordered = MODS.filter((m) => mods.has(m))
  return (ordered.length === 0 ? 'none' : ordered.join('+')) as Layer
}

export function layerLabel(layer: Layer): string {
  if (layer === 'none') return 'Base'
  return layer
    .split('+')
    .map((m) => m.charAt(0).toUpperCase() + m.slice(1))
    .join(' + ')
}

export function LayerBar({
  layer,
  onChange
}: {
  layer: Layer
  onChange: (layer: Layer) => void
}): React.JSX.Element {
  const active = new Set<string>(layer === 'none' ? [] : layer.split('+'))
  return (
    <div className="layer-bar">
      <button
        className={`layer-btn ${layer === 'none' ? 'on' : ''}`}
        onClick={() => onChange('none')}
      >
        None
      </button>
      {MODS.map((mod) => (
        <button
          key={mod}
          className={`layer-btn ${active.has(mod) ? 'on' : ''}`}
          onClick={() => onChange(toggleMod(layer, mod))}
        >
          {mod.charAt(0).toUpperCase() + mod.slice(1)}
        </button>
      ))}
    </div>
  )
}

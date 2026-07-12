import { useEffect, useState } from 'react'
import type { SoundInfo } from '../../../shared/types'
import { getImageUrl } from '../state/imageCache'

/** Blob URL for a sound's custom key image, or null while loading / if unset. */
export function useSoundImageUrl(sound: SoundInfo): string | null {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    if (sound.imagePath) {
      void getImageUrl(sound.id, sound.imagePath).then((u) => {
        if (alive) setUrl(u)
      })
    } else {
      setUrl(null)
    }
    return () => {
      alive = false
    }
  }, [sound.id, sound.imagePath])

  return url
}

/** Small visual for a sound: custom image if set, else emoji, else a note. */
export function SoundThumb({ sound, size = 34 }: { sound: SoundInfo; size?: number }): React.JSX.Element {
  const url = useSoundImageUrl(sound)

  if (url) {
    return (
      <img
        src={url}
        alt=""
        style={{ width: size, height: size, borderRadius: 6, objectFit: 'cover' }}
        draggable={false}
      />
    )
  }
  return (
    <span style={{ fontSize: size * 0.62, lineHeight: `${size}px`, width: size, textAlign: 'center' }}>
      {sound.emoji || '🎵'}
    </span>
  )
}

/** Blob-URL cache for key images (loaded over IPC; file:// is blocked by CSP). */
const cache = new Map<string, string>()

export async function getImageUrl(id: string, imagePath: string): Promise<string | null> {
  const key = `${id}:${imagePath}`
  const hit = cache.get(key)
  if (hit) return hit
  const bytes = await window.soundboard.sounds.readImage(id)
  if (!bytes) return null
  const url = URL.createObjectURL(new Blob([bytes]))
  cache.set(key, url)
  return url
}

export function invalidateImages(id: string): void {
  for (const [key, url] of cache) {
    if (key.startsWith(`${id}:`)) {
      URL.revokeObjectURL(url)
      cache.delete(key)
    }
  }
}

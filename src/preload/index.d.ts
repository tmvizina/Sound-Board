import type { SoundboardApi } from './index'

declare global {
  interface Window {
    soundboard: SoundboardApi
  }
}

export {}

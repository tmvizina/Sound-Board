import { AudioEngine } from './AudioEngine'

/** The app-wide engine singleton. One AudioContext for the whole app. */
export const audioEngine = new AudioEngine()

/** Sound id used for the bundled test clip (never collides with UUIDs). */
export const TEST_CLIP_ID = '__test-clip__'

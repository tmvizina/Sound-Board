// Generates resources/test-clip.wav — the bundled test tone used by M0, the
// settings page test-play button, and the self-test. Two-note chime, 16-bit
// PCM mono 44.1kHz, ~1.2s. Run: node scripts/generate-test-clip.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SAMPLE_RATE = 44100
const DURATION = 1.2
const samples = Math.floor(SAMPLE_RATE * DURATION)
const data = new Float64Array(samples)

function addNote(freq, start, length, amp) {
  const s0 = Math.floor(start * SAMPLE_RATE)
  const n = Math.floor(length * SAMPLE_RATE)
  for (let i = 0; i < n && s0 + i < samples; i++) {
    const t = i / SAMPLE_RATE
    const attack = Math.min(1, t / 0.015)
    const decay = Math.exp(-3.2 * t)
    // fundamental + a quiet octave for a bell-ish timbre
    const v = Math.sin(2 * Math.PI * freq * t) + 0.35 * Math.sin(2 * Math.PI * freq * 2 * t)
    data[s0 + i] += v * amp * attack * decay
  }
}

addNote(660, 0.0, 0.7, 0.4)
addNote(880, 0.35, 0.85, 0.4)

// normalize to -3 dBFS
let peak = 0
for (const v of data) peak = Math.max(peak, Math.abs(v))
const scale = peak > 0 ? 0.7 / peak : 1

const pcm = Buffer.alloc(samples * 2)
for (let i = 0; i < samples; i++) {
  pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, data[i] * scale)) * 32767), i * 2)
}

const header = Buffer.alloc(44)
header.write('RIFF', 0)
header.writeUInt32LE(36 + pcm.length, 4)
header.write('WAVE', 8)
header.write('fmt ', 12)
header.writeUInt32LE(16, 16) // fmt chunk size
header.writeUInt16LE(1, 20) // PCM
header.writeUInt16LE(1, 22) // mono
header.writeUInt32LE(SAMPLE_RATE, 24)
header.writeUInt32LE(SAMPLE_RATE * 2, 28) // byte rate
header.writeUInt16LE(2, 32) // block align
header.writeUInt16LE(16, 34) // bits per sample
header.write('data', 36)
header.writeUInt32LE(pcm.length, 40)

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'test-clip.wav')
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, Buffer.concat([header, pcm]))
console.log(`wrote ${out} (${header.length + pcm.length} bytes)`)

// Runs the built app in self-test mode (SOUNDBOARD_SELFTEST=1) and mirrors
// its output. Exit code 0 = all required audio-spine stages passed.
// Usage: npm run selftest   (builds first)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const electron = require('electron') // path to electron.exe
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const child = spawn(electron, ['.'], {
  cwd: root,
  env: { ...process.env, SOUNDBOARD_SELFTEST: '1' },
  stdio: 'inherit'
})

const timeout = setTimeout(() => {
  console.error('[selftest] timed out after 60s')
  child.kill()
  process.exitCode = 1
}, 60_000)

child.on('exit', (code) => {
  clearTimeout(timeout)
  console.log(`[selftest] electron exited with code ${code}`)
  process.exitCode = code ?? 1
})

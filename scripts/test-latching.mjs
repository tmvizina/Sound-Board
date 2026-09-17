// Push-to-talk latch logic check (dev tooling, runs anywhere — no display,
// no Windows, no real keyboard).
//
// The real src/main/transmit.ts is bundled and driven against a FAKE native
// key driver that echoes every posted key back through the hook, exactly as
// Windows does. That echo is the part that's easy to get wrong: suppressing
// it too broadly eats the user's own key-up and kills every second toggle.
//
// Usage: npm run test:latching
import esbuild from 'esbuild'
import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
// Bundled inside the project so the module's own createRequire('uiohook-napi')
// resolves to the real package path, which is what the fake is keyed on.
const bundlePath = join(root, 'node_modules', '.cache', 'soundboard-transmit-test.cjs')

await esbuild.build({
  entryPoints: [join(root, 'src/main/transmit.ts')],
  outfile: bundlePath,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['electron', 'uiohook-napi'],
  logLevel: 'warning'
})

const require = createRequire(join(root, 'noop.cjs'))

const posted = []
const uIOhook = new EventEmitter()
uIOhook.start = () => {}
uIOhook.stop = () => {}
uIOhook.keyToggle = (keycode, direction) => {
  posted.push(`${keycode}:${direction}`)
  // Windows feeds injected events straight back into the hook.
  setImmediate(() =>
    uIOhook.emit(direction === 'down' ? 'keydown' : 'keyup', {
      keycode,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false
    })
  )
}
const nativePath = require.resolve('uiohook-napi')
require.cache[nativePath] = {
  id: nativePath,
  filename: nativePath,
  loaded: true,
  exports: { uIOhook }
}

const transmit = require(bundlePath)

const CAPS = 58
const TILDE = 41
const V = 47
const B = 48
const F5 = 63

const key = (keycode, mods = {}) => ({
  keycode,
  ctrlKey: mods.ctrl === true,
  shiftKey: mods.shift === true,
  altKey: mods.alt === true,
  metaKey: false
})
const tap = (keycode, mods) => {
  uIOhook.emit('keydown', key(keycode, mods))
  uIOhook.emit('keyup', key(keycode, mods))
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const drain = () => new Promise((resolve) => setImmediate(() => setImmediate(resolve)))

const config = (over = {}) => ({
  channels: {
    local: {
      enabled: true,
      toggleKey: { keycode: CAPS },
      pttKey: { keycode: TILDE },
      autoReleaseSeconds: 0
    },
    discord: {
      enabled: true,
      toggleKey: { keycode: F5, ctrl: true },
      pttKey: { keycode: V },
      autoReleaseSeconds: 0
    }
  },
  exclusive: over.exclusive === true,
  restoreCapsLock: over.restoreCapsLock !== false
})

const checks = []
const check = (name, ok) => checks.push([name, ok])
const latched = (id) => transmit.getTransmitState().channels[id].latched

transmit.setTransmitConfig(config())

// Caps Lock latches: caps is tapped back first, then the held key goes down.
posted.length = 0
tap(CAPS)
await drain()
check('caps tapped back, then ptt key held', posted.join(' ') === `${CAPS}:down ${CAPS}:up ${TILDE}:down`)
check('local latched', latched('local') === true)

// Our own echoes must not re-enter the toggle handler.
await wait(150)
check('echo did not flap the latch', latched('local') === true)

// One physical press is one toggle, whatever autorepeat does.
posted.length = 0
uIOhook.emit('keydown', key(CAPS))
uIOhook.emit('keydown', key(CAPS))
uIOhook.emit('keydown', key(CAPS))
await drain()
check('autorepeat toggles once', latched('local') === false)
check('ptt key released', posted.includes(`${TILDE}:up`))
uIOhook.emit('keyup', key(CAPS))
await wait(150)

// Modifier combos match exactly: Ctrl+F5 fires, a bare F5 does not.
posted.length = 0
tap(F5)
await drain()
check('bare F5 ignored', latched('discord') === false)
tap(F5, { ctrl: true })
await drain()
check('ctrl+F5 latched discord', latched('discord') === true)
check('discord ptt key held', posted.includes(`${V}:down`))
await wait(150)

// Changing an unrelated setting must never drop a live transmit.
transmit.setTransmitConfig(config({ exclusive: true }))
check('unrelated config change keeps discord live', latched('discord') === true)

// Exclusive mode: the other channel is released before this one opens.
transmit.setLatched('local', false)
posted.length = 0
transmit.setLatched('local', true)
check('exclusive released discord', latched('discord') === false)
check('exclusive latched local', latched('local') === true)
check(
  'other key released before this one is pressed',
  posted.indexOf(`${V}:up`) < posted.indexOf(`${TILDE}:down`)
)

// Rebinding mid-latch releases the key that is really held, not the new one.
posted.length = 0
const rebound = config({ exclusive: true })
rebound.channels.local.pttKey = { keycode: V }
transmit.setTransmitConfig(rebound)
check('rebind released the old key', posted.includes(`${TILDE}:up`))
check('rebind dropped the latch', latched('local') === false)

// Auto-release safety timer.
const timed = config()
timed.channels.local.autoReleaseSeconds = 1
transmit.setTransmitConfig(timed)
transmit.setLatched('local', true)
check('timed latch on', latched('local') === true)
await wait(1300)
check('auto-released after 1s', latched('local') === false)

// Typing suppression: printable toggle keys go quiet while a text field in
// the app has focus; Caps Lock stays live so a latch is always releasable.
const typing = config()
typing.channels.discord.toggleKey = { keycode: B }
transmit.setTransmitConfig(typing)
transmit.setLatched('local', false)
transmit.setLatched('discord', false)
transmit.setTransmitSuspended(true)
tap(B)
await drain()
check('printable toggle ignored while typing', latched('discord') === false)
tap(CAPS)
await drain()
check('caps lock still toggles while typing', latched('local') === true)
transmit.setTransmitSuspended(false)

// Shutdown must never leave a key held down.
posted.length = 0
transmit.shutdownTransmit()
check('shutdown released the held key', posted.includes(`${TILDE}:up`))
check('shutdown cleared the latches', latched('local') === false)

let failed = 0
for (const [name, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) failed++
}
console.log(failed === 0 ? 'LATCHING TEST PASS' : `LATCHING TEST FAIL (${failed} of ${checks.length})`)
process.exit(failed === 0 ? 0 : 1)

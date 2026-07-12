# Soundboard Mixer

A Windows soundboard that **mixes your live microphone with clip playback** and routes the
combined stream to any output device — typically a **virtual audio cable** — so Discord, Zoom,
OBS, or a game hears your voice *and* your sounds together.

Numpad-driven: 9 keys × 8 modifier layers (None, Ctrl, Alt, Shift and combinations) = 72
bindable sounds, triggered globally from any application.

## Setup

```
npm install
npm run dev        # development (Vite HMR + Electron)
npm run typecheck  # strict TS across main/preload/renderer
npm run build      # compile to out/
npm run package    # Windows installer + portable in release/ (no admin needed)
npm run selftest   # automated audio-spine check (see below)
```

Stack: Electron + Vite + React + TypeScript (electron-vite, main/preload/renderer separation,
`contextIsolation` on, no Node in the renderer). All audio runs on Web Audio in the renderer —
there are no native audio dependencies.

## Routing walkthrough (the whole point)

1. **Install a virtual audio cable.** [VB-Audio Virtual Cable](https://vb-audio.com/Cable/) is
   free and battle-tested: download, extract, run the installer, reboot when asked. You get a
   pair of devices: **CABLE Input** (an output/playback device — things you *send into* the
   cable) and **CABLE Output** (a recording device — where the cable *comes back out*).
2. **In this app** (Audio settings page):
   - **Microphone** → your real microphone.
   - **Output device** → **CABLE Input (VB-Audio Virtual Cable)**.
3. **In Discord / Zoom / OBS / your game**: set the **microphone / audio input** to
   **CABLE Output (VB-Audio Virtual Cable)**.
4. Talk and hit numpad keys. The far side hears both. Use the settings page **Mic test** and
   **Play test clip** buttons plus the two live meters to confirm before you join a call.

Since the mix now goes to the cable instead of your speakers, enable **Local clip monitor** in
Audio settings to hear your own clips on your default output (clips only — never your own
voice, so there's no echo of yourself).

### Headphones / feedback note

If your output is real speakers (or you leave it on *System default*), your microphone can pick
the soundboard — or itself — back up and feed a loop into the mix. The app shows a warning when
the selected output doesn't look like a virtual cable. **Wear headphones**, or route to a
virtual cable as above.

### Latency

The engine uses a single low-latency Web Audio graph (`latencyHint: 'interactive'`); on Windows
shared-mode WASAPI this typically adds 20–40 ms, fine for live conversation. **Use a wired
microphone** — Bluetooth mics/headsets stack their own codec latency on top and can push you
into noticeable delay. Chromium's voice processing (echo cancellation, noise suppression,
auto-gain) is deliberately disabled on the mic: it would treat clip playback as echo and duck
or mangle the mix.

## Global hotkeys

- Numpad **1–9** trigger the base layer; hold **Ctrl / Alt / Shift** (in any combination) for
  the other layers. **Numpad 0 is reserved**: **Ctrl+Alt+Num0 = Stop All Sounds**, everywhere.
- **NumLock must be ON** — with it off, Windows sends navigation keys instead of numpad codes
  and shortcuts won't match.
- **Shift layers use a low-level keyboard listener, not RegisterHotKey.** Windows converts a
  NumLock-on Shift+numpad press into the key's navigation code with Shift stripped (Shift+Num7
  arrives as a bare Home), which an ordinary global shortcut can never distinguish from the
  real Home/arrow keys. The app instead listens at scancode level, where numpad keys are
  distinguishable, and resolves shift[+ctrl][+alt]+numpad presses itself — all nine keys work,
  including Shift+Num5, and the real navigation/arrow keys are never touched. One behavioral
  difference: unlike other layers, Shift-layer presses are **observed, not consumed** — the
  focused application still receives the navigation keystroke (e.g. a game may also see Home
  while Shift+Num7 plays). Keep NumLock ON: with it off, plain numpad presses produce these
  same codes and would trigger Shift-layer sounds.
- While the app is running, **registered combos are consumed system-wide** and won't reach
  other applications. Only combos actually bound to a sound are registered.
- If another app already owns a combo, the key shows a ⛔ badge (hotkey unavailable) instead of
  failing silently.
- Typing in the app's own text fields (alias, emoji, filter) temporarily suspends all global
  shortcuts so your keystrokes go into the field, not the board.
- The layer buttons under the grid change which layer you're *viewing/editing*. At playback
  time, the physical modifier keys you hold decide the layer.

## Sounds & data

- Import `.mp3` / `.wav` via the **Sounds** page (picker button or drag-and-drop). Files are
  **copied** into the app's sounds folder; duplicate names get `-1`, `-2`… suffixes; anything
  that isn't decodable audio is rejected outright.
- Each sound has an editable alias, an optional emoji, and an optional key image.
- If a file disappears from the sounds folder, its entry is flagged **file missing** with
  Relink/Remove options — other sounds keep playing.
- Data locations: in development, `<repo>/data/`; packaged builds use
  `%APPDATA%/soundboard/data/` (an installed app can't write to its own install directory).
  Settings, sounds metadata, and bindings live in `soundboard.json` (written atomically — a
  crash can't corrupt it).

## Verification tooling

- `npm run selftest` — launches the app headlessly-ish and checks the audio spine end to end:
  clip decode, labeled device enumeration, raw-constraint mic capture, signal at the mix bus,
  and (when a virtual cable pair is present) a full loopback: route the mix into the cable via
  `AudioContext.setSinkId()` and read it back from the cable's mic side like Discord would.
- `scripts/test-hotkeys.ps1` — launches the app, injects real Win32 numpad keystrokes while the
  window is unfocused, and asserts the global shortcuts fire.

## Architecture (short version)

- **Renderer**: `src/renderer/src/audio/AudioEngine.ts` — a framework-free class owning the one
  `AudioContext` and the graph `mic → gain → mute → mixBus ← clips → fade → sbGain`, then
  `mixBus → masterGain → analyser → destination`, routed with `AudioContext.setSinkId()` (with
  a hidden-`<audio>`-element fallback). React UI on top; meters poll analysers via rAF.
- **Main**: filesystem (scan/import/copy), atomic JSON persistence, `globalShortcut`
  registration with suspend/resume, dialogs, permission handlers (`media`,
  `speaker-selection`) without which device labels and `setSinkId` don't work.
- **Preload**: one typed `contextBridge` API (`window.soundboard`) — the only main↔renderer
  channel.

## v2 notes

- **macOS support.** The core mechanisms (`AudioContext.setSinkId`, `globalShortcut`,
  `getUserMedia` constraints) all work on macOS, so v2 is mostly: testing, packaging + signing
  + notarization, microphone-permission entitlements, and docs for a macOS virtual device
  (e.g. [BlackHole](https://github.com/ExistentialAudio/BlackHole) in place of VB-Cable).
  Numpad accelerators and the NumLock caveat need re-checking on Mac keyboards.
- **Advanced routing.** Per-app ducking, VoiceMeeter integration, and AudioWorklet-based
  sidechain ducking (auto-lower the mic under clips, or clips under voice) are natural
  extensions — the mix bus is already a single node to tap.
- **Full emoji picker** (v1 ships a plain text field), and richer key art management.
- **User-configurable hotkeys** beyond the fixed numpad set, with conflict detection UI.

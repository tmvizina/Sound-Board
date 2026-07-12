import { useCallback, useEffect, useState } from 'react'
import { useAppState } from '../state/AppState'
import { audioEngine } from '../audio/engine'
import { SoundThumb } from '../components/SoundThumb'
import { EmojiPicker } from '../components/EmojiPicker'
import type { SoundInfo } from '../../../shared/types'

/**
 * Sound loader / management page (spec §7.3): the library list with editable
 * alias + emoji, custom key image, missing-file state with remove/relink,
 * and import via file picker or drag-and-drop.
 */
export function SoundsPage(): React.JSX.Element {
  const { sounds, importViaPicker, importPaths } = useAppState()
  const [dragging, setDragging] = useState(false)

  // Drag-and-drop import: resolve dropped Files to paths via the preload
  // (File.path no longer exists in modern Electron), then run the shared
  // validate-then-copy import flow.
  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setDragging(false)
      const paths = Array.from(e.dataTransfer.files).map((f) =>
        window.soundboard.sounds.getPathForFile(f)
      )
      void importPaths(paths.filter((p) => p.length > 0))
    },
    [importPaths]
  )

  // Document-level dragover/drop are cancelled app-wide in AppState so a
  // stray drop can never navigate the window; this page only tracks the
  // overlay state and handles the actual import drop.
  return (
    <div
      className={`page dropzone ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        // Only clear when the drag truly leaves the page (relatedTarget is
        // outside it, or null when leaving the window) — moving between
        // child elements also fires dragleave and must not hide the overlay.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={onDrop}
    >
      <div className="page-header">
        <h1>Sounds</h1>
        <button onClick={() => void importViaPicker()}>＋ Import sounds…</button>
      </div>
      <p className="hint">
        Drop .mp3 / .wav files anywhere on this page to import them. Files are copied into the
        app’s sounds folder; duplicates get a numbered suffix.
      </p>

      {sounds.length === 0 ? (
        <div className="empty-state">
          <p>No sounds yet.</p>
          <p className="hint">Import some clips, then bind them to numpad keys on the Soundboard page.</p>
        </div>
      ) : (
        <div className="sound-list">
          {sounds.map((s) => (
            <SoundRow key={s.id} sound={s} />
          ))}
        </div>
      )}

      {dragging && <div className="drop-overlay">Drop to import</div>}
    </div>
  )
}

function SoundRow({ sound }: { sound: SoundInfo }): React.JSX.Element {
  const {
    play,
    removeSound,
    relinkSound,
    updateSoundMeta,
    pickImage,
    undecodable,
    playingSoundIds,
    bindings
  } = useAppState()

  const [pickingEmoji, setPickingEmoji] = useState(false)
  const broken = sound.missing || undecodable.has(sound.id)
  const playing = playingSoundIds.has(sound.id)
  const duration = audioEngine.getDuration(sound.id)
  const bindingCount = Object.values(bindings).filter((id) => id === sound.id).length

  return (
    <div className={`sound-row ${broken ? 'broken' : ''} ${playing ? 'playing' : ''}`}>
      <button
        className="row-play"
        title={playing ? 'Restart (retrigger)' : 'Preview through the mix'}
        disabled={broken}
        onClick={() => play(sound.id)}
      >
        {playing ? '↻' : '▶'}
      </button>

      <SoundThumb sound={sound} />

      <div className="row-main">
        <CommitInput
          value={sound.alias}
          placeholder="Alias"
          allowEmpty={false}
          onCommit={(v) => void updateSoundMeta(sound.id, { alias: v })}
        />
        <span className="row-filename" title={sound.relativePath}>
          {sound.fileName}
          {duration !== null && ` · ${duration.toFixed(1)}s`}
          {bindingCount > 0 && ` · ${bindingCount} key${bindingCount > 1 ? 's' : ''}`}
        </span>
      </div>

      <div className="row-volume" title="Volume (double-click to reset to 100%)">
        <input
          type="range"
          min={0}
          max={2}
          step={0.01}
          value={sound.volume}
          disabled={broken}
          onChange={(e) => void updateSoundMeta(sound.id, { volume: Number(e.target.value) })}
          onDoubleClick={() => void updateSoundMeta(sound.id, { volume: 1 })}
        />
        <span className="row-volume-value">{Math.round(sound.volume * 100)}%</span>
      </div>

      <button
        className={`emoji-btn ${sound.emoji ? '' : 'unset'}`}
        title="Choose emoji"
        onClick={() => setPickingEmoji(true)}
      >
        {sound.emoji ?? '😀'}
      </button>
      {pickingEmoji && (
        <EmojiPicker
          current={sound.emoji}
          onPick={(emoji) => {
            void updateSoundMeta(sound.id, { emoji })
            setPickingEmoji(false)
          }}
          onClose={() => setPickingEmoji(false)}
        />
      )}

      {sound.missing && <span className="badge badge-missing">file missing</span>}
      {!sound.missing && undecodable.has(sound.id) && (
        <span className="badge badge-missing">won’t decode</span>
      )}

      <div className="row-actions">
        {sound.imagePath ? (
          <button
            title="Remove key image"
            onClick={() => void updateSoundMeta(sound.id, { imagePath: null })}
          >
            🖼✕
          </button>
        ) : (
          <button title="Set a key image" onClick={() => void pickImage(sound.id)}>
            🖼
          </button>
        )}
        {sound.missing && (
          <button title="Point this entry at a new file" onClick={() => void relinkSound(sound.id)}>
            Relink…
          </button>
        )}
        <button
          className="danger"
          title="Remove this sound (deletes the app's copy of the file)"
          onClick={() => void removeSound(sound.id)}
        >
          Remove
        </button>
      </div>
    </div>
  )
}

/** Text input that keeps local state and commits on blur or Enter. */
function CommitInput({
  value,
  onCommit,
  placeholder,
  maxLength,
  className,
  allowEmpty = true
}: {
  value: string
  onCommit: (value: string) => void
  placeholder?: string
  maxLength?: number
  className?: string
  allowEmpty?: boolean
}): React.JSX.Element {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])

  const commit = (): void => {
    // A cleared alias is rejected by main (which keeps the old value), so
    // revert the field instead of leaving it showing stale empty text.
    if (!allowEmpty && draft.trim() === '') {
      setDraft(value)
      return
    }
    if (draft !== value) onCommit(draft)
  }

  return (
    <input
      type="text"
      className={className}
      value={draft}
      placeholder={placeholder}
      maxLength={maxLength}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        if (e.key === 'Escape') {
          setDraft(value)
          ;(e.target as HTMLInputElement).blur()
        }
      }}
    />
  )
}

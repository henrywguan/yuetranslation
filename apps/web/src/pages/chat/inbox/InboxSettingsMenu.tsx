import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ThemeToggle } from '../../../components/ThemeToggle'
import {
  CHAT_DEEP_AVATAR_CELEBRATE_MODE_HINT,
  CHAT_DEEP_AVATAR_CELEBRATE_MODE_LABEL,
  CHAT_DEEP_AVATAR_CELEBRATE_MODES,
  CHAT_DEEP_AVATAR_CHARACTER_LABEL,
  CHAT_DEEP_AVATAR_CHARACTERS,
  chatDeepAvatarPosterSrc,
  isChatDeepAvatarBothMode,
  type ChatDeepAvatarSoloId,
} from '../../../lib/chatDeepAvatarCharacter'
import {
  CHAT_DEEP_AVATAR_NAME_MAX,
  CHAT_DEEP_AVATAR_NOTES_MAX,
  CHAT_DEEP_AVATAR_TRAIT_HINT,
  CHAT_DEEP_AVATAR_TRAIT_LABEL,
  CHAT_DEEP_AVATAR_TRAITS,
} from '../../../lib/chatDeepAvatarPersona'
import { isChatAuiEnabled, setChatAuiEnabled } from '../../../lib/chatAuiFlag'
import {
  clearChatShellQueryOverrides,
  isChatMuseEnabled,
  setChatMuseEnabled,
} from '../../../lib/chatMuseFlag'
import {
  CHAT_INBOX_COMPANION_OPEN_KEY,
  CHAT_READ_ALOUD_VOICES,
  CHAT_READ_ALOUD_VOICE_LABEL,
  readChatFlag,
  readChatReadAloudVoice,
  writeChatFlag,
  writeChatReadAloudVoice,
  type ChatReadAloudVoice,
} from '../../../lib/chatUiPrefs'
import { openApp } from '../../../lib/siteLinks'
import { isImeComposingKeyEvent, isImeSafeEnter, useImeComposition } from '../../../lib/ime'
import { useTheme } from '../../../lib/theme'
import {
  useChatDeepAvatarCelebrateMode,
  useChatDeepAvatarCharacter,
  useChatDeepAvatarNameEditor,
  useChatDeepAvatarNotes,
  useChatDeepAvatarSoundEnabled,
  useChatDeepAvatarTrait,
} from '../aui/ChatDeepAvatar'
import { useChatDeepAvatar3dEnabled } from '../aui/ChatDeepAvatar3D'
import {
  enterChatDeepAvatar3dRoom,
  exitChatDeepAvatar3dRoom,
} from '../../../lib/chatDeepAvatar3d'
import { CheckIcon, CloseIcon, PencilIcon, SettingsIcon } from './InboxIcons'

type CoverPos =
  | { mode: 'absolute' }
  | { mode: 'fixed'; top: number; left: number; width: number; height: number }

function resolveSettingsPortalHost(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  return (
    (document.querySelector('.muse-shell') as HTMLElement | null) ||
    (document.querySelector('.inbox-shell') as HTMLElement | null) ||
    (document.querySelector('.ds-chat-sidebar') as HTMLElement | null) ||
    (document.querySelector('.ds-chat') as HTMLElement | null) ||
    document.body
  )
}

function coverTargetEl(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  return (
    (document.querySelector('.muse-shell') as HTMLElement | null) ||
    (document.querySelector('.inbox-shell') as HTMLElement | null) ||
    (document.querySelector('.ds-chat-sidebar') as HTMLElement | null)
  )
}

/**
 * Inbox header cog — Classic / Back to app / theme / Companion / Celebrate.
 * Opens as a full-bleed opaque cover over `.inbox-shell` so Inbox chrome
 * (header, list, trash) cannot peek through a floating dropdown. Host prefers
 * `.inbox-shell` (absolute inset); falls back to fixed rect on `.ds-chat` /
 * `body`. CSS also redeclares panel tokens for the body fallback.
 */
export function InboxSettingsMenu() {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const nameInputRef = useRef<HTMLInputElement | null>(null)
  const renameIme = useImeComposition()
  const renamingRef = useRef(false)
  const menuId = useId()
  const { theme } = useTheme()
  const isDark = theme === 'dark'
  const [character, setCharacter] = useChatDeepAvatarCharacter()
  const [celebrateMode, setCelebrateMode] = useChatDeepAvatarCelebrateMode()
  const [names, setName] = useChatDeepAvatarNameEditor()
  const [trait, setTrait] = useChatDeepAvatarTrait()
  const [notes, setNotes] = useChatDeepAvatarNotes()
  const [soundOn, setSoundOn] = useChatDeepAvatarSoundEnabled()
  const [companion3d] = useChatDeepAvatar3dEnabled()
  const [coverPos, setCoverPos] = useState<CoverPos | null>(null)
  const [companionOpen, setCompanionOpen] = useState(() =>
    readChatFlag(CHAT_INBOX_COMPANION_OPEN_KEY, true),
  )
  const [readAloudVoice, setReadAloudVoice] = useState<ChatReadAloudVoice>(readChatReadAloudVoice)
  const [renaming, setRenaming] = useState(false)
  const [nameDraft, setNameDraft] = useState('')

  renamingRef.current = renaming

  const placeCover = () => {
    const host = resolveSettingsPortalHost()
    const target = coverTargetEl()
    if (!host) return
    // Absolute inset when portaled into the Inbox shell / sidebar itself.
    if (
      target &&
      (host === target ||
        host.classList.contains('muse-shell') ||
        host.classList.contains('inbox-shell') ||
        host.classList.contains('ds-chat-sidebar'))
    ) {
      setCoverPos({ mode: 'absolute' })
      return
    }
    // Fixed fallback — measure Inbox chrome so body/.ds-chat hosts still cover it.
    const el = target || triggerRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setCoverPos({
      mode: 'fixed',
      top: Math.round(r.top),
      left: Math.round(r.left),
      width: Math.round(r.width),
      height: Math.round(r.height),
    })
  }

  useLayoutEffect(() => {
    if (!open) {
      setCoverPos(null)
      return
    }
    placeCover()
    const onReposition = () => placeCover()
    window.addEventListener('resize', onReposition)
    window.visualViewport?.addEventListener('resize', onReposition)
    window.visualViewport?.addEventListener('scroll', onReposition)
    return () => {
      window.removeEventListener('resize', onReposition)
      window.visualViewport?.removeEventListener('resize', onReposition)
      window.visualViewport?.removeEventListener('scroll', onReposition)
    }
  }, [open, companionOpen, renaming])

  const closeMenu = (restoreFocus = true) => {
    setRenaming(false)
    setOpen(false)
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus())
    }
  }

  const renameSolo: ChatDeepAvatarSoloId | null =
    character === 'boy' || character === 'girl' ? character : null

  const beginRename = () => {
    if (!renameSolo) return
    setNameDraft(names[renameSolo])
    setRenaming(true)
  }

  const cancelRename = () => {
    if (renameSolo) setNameDraft(names[renameSolo])
    setRenaming(false)
  }

  const commitRename = () => {
    if (!renameSolo) return
    setName(renameSolo, nameDraft)
    setRenaming(false)
  }

  const toggleCompanion = () => {
    setCompanionOpen((prev) => {
      const next = !prev
      writeChatFlag(CHAT_INBOX_COMPANION_OPEN_KEY, next)
      if (!next) setRenaming(false)
      return next
    })
  }

  useEffect(() => {
    if (!renaming || !renameSolo) return
    setNameDraft(names[renameSolo])
  }, [renameSolo, names, renaming])

  useEffect(() => {
    if (!renaming) return
    const id = window.requestAnimationFrame(() => {
      nameInputRef.current?.focus()
      nameInputRef.current?.select()
    })
    return () => window.cancelAnimationFrame(id)
  }, [renaming])

  useEffect(() => {
    if (!open) return
    const onPointer = (e: MouseEvent | PointerEvent) => {
      const t = e.target
      if (!(t instanceof Node)) return
      if (wrapRef.current?.contains(t)) return
      if (menuRef.current?.contains(t)) return
      closeMenu(true)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (renamingRef.current) {
        e.preventDefault()
        cancelRename()
        return
      }
      closeMenu(true)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, names, character])

  useEffect(() => {
    if (!open || !coverPos) return
    // Initial open only — do not steal focus when rename edit ends (Save/Esc).
    const first = menuRef.current?.querySelector<HTMLButtonElement>(
      '.inbox-settings-panel-body button[role="menuitem"], .inbox-settings-panel-body button[role="menuitemradio"]',
    )
    first?.focus()
  }, [open, coverPos])

  const portalHost = resolveSettingsPortalHost()

  const coverStyle =
    coverPos?.mode === 'fixed'
      ? {
          top: coverPos.top,
          left: coverPos.left,
          width: coverPos.width,
          height: coverPos.height,
        }
      : undefined

  const menu =
    open && coverPos && portalHost
      ? createPortal(
          <div
            ref={menuRef}
            className={`inbox-ws-menu inbox-settings-menu is-portaled is-cover${
              coverPos.mode === 'fixed' ? ' is-fixed-fallback' : ''
            }`}
            id={menuId}
            role="menu"
            aria-label="Inbox settings"
            style={coverStyle}
          >
            <div className="inbox-settings-panel-header">
              <span className="inbox-settings-panel-title">Settings</span>
              <button
                type="button"
                className="inbox-settings-panel-close"
                title="Close settings"
                aria-label="Close settings"
                onClick={() => closeMenu(true)}
              >
                <CloseIcon size={16} />
              </button>
            </div>
            <div className="inbox-settings-panel-body">
              <div className="inbox-settings-chat-ui" role="group" aria-label="Chat UI">
                <span className="inbox-settings-companion-label">Chat UI</span>
                {(
                  [
                    ['inbox', 'Inbox chat UI'],
                    ['muse', 'Muse chat UI'],
                    ['classic', 'Classic chat UI'],
                  ] as const
                ).map(([id, label]) => {
                  const museOn = isChatMuseEnabled()
                  const auiOn = isChatAuiEnabled()
                  const active =
                    id === 'muse' ? museOn : id === 'classic' ? !auiOn : auiOn && !museOn
                  return (
                    <button
                      key={id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      className={`inbox-ws-menu-item${active ? ' is-active' : ''}`}
                      onClick={() => {
                        closeMenu(false)
                        if (id === 'classic') {
                          setChatMuseEnabled(false)
                          setChatAuiEnabled(false)
                        } else {
                          setChatAuiEnabled(true)
                          setChatMuseEnabled(id === 'muse')
                        }
                        clearChatShellQueryOverrides()
                        window.location.reload()
                      }}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
              <button
                type="button"
                role="menuitem"
                className="inbox-ws-menu-item"
                onClick={() => {
                  closeMenu(false)
                  openApp()
                }}
              >
                Back to app
              </button>
              <div className="inbox-settings-divider" role="separator" />
              <div className="inbox-settings-theme" role="menuitem">
                <span className="inbox-settings-theme-label">
                  {isDark ? 'Dark mode' : 'Light mode'}
                </span>
                <ThemeToggle className="inbox-settings-theme-toggle" />
              </div>
              <div
                className="inbox-settings-celebrate"
                role="group"
                aria-label="Read-aloud voice"
                title="Voice for reading chat replies. Companion voices stay the same."
              >
                <span className="inbox-settings-companion-label">Read-aloud voice</span>
                <div className="inbox-settings-companion-row">
                  {CHAT_READ_ALOUD_VOICES.map((id) => {
                    const active = readAloudVoice === id
                    const { name, hint } = CHAT_READ_ALOUD_VOICE_LABEL[id]
                    return (
                      <button
                        key={id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        aria-label={`${name} — ${hint}`}
                        className={`inbox-settings-companion-item inbox-settings-celebrate-item${active ? ' is-active' : ''}`}
                        onClick={() => {
                          writeChatReadAloudVoice(id)
                          setReadAloudVoice(id)
                        }}
                      >
                        <span className="inbox-settings-celebrate-copy">
                          <span className="inbox-settings-celebrate-name">{name}</span>
                          <span className="inbox-settings-celebrate-hint">{hint}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
                <span className="inbox-settings-voice-note">
                  Stella and Tide read replies when you tap the speaker or use auto-speak. Unsupported
                  languages keep the Standard voice on the speaker button. Companion voices stay the same.
                </span>
              </div>
              <div className="inbox-settings-divider" role="separator" />
              <div className="inbox-settings-companion" role="group" aria-label="Companion">
                <button
                  type="button"
                  className="inbox-settings-companion-toggle"
                  aria-expanded={companionOpen}
                  aria-controls={`${menuId}-companion-body`}
                  onClick={toggleCompanion}
                >
                  <span
                    className={`inbox-section-chevron${companionOpen ? ' is-open' : ''}`}
                    aria-hidden
                  >
                    ▸
                  </span>
                  <span className="inbox-settings-companion-label">Companion</span>
                </button>
                {companionOpen ? (
                  <div id={`${menuId}-companion-body`} className="inbox-settings-companion-body">
                    <div className="inbox-settings-companion-row">
                      {CHAT_DEEP_AVATAR_CHARACTERS.map((id) => {
                        const active = character === id
                        const both = isChatDeepAvatarBothMode(id)
                        const label = both
                          ? CHAT_DEEP_AVATAR_CHARACTER_LABEL.both
                          : names[id as ChatDeepAvatarSoloId]
                        return (
                          <button
                            key={id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={active}
                            className={`inbox-settings-companion-item${active ? ' is-active' : ''}`}
                            onClick={() => {
                              if (id !== character) setRenaming(false)
                              setCharacter(id)
                            }}
                          >
                            {both ? (
                              <span className="inbox-settings-companion-thumb is-duo" aria-hidden>
                                <img
                                  src={chatDeepAvatarPosterSrc('boy')}
                                  alt=""
                                  width={20}
                                  height={20}
                                  decoding="async"
                                  draggable={false}
                                />
                                <img
                                  src={chatDeepAvatarPosterSrc('girl')}
                                  alt=""
                                  width={20}
                                  height={20}
                                  decoding="async"
                                  draggable={false}
                                />
                              </span>
                            ) : (
                              <img
                                className="inbox-settings-companion-thumb"
                                src={chatDeepAvatarPosterSrc(id)}
                                alt=""
                                width={36}
                                height={36}
                                decoding="async"
                                draggable={false}
                              />
                            )}
                            <span>{label}</span>
                          </button>
                        )
                      })}
                    </div>
                    <div className="inbox-settings-rename">
                      <span className="inbox-settings-companion-label">Name</span>
                      {isChatDeepAvatarBothMode(character) ? (
                        <div className="inbox-settings-rename-view">
                          <span className="inbox-settings-rename-text">
                            {names.boy} & {names.girl}
                          </span>
                          <span className="inbox-settings-companion-hint">
                            Rename via Boy or Girl
                          </span>
                        </div>
                      ) : renaming && renameSolo ? (
                        <div className="inbox-settings-rename-edit">
                          <input
                            ref={nameInputRef}
                            type="text"
                            className="inbox-settings-rename-input"
                            maxLength={CHAT_DEEP_AVATAR_NAME_MAX}
                            value={nameDraft}
                            aria-label={`Rename ${names[renameSolo]}`}
                            onCompositionStart={renameIme.onCompositionStart}
                            onCompositionEnd={renameIme.onCompositionEnd}
                            onBlur={renameIme.reset}
                            onChange={(e) =>
                              setNameDraft(e.target.value.slice(0, CHAT_DEEP_AVATAR_NAME_MAX))
                            }
                            onKeyDown={(e) => {
                              e.stopPropagation()
                              if (
                                isImeSafeEnter(e, {
                                  composing: renameIme.isComposing(),
                                  allowShift: true,
                                })
                              ) {
                                e.preventDefault()
                                commitRename()
                              } else if (
                                e.key === 'Escape' &&
                                !isImeComposingKeyEvent(e, renameIme.isComposing())
                              ) {
                                e.preventDefault()
                                cancelRename()
                              }
                            }}
                            onClick={(e) => e.stopPropagation()}
                          />
                          <button
                            type="button"
                            className="inbox-settings-rename-btn"
                            title="Save name"
                            aria-label="Save name"
                            onClick={commitRename}
                          >
                            <CheckIcon size={14} />
                          </button>
                          <button
                            type="button"
                            className="inbox-settings-rename-btn"
                            title="Cancel"
                            aria-label="Cancel rename"
                            onClick={cancelRename}
                          >
                            <CloseIcon size={14} />
                          </button>
                        </div>
                      ) : renameSolo ? (
                        <div className="inbox-settings-rename-view">
                          <span className="inbox-settings-rename-text">{names[renameSolo]}</span>
                          <button
                            type="button"
                            className="inbox-settings-rename-btn"
                            title="Edit name"
                            aria-label={`Edit name ${names[renameSolo]}`}
                            onClick={beginRename}
                          >
                            <PencilIcon size={14} />
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <div className="inbox-settings-trait" role="group" aria-label="Trait">
                      <span className="inbox-settings-companion-label">Trait</span>
                      <div className="inbox-settings-companion-row">
                        {CHAT_DEEP_AVATAR_TRAITS.map((id) => {
                          const active = trait === id
                          return (
                            <button
                              key={id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={active}
                              title={CHAT_DEEP_AVATAR_TRAIT_HINT[id]}
                              className={`inbox-settings-companion-item inbox-settings-celebrate-item${active ? ' is-active' : ''}`}
                              onClick={() => setTrait(id)}
                            >
                              <span className="inbox-settings-celebrate-copy">
                                <span className="inbox-settings-celebrate-name">
                                  {CHAT_DEEP_AVATAR_TRAIT_LABEL[id]}
                                </span>
                                <span className="inbox-settings-celebrate-hint">
                                  {CHAT_DEEP_AVATAR_TRAIT_HINT[id]}
                                </span>
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                    <label className="inbox-settings-notes">
                      <span className="inbox-settings-companion-label">Notes</span>
                      <textarea
                        className="inbox-settings-notes-input"
                        maxLength={CHAT_DEEP_AVATAR_NOTES_MAX}
                        rows={2}
                        value={notes}
                        placeholder="Things to remember about how I should be with you"
                        aria-label="Companion notes"
                        onChange={(e) => setNotes(e.target.value)}
                        onBlur={() => {
                          const trimmed = notes.trim()
                          if (trimmed !== notes) setNotes(trimmed)
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </label>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={soundOn}
                      className={`inbox-settings-companion-item inbox-settings-sound${soundOn ? ' is-active' : ''}`}
                      onClick={() => setSoundOn(!soundOn)}
                    >
                      Sound {soundOn ? 'on' : 'off'}
                    </button>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={companion3d}
                      className={`inbox-settings-companion-item inbox-settings-3d${companion3d ? ' is-active' : ''}`}
                      title="3D room — avatar click also enters/exits; drag companions inside the office"
                      onClick={() =>
                        companion3d ? exitChatDeepAvatar3dRoom() : enterChatDeepAvatar3dRoom()
                      }
                    >
                      3D companion {companion3d ? 'on' : 'off'}
                    </button>
                  </div>
                ) : null}
              </div>
              <div className="inbox-settings-celebrate" role="group" aria-label="Celebrate">
                <span className="inbox-settings-companion-label">Celebrate</span>
                <div className="inbox-settings-companion-row">
                  {CHAT_DEEP_AVATAR_CELEBRATE_MODES.map((id) => {
                    const active = celebrateMode === id
                    return (
                      <button
                        key={id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        title={CHAT_DEEP_AVATAR_CELEBRATE_MODE_HINT[id]}
                        aria-label={`${CHAT_DEEP_AVATAR_CELEBRATE_MODE_LABEL[id]} — ${CHAT_DEEP_AVATAR_CELEBRATE_MODE_HINT[id]}`}
                        className={`inbox-settings-companion-item inbox-settings-celebrate-item${active ? ' is-active' : ''}`}
                        onClick={() => setCelebrateMode(id)}
                      >
                        <span className="inbox-settings-celebrate-copy">
                          <span className="inbox-settings-celebrate-name">
                            {CHAT_DEEP_AVATAR_CELEBRATE_MODE_LABEL[id]}
                          </span>
                          <span className="inbox-settings-celebrate-hint">
                            {CHAT_DEEP_AVATAR_CELEBRATE_MODE_HINT[id]}
                          </span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>,
          portalHost,
        )
      : null

  return (
    <div className="inbox-settings-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="inbox-header-settings"
        title="Inbox settings"
        aria-label="Inbox settings"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() =>
          setOpen((v) => {
            if (v) setRenaming(false)
            return !v
          })
        }
      >
        <SettingsIcon size={16} />
      </button>
      {menu}
    </div>
  )
}

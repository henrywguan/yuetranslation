import { useEffect, useState } from 'react'
import { fetchChatGeneratedImageBlob, generateMusePortrait } from '../../../lib/api'
import {
  CHAT_DEEP_AVATAR_CHARACTERS,
  CHAT_DEEP_AVATAR_CHARACTER_LABEL,
  type ChatDeepAvatarCharacterId,
} from '../../../lib/chatDeepAvatarCharacter'
import {
  CHAT_MUSE_LOOK_EVENT,
  CHAT_MUSE_LOOK_NAME_MAX,
  CHAT_MUSE_LOOK_PROMPT_MAX,
  readChatMuseLookObjectUrl,
  readChatMuseLookState,
  rememberChatMuseLook,
  writeChatMuseLookState,
  type ChatMuseLookState,
} from '../../../lib/chatMuseLook'
import {
  CHAT_DEEP_AVATAR_NOTES_MAX,
  CHAT_DEEP_AVATAR_TRAIT_LABEL,
  readChatDeepAvatarNames,
  readChatDeepAvatarNotes,
  readChatDeepAvatarTrait,
  writeChatDeepAvatarNotes,
} from '../../../lib/chatDeepAvatarPersona'
import { probeLocalFolderConnection } from '../../../lib/chatLocalFolder'
import { readChatMuseApprovals, type ChatMuseApproval } from '../../../lib/chatMuse'
import type { ChatScheduleJob } from '../../../lib/chatSchedule'
import type { ChatInboxAgent, ChatInboxWorkspace } from '../../../lib/chatInbox'
import type { ChatReviewActivity } from '../../../lib/chatReviewActivity'
import { MuseAvatar } from './MuseAvatar'
import {
  useChatDeepAvatarCharacter,
  useChatDeepAvatarDisplayName,
} from '../aui/ChatDeepAvatar'

type ProfileTab = 'schedule' | 'approvals' | 'identity'

export function MuseProfileRail({
  open,
  onClose,
  jobs,
  onToggleSchedule,
  onRemoveSchedule,
  review,
  agents,
  consentOpen,
  workspaces,
}: {
  open: boolean
  onClose: () => void
  jobs: ChatScheduleJob[]
  onToggleSchedule: (id: string, enabled: boolean) => void
  onRemoveSchedule: (id: string) => void
  review: ChatReviewActivity
  agents: ChatInboxAgent[]
  consentOpen: boolean
  workspaces: ChatInboxWorkspace[]
}) {
  const [tab, setTab] = useState<ProfileTab>('schedule')
  const [character, setCharacter] = useChatDeepAvatarCharacter()
  const displayName = useChatDeepAvatarDisplayName(character)
  const [notes, setNotes] = useState(readChatDeepAvatarNotes)
  const [approvals, setApprovals] = useState<ChatMuseApproval[]>(() => readChatMuseApprovals())
  const [folderNames, setFolderNames] = useState<string[]>([])
  const [look, setLook] = useState<ChatMuseLookState>(() => readChatMuseLookState())
  const [lookUrls, setLookUrls] = useState<Record<string, string>>({})
  const [lookPrompt, setLookPrompt] = useState('')
  const [lookBusy, setLookBusy] = useState(false)
  const [lookError, setLookError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setApprovals(readChatMuseApprovals())
    setNotes(readChatDeepAvatarNotes())
    setLook(readChatMuseLookState())
    let cancelled = false
    void Promise.all(
      workspaces
        .filter((w) => w.kind === 'local')
        .map(async (w) => {
          const info = await probeLocalFolderConnection(w.id)
          return info.name || w.title
        }),
    ).then((names) => {
      if (!cancelled) setFolderNames(names.filter(Boolean))
    })
    return () => {
      cancelled = true
    }
  }, [open, workspaces])

  useEffect(() => {
    const sync = () => setLook(readChatMuseLookState())
    window.addEventListener(CHAT_MUSE_LOOK_EVENT, sync)
    return () => window.removeEventListener(CHAT_MUSE_LOOK_EVENT, sync)
  }, [])

  useEffect(() => {
    let cancelled = false
    void Promise.all(
      look.looks.map(async (row) => {
        const url = await readChatMuseLookObjectUrl(row.id)
        return [row.id, url] as const
      }),
    ).then((pairs) => {
      if (cancelled) return
      const next: Record<string, string> = {}
      for (const [id, url] of pairs) if (url) next[id] = url
      setLookUrls(next)
    })
    return () => {
      cancelled = true
    }
  }, [look.looks])

  if (!open) return null

  const pending = Object.entries(review.decisions || {}).filter(([, decision]) => decision === 'pending')
  const needsYou = agents.filter((agent) => agent.status === 'needs_attention')
  const names = readChatDeepAvatarNames()
  const trait = readChatDeepAvatarTrait()

  return (
    <aside className="muse-profile" aria-label="Chat profile">
      <div className="muse-profile-head">
        <MuseAvatar size={56} />
        <div>
          <strong>{look.selectedId ? look.name : displayName}</strong>
          <p>Chat profile</p>
        </div>
        <button type="button" className="muse-icon-btn" aria-label="Close profile" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="muse-profile-tabs" role="tablist" aria-label="Profile sections">
        {(
          [
            ['schedule', 'Scheduled tasks'],
            ['approvals', 'Approvals'],
            ['identity', 'Identity'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`muse-text-btn${tab === id ? ' is-on' : ''}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="muse-profile-body">
        {tab === 'schedule' ? (
          jobs.length === 0 ? (
            <p className="muse-empty-note">No scheduled tasks.</p>
          ) : (
            jobs.map((job) => (
              <article key={job.id} className="muse-card">
                <strong>{job.label || job.prompt}</strong>
                <span>
                  {job.cadence} · next {new Date(job.nextAt).toLocaleString()}
                </span>
                <div className="muse-row-actions">
                  <button
                    type="button"
                    className="muse-text-btn"
                    onClick={() => onToggleSchedule(job.id, !job.enabled)}
                  >
                    {job.enabled ? 'Pause' : 'Resume'}
                  </button>
                  <button type="button" className="muse-text-btn" onClick={() => onRemoveSchedule(job.id)}>
                    Remove
                  </button>
                </div>
              </article>
            ))
          )
        ) : null}
        {tab === 'approvals' ? (
          <div className="muse-stack">
            {consentOpen ? <p className="muse-card">Workspace writes are waiting for consent.</p> : null}
            {needsYou.map((agent) => (
              <p key={agent.id} className="muse-card">
                Needs you · {agent.title}
              </p>
            ))}
            {pending.map(([path]) => (
              <p key={path} className="muse-card">
                Pending review · {path}
              </p>
            ))}
            {approvals.length === 0 && !consentOpen && needsYou.length === 0 && pending.length === 0 ? (
              <p className="muse-empty-note">No approval history yet.</p>
            ) : (
              approvals.map((row) => (
                <p key={row.id} className="muse-card">
                  <strong>{row.kind}</strong>
                  <span>
                    {row.label} · {new Date(row.at).toLocaleString()}
                  </span>
                </p>
              ))
            )}
          </div>
        ) : null}
        {tab === 'identity' ? (
          <div className="muse-stack">
            <article className="muse-card">
              <span className="muse-row-kicker">Character</span>
              <p className="muse-empty-note">
                Portraits use the same image generation as DeepSeek Chat. DeepSeek itself does not draw pictures.
              </p>
              <div className="muse-look-picks">
                {CHAT_DEEP_AVATAR_CHARACTERS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={`muse-text-btn${!look.selectedId && character === id ? ' is-on' : ''}`}
                    onClick={() => {
                      setCharacter(id as ChatDeepAvatarCharacterId)
                      writeChatMuseLookState({ ...look, selectedId: null })
                    }}
                  >
                    {CHAT_DEEP_AVATAR_CHARACTER_LABEL[id]}
                  </button>
                ))}
              </div>
              <label>
                Custom name
                <input
                  className="muse-input"
                  maxLength={CHAT_MUSE_LOOK_NAME_MAX}
                  value={look.name}
                  onChange={(e) => setLook({ ...look, name: e.target.value.slice(0, CHAT_MUSE_LOOK_NAME_MAX) })}
                  onBlur={() => writeChatMuseLookState({ ...readChatMuseLookState(), name: look.name })}
                />
              </label>
              <label>
                Describe a custom character
                <textarea
                  className="muse-input"
                  rows={3}
                  maxLength={CHAT_MUSE_LOOK_PROMPT_MAX}
                  value={lookPrompt}
                  placeholder="A calm harbor guide with a teal scarf"
                  onChange={(e) => setLookPrompt(e.target.value.slice(0, CHAT_MUSE_LOOK_PROMPT_MAX))}
                />
              </label>
              <button
                type="button"
                className="muse-primary-btn"
                disabled={lookBusy || lookPrompt.trim().length < 3}
                onClick={() => {
                  const prompt = lookPrompt.trim()
                  setLookBusy(true)
                  setLookError(null)
                  void generateMusePortrait(prompt)
                    .then(async (created) => {
                      const blob = await fetchChatGeneratedImageBlob(created.url)
                      await rememberChatMuseLook({ id: created.id, prompt, blob })
                    })
                    .catch((err: unknown) => {
                      setLookError(err instanceof Error ? err.message : 'Could not generate a portrait.')
                    })
                    .finally(() => setLookBusy(false))
                }}
              >
                {lookBusy ? 'Generating…' : 'Generate portrait'}
              </button>
              {lookError ? <p className="muse-error">{lookError}</p> : null}
              {look.looks.length ? (
                <div className="muse-look-grid">
                  {look.looks.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      className={`muse-look-choice${look.selectedId === row.id ? ' is-on' : ''}`}
                      aria-pressed={look.selectedId === row.id}
                      aria-label={`Use portrait ${row.prompt || 'custom character'}`}
                      onClick={() => writeChatMuseLookState({ ...readChatMuseLookState(), selectedId: row.id })}
                    >
                      {lookUrls[row.id] ? <img src={lookUrls[row.id]} alt="" /> : <span>Portrait</span>}
                    </button>
                  ))}
                </div>
              ) : null}
            </article>
            <article className="muse-card">
              <span className="muse-row-kicker">name.txt</span>
              <strong>
                {names.boy} · {names.girl}
              </strong>
            </article>
            <article className="muse-card">
              <span className="muse-row-kicker">trait.txt</span>
              <strong>{CHAT_DEEP_AVATAR_TRAIT_LABEL[trait]}</strong>
            </article>
            <label className="muse-card">
              <span className="muse-row-kicker">notes.txt</span>
              <textarea
                className="muse-input"
                rows={3}
                maxLength={CHAT_DEEP_AVATAR_NOTES_MAX}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                onBlur={() => {
                  const trimmed = notes.trim()
                  setNotes(trimmed)
                  writeChatDeepAvatarNotes(trimmed)
                }}
              />
            </label>
            <article className="muse-card">
              <span className="muse-row-kicker">folder</span>
              <strong>{folderNames[0] || 'No local folder bound'}</strong>
              {folderNames.slice(1).map((name) => (
                <span key={name}>{name}</span>
              ))}
            </article>
          </div>
        ) : null}
      </div>
    </aside>
  )
}

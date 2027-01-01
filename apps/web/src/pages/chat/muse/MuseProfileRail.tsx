import { useEffect, useState } from 'react'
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
import { useChatDeepAvatarDisplayName, useChatDeepAvatarCharacter } from '../aui/ChatDeepAvatar'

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
  const [character] = useChatDeepAvatarCharacter()
  const displayName = useChatDeepAvatarDisplayName(character)
  const [notes, setNotes] = useState(readChatDeepAvatarNotes)
  const [approvals, setApprovals] = useState<ChatMuseApproval[]>(() => readChatMuseApprovals())
  const [folderNames, setFolderNames] = useState<string[]>([])

  useEffect(() => {
    if (!open) return
    setApprovals(readChatMuseApprovals())
    setNotes(readChatDeepAvatarNotes())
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
          <strong>{displayName}</strong>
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

import { useEffect, useState } from 'react'
import {
  chatDeepAvatarMoodSrc,
  chatDeepAvatarPosterSrc,
  isChatDeepAvatarBothMode,
  type ChatDeepAvatarCharacterId,
  type ChatDeepAvatarMood,
} from '../../../lib/chatDeepAvatarCharacter'
import {
  CHAT_MUSE_LOOK_EVENT,
  readChatMuseLookObjectUrl,
  readChatMuseLookState,
} from '../../../lib/chatMuseLook'
import { useChatDeepAvatarCharacter, useChatDeepAvatarMood } from '../aui/ChatDeepAvatar'
import { useChatAuiSession } from '../aui/ChatAuiRuntime'

function faceSrc(character: ChatDeepAvatarCharacterId, mood: ChatDeepAvatarMood, reduce: boolean): string {
  if (reduce) return chatDeepAvatarPosterSrc(character === 'both' ? 'boy' : character)
  return chatDeepAvatarMoodSrc(character, mood)
}

function useCustomMuseLookUrl(): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    const load = () => {
      const selected = readChatMuseLookState().selectedId
      if (!selected) {
        setUrl(null)
        return
      }
      void readChatMuseLookObjectUrl(selected).then((next) => {
        if (!cancelled) setUrl(next)
      })
    }
    load()
    window.addEventListener(CHAT_MUSE_LOOK_EVENT, load)
    return () => {
      cancelled = true
      window.removeEventListener(CHAT_MUSE_LOOK_EVENT, load)
    }
  }, [])
  return url
}

/** Circle crop of the selected companion, or a custom Muse portrait when one is chosen. */
export function MuseAvatar({
  size = 36,
  onClick,
  label = 'Open chat profile',
}: {
  size?: number
  onClick?: () => void
  label?: string
}) {
  const { error, composerMode, searchOn } = useChatAuiSession()
  const [character] = useChatDeepAvatarCharacter()
  const { mood } = useChatDeepAvatarMood({ error, composerMode, searchOn })
  const customUrl = useCustomMuseLookUrl()
  const reduce =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const both = isChatDeepAvatarBothMode(character)
  const body = customUrl ? (
    <span className="muse-avatar" style={{ width: size, height: size }}>
      <img src={customUrl} alt="" width={size} height={size} draggable={false} />
    </span>
  ) : both ? (
    <span className="muse-avatar is-both" style={{ width: size, height: size }}>
      <img src={faceSrc('boy', mood, reduce)} alt="" width={size} height={size} draggable={false} />
      <img src={faceSrc('girl', mood, reduce)} alt="" width={size} height={size} draggable={false} />
    </span>
  ) : (
    <span className="muse-avatar" style={{ width: size, height: size }}>
      <img src={faceSrc(character, mood, reduce)} alt="" width={size} height={size} draggable={false} />
    </span>
  )
  if (!onClick) return body
  return (
    <button type="button" className="muse-avatar-btn" aria-label={label} onClick={onClick}>
      {body}
    </button>
  )
}

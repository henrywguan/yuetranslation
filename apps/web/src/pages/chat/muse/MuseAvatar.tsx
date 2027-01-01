import {
  chatDeepAvatarMoodSrc,
  chatDeepAvatarPosterSrc,
  isChatDeepAvatarBothMode,
  type ChatDeepAvatarCharacterId,
  type ChatDeepAvatarMood,
} from '../../../lib/chatDeepAvatarCharacter'
import { useChatDeepAvatarCharacter, useChatDeepAvatarMood } from '../aui/ChatDeepAvatar'
import { useChatAuiSession } from '../aui/ChatAuiRuntime'

function faceSrc(character: ChatDeepAvatarCharacterId, mood: ChatDeepAvatarMood, reduce: boolean): string {
  if (reduce) return chatDeepAvatarPosterSrc(character === 'both' ? 'boy' : character)
  return chatDeepAvatarMoodSrc(character, mood)
}

/** Circle crop of the selected DS Boy / DS Girl companion. Both overlaps the two busts. */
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
  const reduce =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const both = isChatDeepAvatarBothMode(character)
  const body = both ? (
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

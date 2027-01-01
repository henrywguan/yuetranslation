import { InboxSettingsMenu } from '../inbox/InboxSettingsMenu'
import { MuseAvatar } from './MuseAvatar'

export function MuseChatHeader({
  title,
  menuOpen,
  onToggleMenu,
  onOpenProfile,
  onNewSideChat,
  newChatBusy,
}: {
  title: string
  menuOpen: boolean
  onToggleMenu: () => void
  onOpenProfile: () => void
  onNewSideChat: () => void
  newChatBusy: boolean
}) {
  return (
    <header className="muse-chat-header">
      <button
        type="button"
        className="muse-icon-btn muse-menu-btn"
        aria-label={menuOpen ? 'Close chat list' : 'Open chat list'}
        aria-expanded={menuOpen}
        onClick={onToggleMenu}
      >
        <span aria-hidden>☰</span>
      </button>
      <MuseAvatar onClick={onOpenProfile} />
      <div className="muse-chat-heading">
        <strong>{title}</strong>
      </div>
      <button
        type="button"
        className="muse-text-btn"
        onClick={onNewSideChat}
        disabled={newChatBusy}
      >
        New side chat
      </button>
      <InboxSettingsMenu />
    </header>
  )
}

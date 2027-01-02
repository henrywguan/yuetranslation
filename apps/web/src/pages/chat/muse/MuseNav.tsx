import type { ReactNode } from 'react'
import type { ChatThread } from '../../../lib/chatHistory'
import type { ChatInboxProject, ChatInboxWorkspace } from '../../../lib/chatInbox'
import { InboxSettingsMenu } from '../inbox/InboxSettingsMenu'

export type MuseSurface = 'chat' | 'search' | 'feed' | 'ideas' | 'goals' | 'library' | 'spaces'

export type MuseIconId = MuseSurface | 'space' | 'project' | 'side'

/** Outline icons in the Muse sidebar style: simple strokes, no filled badges. */
export function MuseIcon({ id, size = 22 }: { id: MuseIconId; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    'aria-hidden': true,
  } as const
  const stroke = { stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
  let body: ReactNode
  if (id === 'search') {
    body = (
      <>
        <circle cx="11" cy="11" r="6.2" {...stroke} />
        <path d="M15.6 15.6 20 20" {...stroke} />
      </>
    )
  } else if (id === 'feed') {
    body = (
      <>
        <path d="M7 4.5h8.5A1.5 1.5 0 0 1 17 6v13.5H8.2A2.2 2.2 0 0 1 6 17.3V6.2" {...stroke} />
        <path d="M9 8.2h5.2M9 11.2h5.2M9 14.2h3.4" {...stroke} />
      </>
    )
  } else if (id === 'ideas') {
    body = (
      <>
        <path d="M12 3.5a5.2 5.2 0 0 1 3.1 9.4c-.7.5-1.1 1.3-1.1 2.2h-4c0-.9-.4-1.7-1.1-2.2A5.2 5.2 0 0 1 12 3.5Z" {...stroke} />
        <path d="M10 17.4h4M10.6 19.6h2.8" {...stroke} />
      </>
    )
  } else if (id === 'goals') {
    body = (
      <>
        <rect x="4.5" y="4.5" width="15" height="15" rx="3" {...stroke} />
        <path d="m8.2 12.2 2.5 2.5 5.1-5.4" {...stroke} />
      </>
    )
  } else if (id === 'library') {
    body = (
      <>
        <rect x="4" y="4" width="6.4" height="6.4" rx="1.2" {...stroke} />
        <rect x="13.6" y="4" width="6.4" height="6.4" rx="1.2" {...stroke} />
        <rect x="4" y="13.6" width="6.4" height="6.4" rx="1.2" {...stroke} />
        <rect x="13.6" y="13.6" width="6.4" height="6.4" rx="1.2" {...stroke} />
      </>
    )
  } else if (id === 'space' || id === 'spaces') {
    body = (
      <>
        <circle cx="12" cy="12" r="8" {...stroke} />
        <path d="M12 8.2v7.6M8.2 12h7.6" {...stroke} />
      </>
    )
  } else if (id === 'project') {
    body = <path d="M4.5 8.2h5l1.6 1.8H19.5v8.2H4.5V8.2Z" {...stroke} />
  } else if (id === 'side') {
    body = <path d="M5 6.2h14v9.2H10.2L6.4 18.4v-3H5V6.2Z" {...stroke} />
  } else {
    body = <path d="M5 6.2h14v9.2H10.2L6.4 18.4v-3H5V6.2Z" {...stroke} />
  }
  return <svg {...common}>{body}</svg>
}

function NavRow({
  icon,
  label,
  active,
  onClick,
}: {
  icon: MuseIconId
  label: string
  active?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={`muse-nav-item${active ? ' is-on' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      <span className="muse-nav-icon">
        <MuseIcon id={icon} />
      </span>
      <span className="muse-nav-label">{label}</span>
    </button>
  )
}

export function MuseNav({
  surface,
  onSurface,
  main,
  sideChats,
  activeId,
  spaces,
  projects,
  onOpenThread,
  onNewSideChat,
  onOpenSpace,
  onCreateSpace,
  newChatBusy,
}: {
  surface: MuseSurface
  onSurface: (surface: MuseSurface) => void
  main: ChatThread | null
  sideChats: ChatThread[]
  activeId: string
  spaces: ChatInboxWorkspace[]
  projects: ChatInboxProject[]
  onOpenThread: (id: string) => void
  onNewSideChat: () => void
  onOpenSpace: (workspace: ChatInboxWorkspace) => void
  onCreateSpace: () => void
  newChatBusy: boolean
}) {
  return (
    <div className="muse-nav">
      <aside className="muse-list" aria-label="Chats and spaces">
        <div className="muse-list-brand">Muse</div>
        <div className="muse-list-label">Tabs</div>
        {main ? (
          <NavRow
            icon="chat"
            label="Main chat"
            active={activeId === main.id && surface === 'chat'}
            onClick={() => onOpenThread(main.id)}
          />
        ) : null}
        <NavRow icon="feed" label="Feed" active={surface === 'feed'} onClick={() => onSurface('feed')} />
        <NavRow icon="ideas" label="Ideas" active={surface === 'ideas'} onClick={() => onSurface('ideas')} />
        <NavRow icon="goals" label="Goals" active={surface === 'goals'} onClick={() => onSurface('goals')} />
        <div className="muse-list-rule" />
        <div className="muse-list-label">More</div>
        <NavRow icon="search" label="Search" active={surface === 'search'} onClick={() => onSurface('search')} />
        <NavRow icon="library" label="Library" active={surface === 'library'} onClick={() => onSurface('library')} />
        {projects.map((project) => (
          <NavRow
            key={project.id}
            icon="project"
            label={project.title}
            onClick={() => {
              const threadId = project.threadIds[0]
              if (threadId) onOpenThread(threadId)
              else onSurface('spaces')
            }}
          />
        ))}
        {spaces.map((space) => (
          <NavRow key={space.id} icon="space" label={space.title} onClick={() => onOpenSpace(space)} />
        ))}
        <NavRow icon="spaces" label="Create a space" onClick={onCreateSpace} />
        <div className="muse-list-rule" />
        <div className="muse-list-label">Side chats</div>
        {sideChats.length === 0 ? (
          <p className="muse-empty-note">Side chats stay apart from the main chat.</p>
        ) : (
          sideChats.map((thread) => (
            <NavRow
              key={thread.id}
              icon="side"
              label={thread.title || 'New side chat'}
              active={activeId === thread.id && surface === 'chat'}
              onClick={() => onOpenThread(thread.id)}
            />
          ))
        )}
        <div className="muse-list-foot">
          <div className="muse-list-settings">
            <InboxSettingsMenu />
          </div>
          <button
            type="button"
            className={`muse-search-pill${surface === 'search' ? ' is-on' : ''}`}
            onClick={() => onSurface('search')}
          >
            Search
          </button>
          <button
            type="button"
            className="muse-compose-btn"
            aria-label="New side chat"
            disabled={newChatBusy}
            onClick={onNewSideChat}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M5 6.2h9.2v9.2H9.4L6.2 18.2v-2.8H5V6.2Z"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
              <path d="M14.2 8.2 18.4 4l1.6 1.6-4.2 4.2-2 .4.4-2Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </aside>
    </div>
  )
}

export function MuseTabBar({
  surface,
  onSurface,
}: {
  surface: MuseSurface
  onSurface: (surface: MuseSurface) => void
}) {
  const tabs: Array<{ id: MuseSurface; label: string }> = [
    { id: 'chat', label: 'Chat' },
    { id: 'feed', label: 'Feed' },
    { id: 'ideas', label: 'Ideas' },
    { id: 'goals', label: 'Goals' },
    { id: 'library', label: 'Library' },
  ]
  return (
    <nav className="muse-tabs" aria-label="Muse tabs">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className={`muse-tab${surface === tab.id ? ' is-on' : ''}`}
          aria-label={tab.label}
          aria-current={surface === tab.id ? 'page' : undefined}
          onClick={() => onSurface(tab.id)}
        >
          <MuseIcon id={tab.id} size={24} />
        </button>
      ))}
    </nav>
  )
}

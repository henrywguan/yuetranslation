import type { ChatThread } from '../../../lib/chatHistory'
import type { ChatInboxProject, ChatInboxWorkspace } from '../../../lib/chatInbox'

export type MuseSurface = 'chat' | 'search' | 'feed' | 'ideas' | 'goals' | 'library' | 'spaces'

function MuseRailIcon({ id }: { id: MuseSurface }) {
  const common = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true } as const
  if (id === 'search') {
    return (
      <svg {...common}>
        <circle cx="7" cy="7" r="4.2" stroke="currentColor" strokeWidth="1.4" />
        <path d="M10.2 10.2 13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    )
  }
  if (id === 'feed') {
    return (
      <svg {...common}>
        <path d="M3 4.5h10M3 8h10M3 11.5h6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    )
  }
  if (id === 'ideas') {
    return (
      <svg {...common}>
        <path d="M8 2.5a3.6 3.6 0 0 1 2.2 6.5c-.5.4-.8 1-.8 1.6H6.6c0-.6-.3-1.2-.8-1.6A3.6 3.6 0 0 1 8 2.5Z" stroke="currentColor" strokeWidth="1.4" />
        <path d="M6.6 12.2h2.8M7 13.6h2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    )
  }
  if (id === 'goals') {
    return (
      <svg {...common}>
        <circle cx="8" cy="8" r="5.2" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    )
  }
  if (id === 'library') {
    return (
      <svg {...common}>
        <path d="M3.5 3.5h3.2v9H3.5zM7.4 3.5H10v9H7.4zM11 4.2l1.8-.4 1.5 8.4-1.8.4z" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    )
  }
  return (
    <svg {...common}>
      <path d="M3 4.2h10v6.2H7.2L4.2 12.6V10.4H3V4.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  )
}

const RAIL: Array<{ id: MuseSurface; label: string }> = [
  { id: 'chat', label: 'Chat' },
  { id: 'search', label: 'Search' },
  { id: 'feed', label: 'Feed' },
  { id: 'ideas', label: 'Ideas' },
  { id: 'goals', label: 'Goals' },
  { id: 'library', label: 'Library' },
]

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
      <nav className="muse-rail" aria-label="Muse">
        {RAIL.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`muse-rail-btn${surface === item.id ? ' is-on' : ''}`}
            aria-current={surface === item.id ? 'page' : undefined}
            onClick={() => onSurface(item.id)}
          >
            <span className="muse-rail-mark" aria-hidden>
              <MuseRailIcon id={item.id} />
            </span>
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
      <aside className="muse-list" aria-label="Chats and spaces">
        <div className="muse-list-head">
          <strong>Chats</strong>
          <button
            type="button"
            className="muse-text-btn"
            onClick={onNewSideChat}
            disabled={newChatBusy}
          >
            New side chat
          </button>
        </div>
        {main ? (
          <button
            type="button"
            className={`muse-row${activeId === main.id && surface === 'chat' ? ' is-on' : ''}`}
            onClick={() => onOpenThread(main.id)}
          >
            <span className="muse-row-kicker">Main chat</span>
            <span className="muse-row-title">{main.title || 'Main chat'}</span>
          </button>
        ) : null}
        <div className="muse-list-label">Spaces</div>
        <button type="button" className="muse-row" onClick={onCreateSpace}>
          <span className="muse-row-title">Create a space</span>
        </button>
        {projects.map((project) => (
          <button
            key={project.id}
            type="button"
            className="muse-row"
            onClick={() => {
              const threadId = project.threadIds[0]
              if (threadId) onOpenThread(threadId)
              else onSurface('spaces')
            }}
          >
            <span className="muse-row-kicker">Project</span>
            <span className="muse-row-title">{project.title}</span>
          </button>
        ))}
        {spaces.map((space) => (
          <button key={space.id} type="button" className="muse-row" onClick={() => onOpenSpace(space)}>
            <span className="muse-row-kicker">{space.kind}</span>
            <span className="muse-row-title">{space.title}</span>
          </button>
        ))}
        <div className="muse-list-label">Side chats</div>
        {sideChats.length === 0 ? (
          <p className="muse-empty-note">Side chats stay apart from the main chat.</p>
        ) : (
          sideChats.map((thread) => (
            <button
              key={thread.id}
              type="button"
              className={`muse-row${activeId === thread.id && surface === 'chat' ? ' is-on' : ''}`}
              onClick={() => onOpenThread(thread.id)}
            >
              <span className="muse-row-title">{thread.title || 'New side chat'}</span>
            </button>
          ))
        )}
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
  const tabs: MuseSurface[] = ['chat', 'feed', 'ideas', 'goals', 'library']
  return (
    <nav className="muse-tabs" aria-label="Muse tabs">
      {tabs.map((id) => (
        <button
          key={id}
          type="button"
          className={`muse-tab${surface === id ? ' is-on' : ''}`}
          aria-current={surface === id ? 'page' : undefined}
          onClick={() => onSurface(id)}
        >
          {id === 'chat' ? 'Chat' : id[0]!.toUpperCase() + id.slice(1)}
        </button>
      ))}
    </nav>
  )
}

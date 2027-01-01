import { useMemo, useState } from 'react'
import { searchChatThreads, type ChatThread } from '../../../lib/chatHistory'
import type { ChatInboxProject, ChatInboxWorkspace } from '../../../lib/chatInbox'
import {
  CHAT_MUSE_GOAL_CATEGORIES,
  CHAT_MUSE_GOAL_CATEGORY_LABEL,
  chatMuseFeedPrompt,
  chatMuseGoalPrompt,
  chatMuseIdeasPrompt,
  collectChatMuseLibrary,
  parseChatMuseFeedReply,
  parseChatMuseGoalReply,
  parseChatMuseIdeasReply,
  readChatMuseFeed,
  readChatMuseGoals,
  readChatMuseIdeas,
  writeChatMuseFeed,
  writeChatMuseGoals,
  writeChatMuseIdeas,
  type ChatMuseFeedPost,
  type ChatMuseGoal,
  type ChatMuseGoalCategory,
  type ChatMuseIdea,
  type ChatMuseLibraryItem,
} from '../../../lib/chatMuse'
import { generateChatMuseJson } from '../../../lib/chatMuseGenerate'

export function MuseSearchSurface({
  threads,
  onOpenThread,
}: {
  threads: ChatThread[]
  onOpenThread: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const hits = useMemo(() => searchChatThreads(threads.filter((t) => !t.archived), query), [threads, query])
  return (
    <section className="muse-surface" aria-label="Search">
      <h2>Search</h2>
      <input
        className="muse-input"
        type="search"
        value={query}
        placeholder="Search chats and messages"
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="muse-stack">
        {hits.map((thread) => (
          <button key={thread.id} type="button" className="muse-card" onClick={() => onOpenThread(thread.id)}>
            <strong>{thread.title}</strong>
            <span>{thread.messages.at(-1)?.content.slice(0, 120) || 'Empty chat'}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function MuseFeedSurface({
  onDiscuss,
  onDoIt,
}: {
  onDiscuss: (post: ChatMuseFeedPost) => void
  onDoIt: (post: ChatMuseFeedPost) => void
}) {
  const [feed, setFeed] = useState(readChatMuseFeed)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openWhy, setOpenWhy] = useState<string | null>(null)

  const save = (next: typeof feed) => {
    writeChatMuseFeed(next)
    setFeed(readChatMuseFeed())
  }

  const writeFeed = async () => {
    setBusy(true)
    setError(null)
    try {
      const liked = feed.posts.filter((p) => p.liked).map((p) => p.title)
      const reply = await generateChatMuseJson(chatMuseFeedPrompt(feed.prompt, liked))
      const posts = parseChatMuseFeedReply(reply)
      save({ ...feed, promptSeen: true, posts: [...posts, ...feed.posts] })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not write the feed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="muse-surface" aria-label="Feed">
      <div className="muse-surface-head">
        <h2>Feed</h2>
        <button type="button" className="muse-primary-btn" onClick={() => void writeFeed()} disabled={busy}>
          {busy ? 'Writing…' : 'Write feed'}
        </button>
      </div>
      {!feed.promptSeen ? (
        <div className="muse-card">
          <strong>Feed instructions</strong>
          <textarea
            className="muse-input"
            rows={3}
            value={feed.prompt}
            onChange={(e) => setFeed({ ...feed, prompt: e.target.value })}
          />
          <div className="muse-row-actions">
            <button type="button" className="muse-text-btn" onClick={() => save({ ...feed, promptSeen: true })}>
              Got it
            </button>
          </div>
        </div>
      ) : (
        <label className="muse-card">
          <strong>Feed instructions</strong>
          <textarea
            className="muse-input"
            rows={2}
            value={feed.prompt}
            onChange={(e) => save({ ...feed, prompt: e.target.value })}
          />
        </label>
      )}
      {error ? <p className="muse-error">{error}</p> : null}
      {feed.posts.length === 0 ? (
        <p className="muse-empty-note">No posts yet. Write a feed when you want one.</p>
      ) : (
        feed.posts.map((post) => (
          <article key={post.id} className="muse-card">
            <strong>{post.title}</strong>
            <p>{post.body}</p>
            <div className="muse-row-actions">
              <button
                type="button"
                className="muse-text-btn"
                aria-pressed={post.liked}
                onClick={() =>
                  save({
                    ...feed,
                    posts: feed.posts.map((row) => (row.id === post.id ? { ...row, liked: !row.liked } : row)),
                  })
                }
              >
                {post.liked ? 'Liked' : 'Like'}
              </button>
              <button type="button" className="muse-text-btn" onClick={() => onDiscuss(post)}>
                Discuss
              </button>
              <button type="button" className="muse-text-btn" onClick={() => onDoIt(post)}>
                Let&apos;s do it
              </button>
              <button type="button" className="muse-text-btn" onClick={() => setOpenWhy(openWhy === post.id ? null : post.id)}>
                Why this post
              </button>
              <button
                type="button"
                className="muse-text-btn"
                onClick={() => save({ ...feed, posts: feed.posts.filter((row) => row.id !== post.id) })}
              >
                Delete
              </button>
            </div>
            {openWhy === post.id ? <p className="muse-empty-note">{post.why || 'No reason saved.'}</p> : null}
          </article>
        ))
      )}
    </section>
  )
}

export function MuseIdeasSurface({ onPick }: { onPick: (idea: ChatMuseIdea) => void }) {
  const [ideas, setIdeas] = useState(readChatMuseIdeas)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const groups = useMemo(() => {
    const map = new Map<string, ChatMuseIdea[]>()
    for (const idea of ideas) {
      const list = map.get(idea.category) || []
      list.push(idea)
      map.set(idea.category, list)
    }
    return [...map.entries()]
  }, [ideas])

  const suggest = async () => {
    setBusy(true)
    setError(null)
    try {
      const reply = await generateChatMuseJson(chatMuseIdeasPrompt())
      const next = parseChatMuseIdeasReply(reply)
      writeChatMuseIdeas(next)
      setIdeas(readChatMuseIdeas())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not suggest ideas.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="muse-surface" aria-label="Ideas">
      <div className="muse-surface-head">
        <h2>Ideas</h2>
        <button type="button" className="muse-primary-btn" onClick={() => void suggest()} disabled={busy}>
          {busy ? 'Suggesting…' : 'Suggest ideas'}
        </button>
      </div>
      {error ? <p className="muse-error">{error}</p> : null}
      {groups.length === 0 ? <p className="muse-empty-note">No ideas yet.</p> : null}
      {groups.map(([category, rows]) => (
        <div key={category} className="muse-stack">
          <h3>{category}</h3>
          {rows.map((idea) => (
            <button key={idea.id} type="button" className="muse-card" onClick={() => onPick(idea)}>
              <strong>{idea.title}</strong>
              <span>{idea.blurb}</span>
            </button>
          ))}
        </div>
      ))}
    </section>
  )
}

export function MuseGoalsSurface({
  onAsk,
}: {
  onAsk: (category: ChatMuseGoalCategory, title: string) => void
}) {
  const [goals, setGoals] = useState(readChatMuseGoals)
  const [category, setCategory] = useState<ChatMuseGoalCategory>('language')
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = (next: ChatMuseGoal[]) => {
    writeChatMuseGoals(next)
    setGoals(readChatMuseGoals())
  }

  const addGoal = async () => {
    setBusy(true)
    setError(null)
    onAsk(category, title.trim())
    try {
      const reply = await generateChatMuseJson(chatMuseGoalPrompt(category, title.trim()))
      const goal = parseChatMuseGoalReply(reply, category)
      save([goal, ...goals])
      setTitle('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not draft the goal.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="muse-surface" aria-label="Goals">
      <h2>Goals</h2>
      <div className="muse-card">
        <label>
          Category
          <select
            className="muse-input"
            value={category}
            onChange={(e) => setCategory(e.target.value as ChatMuseGoalCategory)}
          >
            {CHAT_MUSE_GOAL_CATEGORIES.map((id) => (
              <option key={id} value={id}>
                {CHAT_MUSE_GOAL_CATEGORY_LABEL[id]}
              </option>
            ))}
          </select>
        </label>
        <input
          className="muse-input"
          value={title}
          placeholder="Goal title"
          onChange={(e) => setTitle(e.target.value)}
        />
        <button type="button" className="muse-primary-btn" onClick={() => void addGoal()} disabled={busy}>
          {busy ? 'Planning…' : 'Add goal'}
        </button>
      </div>
      {error ? <p className="muse-error">{error}</p> : null}
      {goals.map((goal) => (
        <article key={goal.id} className="muse-card">
          <span className="muse-row-kicker">{CHAT_MUSE_GOAL_CATEGORY_LABEL[goal.category]}</span>
          <strong>{goal.title}</strong>
          <label>
            Progress {goal.progress}%
            <input
              type="range"
              min={0}
              max={100}
              value={goal.progress}
              onChange={(e) =>
                save(
                  goals.map((row) =>
                    row.id === goal.id
                      ? { ...row, progress: Number(e.target.value), updatedAt: Date.now() }
                      : row,
                  ),
                )
              }
            />
          </label>
          <ul className="muse-steps">
            {goal.steps.map((step) => (
              <li key={step.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={step.done}
                    onChange={() =>
                      save(
                        goals.map((row) => {
                          if (row.id !== goal.id) return row
                          const steps = row.steps.map((s) => (s.id === step.id ? { ...s, done: !s.done } : s))
                          const done = steps.filter((s) => s.done).length
                          return {
                            ...row,
                            steps,
                            progress: steps.length ? Math.round((done / steps.length) * 100) : row.progress,
                            updatedAt: Date.now(),
                          }
                        }),
                      )
                    }
                  />
                  {step.text}
                </label>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="muse-text-btn"
            onClick={() => save(goals.filter((row) => row.id !== goal.id))}
          >
            Remove goal
          </button>
        </article>
      ))}
    </section>
  )
}

export function MuseLibrarySurface({
  threads,
  workspaces,
  onOpen,
}: {
  threads: ChatThread[]
  workspaces: ChatInboxWorkspace[]
  onOpen: (item: ChatMuseLibraryItem) => void
}) {
  const items = useMemo(() => collectChatMuseLibrary(threads, workspaces), [threads, workspaces])
  return (
    <section className="muse-surface" aria-label="Library">
      <h2>Library</h2>
      {items.length === 0 ? <p className="muse-empty-note">Nothing saved from chat yet.</p> : null}
      <div className="muse-stack">
        {items.map((item) => (
          <button key={item.id} type="button" className="muse-card" onClick={() => onOpen(item)}>
            {item.imageUrl ? <img className="muse-lib-thumb" src={item.imageUrl} alt="" /> : null}
            <strong>{item.title}</strong>
            <span>
              {item.kind}
              {item.detail ? ` · ${item.detail}` : ''}
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function MuseSpacesSurface({
  projects,
  workspaces,
  onOpenProject,
  onOpenSpace,
  onCreateSpace,
}: {
  projects: ChatInboxProject[]
  workspaces: ChatInboxWorkspace[]
  onOpenProject: (project: ChatInboxProject) => void
  onOpenSpace: (workspace: ChatInboxWorkspace) => void
  onCreateSpace: () => void
}) {
  return (
    <section className="muse-surface" aria-label="Spaces">
      <div className="muse-surface-head">
        <h2>Spaces</h2>
        <button type="button" className="muse-primary-btn" onClick={onCreateSpace}>
          Create a space
        </button>
      </div>
      <div className="muse-stack">
        {projects.map((project) => (
          <button key={project.id} type="button" className="muse-card" onClick={() => onOpenProject(project)}>
            <strong>{project.title}</strong>
            <span>Project</span>
          </button>
        ))}
        {workspaces.map((workspace) => (
          <button key={workspace.id} type="button" className="muse-card" onClick={() => onOpenSpace(workspace)}>
            <strong>{workspace.title}</strong>
            <span>{workspace.kind}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

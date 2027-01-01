/**
 * Muse `#/chat` shell state — main chat id, Feed / Ideas / Goals, approval log.
 * Device-local, same pattern as schedules. Generation stays user-started.
 */
import { extractChatArtifacts, type ChatArtifact } from './chatArtifacts'
import type { ChatThread } from './chatHistory'

export const CHAT_MUSE_STATE_KEY = 'yue-chat-muse-state-v1'
export const CHAT_MUSE_FEED_KEY = 'yue-chat-muse-feed-v1'
export const CHAT_MUSE_IDEAS_KEY = 'yue-chat-muse-ideas-v1'
export const CHAT_MUSE_GOALS_KEY = 'yue-chat-muse-goals-v1'
export const CHAT_MUSE_APPROVALS_KEY = 'yue-chat-muse-approvals-v1'
export const CHAT_MUSE_CHANGED_EVENT = 'yue-chat-muse-changed'

export const CHAT_MUSE_FEED_MAX = 24
export const CHAT_MUSE_IDEAS_MAX = 24
export const CHAT_MUSE_GOALS_MAX = 16
export const CHAT_MUSE_APPROVALS_MAX = 40
export const CHAT_MUSE_FEED_PROMPT_MAX = 400

export const CHAT_MUSE_GOAL_CATEGORIES = [
  'language',
  'travel',
  'work',
  'health',
  'other',
] as const

export type ChatMuseGoalCategory = (typeof CHAT_MUSE_GOAL_CATEGORIES)[number]

export const CHAT_MUSE_GOAL_CATEGORY_LABEL: Record<ChatMuseGoalCategory, string> = {
  language: 'Language',
  travel: 'Travel',
  work: 'Work',
  health: 'Health',
  other: 'Something else',
}

export type ChatMuseFeedPost = {
  id: string
  title: string
  body: string
  why: string
  action: string
  liked: boolean
  createdAt: number
}

export type ChatMuseFeedState = {
  prompt: string
  promptSeen: boolean
  posts: ChatMuseFeedPost[]
}

export type ChatMuseIdea = {
  id: string
  category: string
  title: string
  blurb: string
  prompt: string
}

export type ChatMuseGoalStep = {
  id: string
  text: string
  done: boolean
}

export type ChatMuseGoal = {
  id: string
  category: ChatMuseGoalCategory
  title: string
  steps: ChatMuseGoalStep[]
  progress: number
  scheduleId?: string
  threadId?: string
  updatedAt: number
}

export type ChatMuseApprovalKind = 'keep' | 'reject' | 'consent' | 'needs_you'

export type ChatMuseApproval = {
  id: string
  kind: ChatMuseApprovalKind
  label: string
  at: number
}

export type ChatMuseShellState = {
  mainThreadId: string
}

export type ChatMuseLibraryItem = {
  id: string
  kind: 'artifact' | 'image' | 'file' | 'workspace'
  title: string
  threadId?: string
  workspaceId?: string
  detail?: string
  artifact?: ChatArtifact
  imageUrl?: string
}

const HOSTED_IMAGE_RE = /!\[[^\]]*\]\((\/api\/chat\/generated-images\/[0-9a-f-]{36})\)/gi

function uid(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return `${prefix}_${crypto.randomUUID()}`
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function emitChanged() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(CHAT_MUSE_CHANGED_EVENT))
}

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    emitChanged()
  } catch {
    /* ignore */
  }
}

function clip(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

export function readChatMuseShellState(): ChatMuseShellState {
  const raw = readJson(CHAT_MUSE_STATE_KEY)
  const id =
    raw && typeof raw === 'object' && typeof (raw as ChatMuseShellState).mainThreadId === 'string'
      ? (raw as ChatMuseShellState).mainThreadId.trim()
      : ''
  return { mainThreadId: id }
}

export function writeChatMuseMainThreadId(mainThreadId: string) {
  writeJson(CHAT_MUSE_STATE_KEY, { mainThreadId: mainThreadId.trim() })
}

/** Current thread if it is a real chat, else the oldest open thread, else empty. */
export function pickChatMuseMainThreadId(
  threads: Array<Pick<ChatThread, 'id' | 'archived' | 'updatedAt'>>,
  activeId: string,
  storedMainId: string,
): string {
  const open = threads.filter((t) => !t.archived && t.id)
  if (storedMainId && open.some((t) => t.id === storedMainId)) return storedMainId
  if (activeId && open.some((t) => t.id === activeId)) return activeId
  const oldest = [...open].sort((a, b) => a.updatedAt - b.updatedAt)[0]
  return oldest?.id || ''
}

export function splitChatMuseThreads<T extends Pick<ChatThread, 'id' | 'archived'>>(
  threads: T[],
  mainThreadId: string,
): { main: T | null; side: T[] } {
  const open = threads.filter((t) => !t.archived)
  const main = open.find((t) => t.id === mainThreadId) || null
  const side = open.filter((t) => t.id !== mainThreadId)
  return { main, side }
}

export function normalizeChatMuseFeed(raw: unknown): ChatMuseFeedState {
  const row = raw && typeof raw === 'object' ? (raw as Partial<ChatMuseFeedState>) : {}
  const postsIn = Array.isArray(row.posts) ? row.posts : []
  const posts: ChatMuseFeedPost[] = []
  for (const item of postsIn) {
    if (!item || typeof item !== 'object') continue
    const post = item as Partial<ChatMuseFeedPost>
    const title = clip(post.title, 80)
    const body = clip(post.body, 600)
    if (!title || !body) continue
    posts.push({
      id: clip(post.id, 80) || uid('feed'),
      title,
      body,
      why: clip(post.why, 280),
      action: clip(post.action, 240),
      liked: Boolean(post.liked),
      createdAt: Number(post.createdAt) || Date.now(),
    })
    if (posts.length >= CHAT_MUSE_FEED_MAX) break
  }
  return {
    prompt: clip(row.prompt, CHAT_MUSE_FEED_PROMPT_MAX) || 'Write a short feed about what I have been working on.',
    promptSeen: Boolean(row.promptSeen),
    posts,
  }
}

export function readChatMuseFeed(): ChatMuseFeedState {
  return normalizeChatMuseFeed(readJson(CHAT_MUSE_FEED_KEY))
}

export function writeChatMuseFeed(state: ChatMuseFeedState) {
  writeJson(CHAT_MUSE_FEED_KEY, normalizeChatMuseFeed(state))
}

export function normalizeChatMuseIdeas(raw: unknown): ChatMuseIdea[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { ideas?: unknown }).ideas)
      ? (raw as { ideas: unknown[] }).ideas
      : []
  const out: ChatMuseIdea[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const row = item as Partial<ChatMuseIdea>
    const title = clip(row.title, 80)
    const prompt = clip(row.prompt, 400)
    if (!title || !prompt) continue
    out.push({
      id: clip(row.id, 80) || uid('idea'),
      category: clip(row.category, 40) || 'Ideas',
      title,
      blurb: clip(row.blurb, 220),
      prompt,
    })
    if (out.length >= CHAT_MUSE_IDEAS_MAX) break
  }
  return out
}

export function readChatMuseIdeas(): ChatMuseIdea[] {
  return normalizeChatMuseIdeas(readJson(CHAT_MUSE_IDEAS_KEY))
}

export function writeChatMuseIdeas(ideas: ChatMuseIdea[]) {
  writeJson(CHAT_MUSE_IDEAS_KEY, normalizeChatMuseIdeas(ideas))
}

export function normalizeChatMuseGoalCategory(raw: unknown): ChatMuseGoalCategory {
  return CHAT_MUSE_GOAL_CATEGORIES.includes(raw as ChatMuseGoalCategory)
    ? (raw as ChatMuseGoalCategory)
    : 'other'
}

export function normalizeChatMuseGoals(raw: unknown): ChatMuseGoal[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { goals?: unknown }).goals)
      ? (raw as { goals: unknown[] }).goals
      : []
  const out: ChatMuseGoal[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const row = item as Partial<ChatMuseGoal>
    const title = clip(row.title, 80)
    if (!title) continue
    const stepsIn = Array.isArray(row.steps) ? row.steps : []
    const steps: ChatMuseGoalStep[] = []
    for (const step of stepsIn) {
      if (!step || typeof step !== 'object') continue
      const text = clip((step as ChatMuseGoalStep).text, 160)
      if (!text) continue
      steps.push({
        id: clip((step as ChatMuseGoalStep).id, 80) || uid('step'),
        text,
        done: Boolean((step as ChatMuseGoalStep).done),
      })
      if (steps.length >= 8) break
    }
    const doneCount = steps.filter((s) => s.done).length
    const progressRaw = Number(row.progress)
    const progress = Number.isFinite(progressRaw)
      ? Math.max(0, Math.min(100, Math.round(progressRaw)))
      : steps.length
        ? Math.round((doneCount / steps.length) * 100)
        : 0
    out.push({
      id: clip(row.id, 80) || uid('goal'),
      category: normalizeChatMuseGoalCategory(row.category),
      title,
      steps,
      progress,
      scheduleId: clip(row.scheduleId, 80) || undefined,
      threadId: clip(row.threadId, 80) || undefined,
      updatedAt: Number(row.updatedAt) || Date.now(),
    })
    if (out.length >= CHAT_MUSE_GOALS_MAX) break
  }
  return out
}

export function readChatMuseGoals(): ChatMuseGoal[] {
  return normalizeChatMuseGoals(readJson(CHAT_MUSE_GOALS_KEY))
}

export function writeChatMuseGoals(goals: ChatMuseGoal[]) {
  writeJson(CHAT_MUSE_GOALS_KEY, normalizeChatMuseGoals(goals))
}

export function normalizeChatMuseApprovals(raw: unknown): ChatMuseApproval[] {
  if (!Array.isArray(raw)) return []
  const out: ChatMuseApproval[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Partial<ChatMuseApproval>
    const kind = row.kind
    if (kind !== 'keep' && kind !== 'reject' && kind !== 'consent' && kind !== 'needs_you') continue
    const label = clip(row.label, 160)
    if (!label) continue
    out.push({
      id: clip(row.id, 80) || uid('appr'),
      kind,
      label,
      at: Number(row.at) || Date.now(),
    })
    if (out.length >= CHAT_MUSE_APPROVALS_MAX) break
  }
  return out.sort((a, b) => b.at - a.at)
}

export function readChatMuseApprovals(): ChatMuseApproval[] {
  return normalizeChatMuseApprovals(readJson(CHAT_MUSE_APPROVALS_KEY))
}

export function appendChatMuseApproval(kind: ChatMuseApprovalKind, label: string) {
  const next = normalizeChatMuseApprovals([
    { id: uid('appr'), kind, label, at: Date.now() },
    ...readChatMuseApprovals(),
  ])
  writeJson(CHAT_MUSE_APPROVALS_KEY, next)
}

/** Pull the first JSON object or array out of a model reply. */
export function extractChatMuseJson(text: string): unknown {
  const src = String(text || '')
  const fenced = src.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = (fenced?.[1] || src).trim()
  const startObj = body.indexOf('{')
  const startArr = body.indexOf('[')
  let start = -1
  if (startObj >= 0 && (startArr < 0 || startObj < startArr)) start = startObj
  else if (startArr >= 0) start = startArr
  if (start < 0) throw new Error('The reply was not JSON.')
  const slice = body.slice(start)
  const endObj = slice.lastIndexOf('}')
  const endArr = slice.lastIndexOf(']')
  const end = Math.max(endObj, endArr)
  if (end < 0) throw new Error('The reply was not JSON.')
  return JSON.parse(slice.slice(0, end + 1)) as unknown
}

export function parseChatMuseFeedReply(text: string): ChatMuseFeedPost[] {
  const raw = extractChatMuseJson(text)
  const posts = normalizeChatMuseFeed({ posts: Array.isArray(raw) ? raw : (raw as { posts?: unknown }).posts }).posts
  if (!posts.length) throw new Error('The feed reply had no posts.')
  return posts.map((post) => ({ ...post, liked: false, createdAt: Date.now() }))
}

export function parseChatMuseIdeasReply(text: string): ChatMuseIdea[] {
  const raw = extractChatMuseJson(text)
  const ideas = normalizeChatMuseIdeas(raw)
  if (!ideas.length) throw new Error('The ideas reply had no cards.')
  return ideas
}

export function parseChatMuseGoalReply(text: string, category: ChatMuseGoalCategory): ChatMuseGoal {
  const raw = extractChatMuseJson(text)
  const row = raw && typeof raw === 'object' ? (raw as Partial<ChatMuseGoal>) : {}
  const goals = normalizeChatMuseGoals([{ ...row, category: row.category || category, id: uid('goal') }])
  if (!goals[0]) throw new Error('The goal reply had no title.')
  return goals[0]
}

export function chatMuseFeedPrompt(feedPrompt: string, likedTitles: string[]): string {
  const liked = likedTitles.filter(Boolean).slice(0, 6)
  return [
    'Write a personal feed as JSON only. No markdown.',
    'Schema: {"posts":[{"title":"","body":"","why":"","action":""}]}',
    'Return 3 posts. title under 60 characters. body 2 short sentences. why explains the post. action is one thing the reader can do next.',
    `Feed instructions: ${feedPrompt}`,
    liked.length ? `The reader liked: ${liked.join('; ')}` : 'The reader has not liked a post yet.',
  ].join('\n')
}

export function chatMuseIdeasPrompt(): string {
  return [
    'Suggest things this chat can do, as JSON only. No markdown.',
    'Schema: {"ideas":[{"category":"","title":"","blurb":"","prompt":""}]}',
    'Return 6 ideas in categories such as Language, Travel, Work, and Planning.',
    'prompt is the message the reader would send to start that idea.',
  ].join('\n')
}

export function chatMuseGoalPrompt(category: ChatMuseGoalCategory, title: string): string {
  return [
    'Draft one goal as JSON only. No markdown.',
    'Schema: {"title":"","category":"","steps":[{"text":""}],"progress":0}',
    `Category: ${category}.`,
    title ? `Goal: ${title}` : 'Choose a concrete goal in that category.',
    'Return 3 to 5 steps.',
  ].join('\n')
}

export function collectChatMuseLibrary(
  threads: ChatThread[],
  workspaces: Array<{ id: string; title: string; kind: string }>,
): ChatMuseLibraryItem[] {
  const out: ChatMuseLibraryItem[] = []
  for (const thread of threads) {
    if (thread.archived) continue
    for (const message of thread.messages) {
      if (message.role !== 'assistant') continue
      for (const artifact of extractChatArtifacts(message.content)) {
        out.push({
          id: `${thread.id}:${message.id}:${artifact.id}`,
          kind: 'artifact',
          title: artifact.title,
          threadId: thread.id,
          detail: thread.title,
          artifact,
        })
      }
      HOSTED_IMAGE_RE.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = HOSTED_IMAGE_RE.exec(message.content)) !== null) {
        const imageUrl = match[1]
        if (!imageUrl) continue
        out.push({
          id: `${thread.id}:${message.id}:${imageUrl}`,
          kind: 'image',
          title: 'Image',
          threadId: thread.id,
          detail: thread.title,
          imageUrl,
        })
      }
    }
    for (const file of thread.workspace?.files || []) {
      out.push({
        id: `${thread.id}:file:${file.id || file.path}`,
        kind: 'file',
        title: file.path,
        threadId: thread.id,
        detail: thread.title,
      })
    }
  }
  for (const workspace of workspaces) {
    out.push({
      id: `ws:${workspace.id}`,
      kind: 'workspace',
      title: workspace.title,
      workspaceId: workspace.id,
      detail: workspace.kind,
    })
  }
  return out.slice(0, 80)
}

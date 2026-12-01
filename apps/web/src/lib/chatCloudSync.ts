/**
 * Move Inbox Projects to cloud + hydrate / debounced ongoing sync.
 * Mirrors companion prefs cloud sync debounce (`chatDeepAvatarCloudSync.ts`).
 *
 * Already cloud-backed projects also auto-push when local content is newer than
 * `cloudSyncedAt`: debounced on inbox/thread writes, flushed on tab hide /
 * blur / pagehide / online, and on a quiet interval (see
 * `CHAT_CLOUD_AUTO_SYNC_INTERVAL_MS`). Pushes are fire-and-forget so the UI
 * never waits on sync.
 *
 * API client is lazy-imported so offline smokes can exercise pure helpers
 * without Vite `import.meta.env`.
 */
import {
  CHAT_INBOX_CHANGED_EVENT,
  isCloudBackedProject,
  loadChatInbox,
  markProjectCloudSynced,
  mergeCloudProjectsIntoInbox,
  saveChatInbox,
  type ChatInboxAgent,
  type ChatInboxProject,
  type ChatInboxState,
  type ChatInboxWorkspace,
} from './chatInbox'
import {
  CHAT_THREADS_CHANGED_EVENT,
  pruneChatThreads,
  readChatThreads,
  upsertChatThread,
  writeChatThreads,
  type ChatThread,
} from './chatHistory'

export type ChatCloudProjectHydrate = {
  id: string
  title: string
  memory?: string
  createdAt: number
  updatedAt: number
  cloudId: string
  cloudSyncedAt: number
  threadIds: string[]
  defaultWorkspaceId?: string
  overseerAgentId?: string
  agents?: unknown[]
  workspaces?: unknown[]
  threads?: unknown[]
}

/** Dispatched after cloud hydrate merges threads into local history. */
export const CHAT_CLOUD_HYDRATE_EVENT = 'yue-chat-cloud-hydrate'

/** Debounce after inbox / thread writes before upserting a cloud-backed project. */
const PUSH_DEBOUNCE_MS = 900
/**
 * Periodic catch-up for cloud-backed projects whose local content is newer than
 * `cloudSyncedAt` (covers missed debounce, silent failures, long idle tabs).
 * Keep generous to avoid hammering `/api/chat/cloud/projects/:id/move`.
 */
export const CHAT_CLOUD_AUTO_SYNC_INTERVAL_MS = 45_000

let pushTimers = new Map<string, number>()
let hydrateStarted = false
let listenersStarted = false
let autoSyncStarted = false
let autoSyncInterval: number | null = null
let pushing = new Set<string>()
/** Skip debounced push while a hydrate merge is writing local IDB. */
let suppressPushUntil = 0

function online(): boolean {
  if (typeof navigator === 'undefined') return true
  return navigator.onLine !== false
}

/**
 * Newest local content mtime for a project snapshot (project / agents /
 * workspaces / linked threads). Pure helper for dirty checks + smokes.
 */
export function cloudProjectContentMtime(
  state: ChatInboxState,
  projectId: string,
  threads: ChatThread[] = readChatThreads(),
): number {
  const snap = buildCloudProjectSnapshot(state, projectId, threads)
  if (!snap) return 0
  let newest = snap.project.updatedAt
  for (const a of snap.agents) newest = Math.max(newest, a.updatedAt)
  for (const w of snap.workspaces) newest = Math.max(newest, w.updatedAt)
  for (const t of snap.threads) newest = Math.max(newest, t.updatedAt)
  return newest
}

/** True when a cloud-backed project has local content newer than last sync stamp. */
export function isCloudProjectLocallyNewer(
  project: ChatInboxProject,
  state: ChatInboxState,
  threads: ChatThread[] = readChatThreads(),
): boolean {
  if (!isCloudBackedProject(project)) return false
  const synced = project.cloudSyncedAt ?? 0
  return cloudProjectContentMtime(state, project.id, threads) > synced
}

/** Collect project-scoped agents + workspaces + pruned threads for upload. */
export function buildCloudProjectSnapshot(
  state: ChatInboxState,
  projectId: string,
  threads: ChatThread[] = readChatThreads(),
): {
  project: ChatInboxProject
  agents: ChatInboxAgent[]
  workspaces: ChatInboxWorkspace[]
  threads: ChatThread[]
} | null {
  const project = state.projects.find((p) => p.id === projectId)
  if (!project) return null
  const agents = state.agents.filter((a) => a.projectId === projectId)
  const workspaces = state.workspaces
    .filter((w) => w.projectId === projectId)
    .map((w) =>
      w.kind === 'local'
        ? { ...w, ref: undefined } // File System Access handles stay device-local
        : w,
    )
  const idSet = new Set(project.threadIds)
  for (const a of agents) {
    if (a.threadId) idSet.add(a.threadId)
  }
  const linked = threads.filter((t) => idSet.has(t.id))
  const { threads: pruned } = pruneChatThreads(linked)
  return { project, agents, workspaces, threads: pruned }
}

export async function uploadProjectToCloud(
  projectId: string,
  opts?: { state?: ChatInboxState; threads?: ChatThread[] },
): Promise<{
  cloudId: string
  cloudSyncedAt: number
  threadCount: number
  state: ChatInboxState
}> {
  if (!online()) throw new Error('You are offline — connect to move this project to cloud.')
  const state = opts?.state || (await loadChatInbox())
  const snap = buildCloudProjectSnapshot(state, projectId, opts?.threads)
  if (!snap) throw new Error('Project not found.')

  const { moveChatCloudProject } = await import('./api')
  const result = await moveChatCloudProject(projectId, {
    project: {
      id: snap.project.id,
      title: snap.project.title,
      createdAt: snap.project.createdAt,
      updatedAt: snap.project.updatedAt,
      threadIds: snap.project.threadIds,
      defaultWorkspaceId: snap.project.defaultWorkspaceId,
      overseerAgentId: snap.project.overseerAgentId,
      memory: snap.project.memory,
    },
    agents: snap.agents,
    workspaces: snap.workspaces,
    threads: snap.threads,
  })

  // Stamp must cover every uploaded content mtime (threads may outpace project.updatedAt)
  // so interval / blur dirty checks stay quiet until the next real edit.
  const uploadedMtime = cloudProjectContentMtime(state, projectId, snap.threads)
  const syncedAt = Math.max(result.cloudSyncedAt, uploadedMtime, Date.now())
  const next = markProjectCloudSynced(state, projectId, {
    cloudId: result.cloudId,
    cloudSyncedAt: syncedAt,
  })
  // Avoid an immediate re-upsert from the inbox-changed listener.
  suppressPushUntil = Date.now() + 1_500
  await saveChatInbox(next)
  return {
    cloudId: result.cloudId,
    cloudSyncedAt: syncedAt,
    threadCount: result.threadCount,
    state: next,
  }
}

/** Merge remote threads into local history (prefer newer updatedAt). */
export function mergeCloudThreadsIntoHistory(
  local: ChatThread[],
  remote: ChatThread[],
): { threads: ChatThread[]; changed: boolean } {
  if (!remote.length) return { threads: local, changed: false }
  const map = new Map<string, ChatThread>()
  for (const t of local) map.set(t.id, t)
  let changed = false
  for (const r of remote) {
    const prev = map.get(r.id)
    if (!prev || r.updatedAt >= prev.updatedAt) {
      if (!prev || r.updatedAt !== prev.updatedAt || r.messages.length !== prev.messages.length) {
        changed = true
      }
      map.set(r.id, r)
    }
  }
  const { threads } = pruneChatThreads([...map.values()])
  return { threads, changed: changed || threads.length !== local.length }
}

export async function hydrateChatCloudProjects(): Promise<{
  inbox: ChatInboxState
  threads: ChatThread[]
  importedProjects: number
}> {
  suppressPushUntil = Date.now() + 2_000
  const { fetchChatCloudProjects } = await import('./api')
  const remote = await fetchChatCloudProjects()
  const localInbox = await loadChatInbox()
  const localThreads = readChatThreads()

  if (!remote.length) {
    return { inbox: localInbox, threads: localThreads, importedProjects: 0 }
  }

  const inbox = mergeCloudProjectsIntoInbox(
    localInbox,
    remote as Parameters<typeof mergeCloudProjectsIntoInbox>[1],
  )
  const allRemoteThreads: ChatThread[] = []
  for (const p of remote) {
    if (Array.isArray(p.threads)) allRemoteThreads.push(...(p.threads as ChatThread[]))
  }
  const { threads, changed: threadsChanged } = mergeCloudThreadsIntoHistory(
    localThreads,
    allRemoteThreads,
  )

  await saveChatInbox(inbox)
  if (threadsChanged) writeChatThreads(threads)

  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent(CHAT_CLOUD_HYDRATE_EVENT, {
          detail: { inbox, threads, projects: remote },
        }),
      )
    } catch {
      /* ignore */
    }
  }

  return { inbox, threads, importedProjects: remote.length }
}

async function pushCloudProjectNow(projectId: string, opts?: { force?: boolean }) {
  if (pushing.has(projectId)) return
  if (!online()) return
  pushing.add(projectId)
  try {
    const state = await loadChatInbox()
    const project = state.projects.find((p) => p.id === projectId)
    // `find` is `T | undefined`; `isCloudBackedProject` is a boolean (not a type
    // predicate) so narrow with an explicit existence check before dirty gate.
    if (!project || !isCloudBackedProject(project)) return
    // Skip no-op upserts unless an explicit force (rare). Interval / blur /
    // debounce all share this gate so we don't hammer the API.
    if (!opts?.force && !isCloudProjectLocallyNewer(project, state)) return
    await uploadProjectToCloud(projectId, { state })
  } catch {
    /* offline / auth — local cache still works */
  } finally {
    pushing.delete(projectId)
  }
}

export function schedulePushCloudProject(projectId: string) {
  if (typeof window === 'undefined' || !projectId) return
  if (Date.now() < suppressPushUntil) return
  const prev = pushTimers.get(projectId)
  if (prev != null) window.clearTimeout(prev)
  const handle = window.setTimeout(() => {
    pushTimers.delete(projectId)
    void pushCloudProjectNow(projectId)
  }, PUSH_DEBOUNCE_MS)
  pushTimers.set(projectId, handle)
}

function scheduleAllCloudProjects(state: ChatInboxState) {
  for (const p of state.projects) {
    if (isCloudBackedProject(p)) schedulePushCloudProject(p.id)
  }
}

function scheduleCloudProjectsForThreads(threads: ChatThread[]) {
  void loadChatInbox().then((state) => {
    const touched = new Set(threads.map((t) => t.id))
    for (const p of state.projects) {
      if (!isCloudBackedProject(p)) continue
      if (p.threadIds.some((id) => touched.has(id))) schedulePushCloudProject(p.id)
      else if (
        state.agents.some(
          (a) => a.projectId === p.id && a.threadId && touched.has(a.threadId),
        )
      ) {
        schedulePushCloudProject(p.id)
      }
    }
  })
}

/**
 * Cancel pending debounces and push every cloud-backed project whose local
 * content is newer than cloud. Fire-and-forget — never blocks the UI.
 */
export function flushPendingCloudProjectPushes() {
  if (typeof window === 'undefined') return
  if (Date.now() < suppressPushUntil) return
  for (const t of pushTimers.values()) window.clearTimeout(t)
  pushTimers = new Map()
  void loadChatInbox()
    .then((state) => {
      const threads = readChatThreads()
      for (const p of state.projects) {
        if (!isCloudBackedProject(p)) continue
        if (!isCloudProjectLocallyNewer(p, state, threads)) continue
        void pushCloudProjectNow(p.id)
      }
    })
    .catch(() => {
      /* offline / IDB */
    })
}

function onVisibilityChangeFlush() {
  if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') return
  flushPendingCloudProjectPushes()
}

function onWindowBlurFlush() {
  // Window blur (switch app / click outside) — flush even if some browsers
  // keep visibilityState === 'visible' briefly. Dirty gate + `pushing` set
  // keep this from hammering when blur + visibilitychange both fire.
  flushPendingCloudProjectPushes()
}

function ensureListeners() {
  if (listenersStarted || typeof window === 'undefined') return
  listenersStarted = true
  window.addEventListener(CHAT_INBOX_CHANGED_EVENT, ((e: CustomEvent<ChatInboxState>) => {
    const state = e.detail
    if (state) scheduleAllCloudProjects(state)
  }) as EventListener)
  window.addEventListener(CHAT_THREADS_CHANGED_EVENT, ((e: CustomEvent<ChatThread[]>) => {
    const threads = e.detail
    if (Array.isArray(threads)) scheduleCloudProjectsForThreads(threads)
  }) as EventListener)
  // Tab lose-focus / background: flush dirty cloud projects so a switch-away
  // or phone Home doesn't strand the last edit behind the 900ms debounce.
  document.addEventListener('visibilitychange', onVisibilityChangeFlush)
  window.addEventListener('blur', onWindowBlurFlush)
  window.addEventListener('pagehide', flushPendingCloudProjectPushes)
  window.addEventListener('online', flushPendingCloudProjectPushes)
}

function ensureAutoSyncInterval() {
  if (autoSyncStarted || typeof window === 'undefined') return
  autoSyncStarted = true
  autoSyncInterval = window.setInterval(() => {
    flushPendingCloudProjectPushes()
  }, CHAT_CLOUD_AUTO_SYNC_INTERVAL_MS)
}

/**
 * Call once from chat shell when signed in — hydrate then start debounced push
 * + interval / visibility auto-sync for already cloud-backed projects.
 */
export function startChatCloudProjectSync() {
  ensureListeners()
  ensureAutoSyncInterval()
  if (hydrateStarted || typeof window === 'undefined') return
  hydrateStarted = true
  void hydrateChatCloudProjects().catch(() => {
    /* guest / offline */
  })
}

/** Test helper — reset module latches between smokes. */
export function resetChatCloudSyncForTests() {
  hydrateStarted = false
  listenersStarted = false
  autoSyncStarted = false
  pushing.clear()
  for (const t of pushTimers.values()) {
    if (typeof window !== 'undefined') window.clearTimeout(t)
  }
  pushTimers = new Map()
  if (autoSyncInterval != null && typeof window !== 'undefined') {
    window.clearInterval(autoSyncInterval)
  }
  autoSyncInterval = null
}

/** Convenience — upsert a single remote thread into disk without full rewrite races. */
export function upsertHydratedThread(thread: ChatThread) {
  upsertChatThread(thread)
}

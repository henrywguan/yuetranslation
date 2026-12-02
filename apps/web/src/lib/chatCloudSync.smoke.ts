/**
 * Offline smoke: cloud project snapshot / merge helpers + auto-sync dirty checks.
 * Run: npx tsx apps/web/src/lib/chatCloudSync.smoke.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildCloudProjectSnapshot,
  CHAT_CLOUD_AUTO_SYNC_INTERVAL_MS,
  CHAT_CLOUD_SYNCED_EVENT,
  cloudProjectContentMtime,
  computeUploadedCloudSyncedAt,
  isCloudProjectLocallyNewer,
  mergeCloudThreadsIntoHistory,
} from './chatCloudSync.js'
import {
  createProject,
  createWorkspace,
  deleteWorkspace,
  emptyInboxState,
  isCloudBackedProject,
  markProjectCloudSynced,
  setWorkspaceRef,
} from './chatInbox.js'
import { CHAT_DEFERRED_FEATURES } from './chatDeferred.js'
import type { ChatThread } from './chatHistory.js'

const here = dirname(fileURLToPath(import.meta.url))

let { state, project } = createProject(emptyInboxState(), 'Cloud me')
state = {
  ...state,
  projects: state.projects.map((p) =>
    p.id === project.id ? { ...p, threadIds: ['t1', 't2'] } : p,
  ),
}
const { state: withWs, workspace } = createWorkspace(state, 'local', 'Disk', project.id)
state = setWorkspaceRef(withWs, workspace.id, 'fs-handle-opaque')

const threads: ChatThread[] = [
  {
    id: 't1',
    title: 'One',
    updatedAt: 10,
    messages: [{ id: 'u', role: 'user', content: 'hi', createdAt: 1 }],
  },
  {
    id: 't2',
    title: 'Two',
    updatedAt: 20,
    messages: [{ id: 'u2', role: 'user', content: 'yo', createdAt: 2 }],
  },
  {
    id: 'loose',
    title: 'Loose',
    updatedAt: 5,
    messages: [],
  },
]

const snap = buildCloudProjectSnapshot(state, project.id, threads)
assert.ok(snap)
assert.equal(snap!.threads.length, 2)
assert.ok(!snap!.threads.some((t) => t.id === 'loose'))
const localWs = snap!.workspaces.find((w) => w.id === workspace.id)
assert.equal(localWs?.ref, undefined, 'local folder refs stripped from snapshot')

const { threads: merged, changed } = mergeCloudThreadsIntoHistory(threads, [
  {
    id: 't1',
    title: 'One (newer)',
    updatedAt: 99,
    messages: [
      { id: 'u', role: 'user', content: 'hi', createdAt: 1 },
      { id: 'a', role: 'assistant', content: 'hello', createdAt: 2 },
    ],
  },
  {
    id: 't3',
    title: 'New from cloud',
    updatedAt: 50,
    messages: [],
  },
])
assert.equal(changed, true)
assert.equal(merged.find((t) => t.id === 't1')?.title, 'One (newer)')
assert.ok(merged.some((t) => t.id === 't3'))
assert.equal(merged.find((t) => t.id === 't2')?.title, 'Two')

// Stale remote must not overwrite newer local.
const { threads: kept } = mergeCloudThreadsIntoHistory(
  [{ id: 't1', title: 'Local new', updatedAt: 200, messages: [] }],
  [{ id: 't1', title: 'Remote old', updatedAt: 50, messages: [] }],
)
assert.equal(kept[0]?.title, 'Local new')

// Dirty check: content mtime follows newest linked thread / project.
const mtime = cloudProjectContentMtime(state, project.id, threads)
assert.ok(mtime >= 20, 'mtime covers newest linked thread')
assert.ok(mtime >= (state.projects.find((p) => p.id === project.id)?.updatedAt ?? 0))

const clouded = markProjectCloudSynced(state, project.id, {
  cloudId: project.id,
  cloudSyncedAt: mtime,
})
const cloudProj = clouded.projects.find((p) => p.id === project.id)!
assert.ok(isCloudBackedProject(cloudProj))
assert.equal(
  isCloudProjectLocallyNewer(cloudProj, clouded, threads),
  false,
  'synced stamp quiet when content mtime ≤ cloudSyncedAt',
)

const dirtyThreads: ChatThread[] = threads.map((t) =>
  t.id === 't2' ? { ...t, updatedAt: mtime + 5_000, title: 'Two (edited)' } : t,
)
assert.equal(
  isCloudProjectLocallyNewer(cloudProj, clouded, dirtyThreads),
  true,
  'thread edit after sync marks project locally newer',
)

const notCloud = state.projects.find((p) => p.id === project.id)!
assert.equal(
  isCloudProjectLocallyNewer(notCloud, state, dirtyThreads),
  false,
  'device-local projects never auto-sync',
)

// Mid-flight edit preservation: uploaded stamp stays at snapshot mtime (not post-response Date.now()),
// and stamping reloaded state with preserveNewerLocalEdits keeps concurrent edits dirty.
const uploadedStamp = computeUploadedCloudSyncedAt(mtime, mtime + 5_000, mtime + 2_000)
assert.equal(uploadedStamp, mtime, 'uploaded stamp tracks snapshot content mtime')
const editedMidFlight = {
  ...clouded,
  projects: clouded.projects.map((p) =>
    p.id === project.id ? { ...p, title: 'Renamed mid-flight', updatedAt: mtime + 1_500 } : p,
  ),
}
const stampedAfterFlight = markProjectCloudSynced(editedMidFlight, project.id, {
  cloudId: project.id,
  cloudSyncedAt: uploadedStamp,
  preserveNewerLocalEdits: true,
})
const postFlightProj = stampedAfterFlight.projects.find((p) => p.id === project.id)!
assert.equal(postFlightProj.title, 'Renamed mid-flight', 'reloaded state preserves concurrent title edit')
assert.equal(
  isCloudProjectLocallyNewer(postFlightProj, stampedAfterFlight, threads),
  true,
  'mid-flight project edit remains dirty after earlier upload finishes',
)

// Deleting a workspace from a cloud-backed project bumps project.updatedAt so auto-sync sees it.
const afterDelWs = deleteWorkspace(
  {
    ...clouded,
    projects: clouded.projects.map((p) =>
      p.id === project.id ? { ...p, updatedAt: mtime - 10_000, cloudSyncedAt: mtime - 5_000 } : p,
    ),
  },
  workspace.id,
)
const delWsProj = afterDelWs.projects.find((p) => p.id === project.id)!
assert.equal(
  isCloudProjectLocallyNewer(delWsProj, afterDelWs, threads),
  true,
  'deleting a workspace marks its cloud-backed project locally newer',
)

assert.equal(CHAT_CLOUD_SYNCED_EVENT, 'yue-chat-cloud-synced')

assert.ok(CHAT_CLOUD_AUTO_SYNC_INTERVAL_MS >= 30_000, 'interval stays ≥30s to avoid API hammering')
assert.ok(CHAT_CLOUD_AUTO_SYNC_INTERVAL_MS <= 120_000, 'interval stays ≤2m for reliability')

assert.ok(
  CHAT_DEFERRED_FEATURES.includes('supabase_cloud_thread_sync'),
  'full loose-thread sync still deferred',
)

const deferred = readFileSync(join(here, 'chatDeferred.ts'), 'utf8')
assert.match(deferred, /Project-scoped cloud move/, 'deferred note mentions project cloud sync')

const historyHdr = readFileSync(join(here, 'chatHistory.ts'), 'utf8')
assert.match(historyHdr, /Move project to cloud|chatCloudSync/, 'history header notes cloud move')

const syncSrc = readFileSync(join(here, 'chatCloudSync.ts'), 'utf8')
assert.match(syncSrc, /schedulePushCloudProject/)
assert.match(syncSrc, /startChatCloudProjectSync/)
assert.match(syncSrc, /stopChatCloudProjectSync/)
assert.match(syncSrc, /hydrateChatCloudProjects/)
assert.match(syncSrc, /flushPendingCloudProjectPushes/)
assert.match(syncSrc, /isCloudProjectLocallyNewer/)
assert.match(syncSrc, /CHAT_CLOUD_AUTO_SYNC_INTERVAL_MS/)
assert.match(syncSrc, /CHAT_CLOUD_SYNCED_EVENT/)
assert.match(syncSrc, /enqueueInboxStamp/)
assert.match(syncSrc, /preserveNewerLocalEdits:\s*true/)
assert.match(syncSrc, /visibilitychange/)
assert.match(syncSrc, /addEventListener\('blur'/)
assert.match(syncSrc, /pagehide/)
assert.match(syncSrc, /addEventListener\('online'/)
assert.match(syncSrc, /ensureAutoSyncInterval/)

const useInboxSrc = readFileSync(
  join(here, '../pages/chat/inbox/useChatInbox.ts'),
  'utf8',
)
assert.match(useInboxSrc, /CHAT_CLOUD_SYNCED_EVENT/, 'useChatInbox mirrors background cloud sync stamps')

const authSrc = readFileSync(join(here, 'auth.ts'), 'utf8')
assert.match(authSrc, /stopChatCloudProjectSync/, 'signOut stops cloud project auto-sync')

const auiPageSrc = readFileSync(join(here, '../pages/chat/aui/ChatAuiPage.tsx'), 'utf8')
assert.match(auiPageSrc, /stopChatCloudProjectSync/, 'ChatAuiPage stops cloud sync when logged out')

console.log('chatCloudSync.smoke: ok')

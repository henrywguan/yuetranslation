/**
 * Offline smoke: Muse `#/chat` shell flag, thread roles, parsers, settings.
 * Run: npx tsx apps/web/src/lib/chatMuse.smoke.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setChatAuiEnabled } from './chatAuiFlag'
import {
  CHAT_MUSE_APPROVALS_MAX,
  CHAT_MUSE_FEED_MAX,
  CHAT_MUSE_GOALS_MAX,
  CHAT_MUSE_IDEAS_MAX,
  collectChatMuseLibrary,
  normalizeChatMuseApprovals,
  normalizeChatMuseFeed,
  normalizeChatMuseGoals,
  normalizeChatMuseIdeas,
  parseChatMuseFeedReply,
  parseChatMuseGoalReply,
  parseChatMuseIdeasReply,
  pickChatMuseMainThreadId,
  splitChatMuseThreads,
} from './chatMuse'
import { CHAT_MUSE_FLAG_KEY, isChatMuseEnabled, setChatMuseEnabled } from './chatMuseFlag'
import { normalizeChatMuseLookState } from './chatMuseLook'

const mem = new Map<string, string>()
;(globalThis as { localStorage?: Storage }).localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k, v) => {
    mem.set(k, String(v))
  },
  removeItem: (k) => {
    mem.delete(k)
  },
  clear: () => mem.clear(),
  key: () => null,
  get length() {
    return mem.size
  },
} as Storage

mem.clear()
setChatAuiEnabled(true)
assert.equal(CHAT_MUSE_FLAG_KEY, 'yue-chat-muse-v1')
assert.equal(isChatMuseEnabled(), false, 'Muse stays off until opted in')
setChatMuseEnabled(true)
assert.equal(isChatMuseEnabled(), true, 'explicit 1 → Muse on')
setChatAuiEnabled(false)
assert.equal(isChatMuseEnabled(), false, 'classic wins over Muse')
setChatAuiEnabled(true)
setChatMuseEnabled(false)

const threads = [
  { id: 'new', archived: false, updatedAt: 30 },
  { id: 'old', archived: false, updatedAt: 10 },
  { id: 'gone', archived: true, updatedAt: 40 },
]
assert.equal(pickChatMuseMainThreadId(threads, 'new', 'old'), 'old', 'stored main wins')
assert.equal(pickChatMuseMainThreadId(threads, 'new', 'gone'), 'new', 'active thread if stored main is gone')
assert.equal(pickChatMuseMainThreadId(threads, '', ''), 'old', 'oldest open thread when nothing is active')
const split = splitChatMuseThreads(
  [
    { id: 'main', archived: false },
    { id: 'side', archived: false },
    { id: 'arch', archived: true },
  ],
  'main',
)
assert.equal(split.main?.id, 'main')
assert.deepEqual(
  split.side.map((t) => t.id),
  ['side'],
)

const feed = parseChatMuseFeedReply(
  '```json\n{"posts":[{"title":"Harbor notes","body":"A short post.","why":"You asked about the pier.","action":"Plan tomorrow"}]}\n```',
)
assert.equal(feed[0]?.title, 'Harbor notes')
assert.equal(feed[0]?.liked, false)

const ideas = parseChatMuseIdeasReply(
  '{"ideas":[{"category":"Travel","title":"Weekend plan","blurb":"Two days","prompt":"Plan a weekend"}]}',
)
assert.equal(ideas[0]?.category, 'Travel')

const goal = parseChatMuseGoalReply(
  '{"title":"Practice tones","steps":[{"text":"Listen daily"}],"progress":10}',
  'language',
)
assert.equal(goal.category, 'language')
assert.equal(goal.steps[0]?.text, 'Listen daily')

assert.equal(normalizeChatMuseFeed({ posts: Array.from({ length: 40 }, (_, i) => ({ title: `T${i}`, body: 'Body' })) }).posts.length, CHAT_MUSE_FEED_MAX)
assert.equal(
  normalizeChatMuseIdeas(Array.from({ length: 40 }, (_, i) => ({ title: `I${i}`, prompt: 'Go' }))).length,
  CHAT_MUSE_IDEAS_MAX,
)
assert.equal(
  normalizeChatMuseGoals(Array.from({ length: 30 }, (_, i) => ({ title: `G${i}` }))).length,
  CHAT_MUSE_GOALS_MAX,
)
assert.equal(
  normalizeChatMuseApprovals(
    Array.from({ length: 50 }, (_, i) => ({ kind: 'keep', label: `Kept ${i}`, at: i })),
  ).length,
  CHAT_MUSE_APPROVALS_MAX,
)

const library = collectChatMuseLibrary(
  [
    {
      id: 't1',
      title: 'Main chat',
      updatedAt: 1,
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          createdAt: 1,
          content: 'See ![shot](/api/chat/generated-images/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee)\n```html\n<p>Hi there friend, this preview is long enough</p>\n```',
        },
      ],
      workspace: { updatedAt: 1, files: [{ id: 'f1', path: 'notes.md', updatedAt: 1 }] },
    },
  ],
  [{ id: 'w1', title: 'Desk', kind: 'files' }],
)
assert.ok(library.some((item) => item.kind === 'image'))
assert.ok(library.some((item) => item.kind === 'file'))
assert.ok(library.some((item) => item.kind === 'workspace'))

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const settings = readFileSync(join(root, 'pages/chat/inbox/InboxSettingsMenu.tsx'), 'utf8')
const headerAt = settings.indexOf('inbox-settings-panel-header')
const museAt = settings.indexOf('Muse chat UI')
const classicAt = settings.indexOf('Classic chat UI')
assert.ok(headerAt >= 0 && museAt > headerAt, 'Muse choice sits under the settings header')
assert.ok(classicAt > museAt, 'Classic remains in the Chat UI group')
assert.match(settings, /Inbox chat UI/, 'Inbox chat UI choice')
assert.match(readFileSync(join(root, 'App.tsx'), 'utf8'), /ChatMusePage/, 'App routes Muse')
assert.match(settings, /clearChatShellQueryOverrides/, 'settings clears muse query before reload')
assert.match(
  readFileSync(join(root, 'pages/chat/muse/MuseNav.tsx'), 'utf8'),
  /InboxSettingsMenu/,
  'Muse sidebar keeps settings reachable',
)
assert.match(
  readFileSync(join(root, 'pages/chat/muse/ChatMusePage.tsx'), 'utf8'),
  /New side chat/,
  'Muse can start a side chat',
)
assert.match(
  readFileSync(join(root, 'pages/chat/muse/MuseProfileRail.tsx'), 'utf8'),
  /Scheduled tasks/,
  'profile includes scheduled tasks',
)
assert.doesNotMatch(
  readFileSync(join(root, 'pages/chat/muse/MuseProfileRail.tsx'), 'utf8'),
  /Mail/,
  'profile omits mail',
)
assert.match(
  readFileSync(join(root, 'lib/chatMuseGenerate.ts'), 'utf8'),
  /chatMode: 'ask'/,
  'surface generation uses Ask mode',
)
const looks = normalizeChatMuseLookState({
  selectedId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  name: 'Harbor guide',
  looks: [{ id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', prompt: 'teal scarf', createdAt: 1 }],
})
assert.equal(looks.selectedId, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee')
assert.equal(looks.name, 'Harbor guide')
assert.equal(normalizeChatMuseLookState({ selectedId: 'nope', looks: [] }).selectedId, null)
assert.match(
  readFileSync(join(root, 'pages/chat/muse/MuseProfileRail.tsx'), 'utf8'),
  /Generate portrait/,
  'profile can generate a custom Muse portrait',
)
assert.match(
  readFileSync(join(root, 'pages/chat/muse/MuseAvatar.tsx'), 'utf8'),
  /readChatMuseLookObjectUrl/,
  'Muse avatar can show the chosen custom portrait',
)
const museNav = readFileSync(join(root, 'pages/chat/muse/MuseNav.tsx'), 'utf8')
assert.match(museNav, /muse-nav-icon/, 'sidebar rows lead with an icon')
assert.match(museNav, /muse-list-foot/, 'sidebar footer holds settings, search, and new side chat')
assert.match(museNav, /aria-label=\{tab.label\}/, 'bottom tabs are icon buttons with accessible names')
assert.match(
  readFileSync(join(root, 'pages/chat/muse/Muse.css'), 'utf8'),
  /\.muse-tabs[\s\S]*border-radius:\s*999px/,
  'bottom tabs sit in a rounded capsule',
)

console.log('chatMuse.smoke: ok')

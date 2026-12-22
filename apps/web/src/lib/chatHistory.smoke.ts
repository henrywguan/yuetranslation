import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  appendChatMessage,
  emptyThread,
  patchAssistantContent,
  apiMessagesFromThread,
  pruneChatThreads,
  API_CHAT_MESSAGES_MAX,
  CHAT_HYDRATE_MAX_RAW_BYTES,
  MAX_CONTENT_CHARS,
  MAX_REASONING_CHARS,
  type ChatThread,
} from './chatHistory.js'

const t0 = emptyThread()
assert.equal(t0.title, 'New chat')
assert.equal(t0.messages.length, 0)

const { thread: t1 } = appendChatMessage(t0, 'user', 'Hello world from DeepSeek')
assert.match(t1.title, /Hello world/)
assert.equal(t1.messages.length, 1)

const { thread: t2, message } = appendChatMessage(t1, 'assistant', '')
const t3 = patchAssistantContent(t2, message.id, 'Hi there', {
  reasoning: 'consider greeting',
  thoughtMs: 1400,
})
assert.equal(t3.messages.at(-1)?.content, 'Hi there')
assert.equal(t3.messages.at(-1)?.reasoning, 'consider greeting')
assert.equal(t3.messages.at(-1)?.thoughtMs, 1400)

const api = apiMessagesFromThread(t3)
assert.deepEqual(api, [
  { role: 'user', content: 'Hello world from DeepSeek' },
  { role: 'assistant', content: 'Hi there', reasoning: 'consider greeting' },
])

assert.equal(API_CHAT_MESSAGES_MAX, 48)
assert.equal(MAX_CONTENT_CHARS, 12_000)

const longThread: ChatThread = {
  ...emptyThread(),
  messages: Array.from({ length: API_CHAT_MESSAGES_MAX + 20 }, (_, i) => ({
    id: `m${i}`,
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    // Fat row inside the kept tail so truncate is exercised.
    content: i === 60 ? 'z'.repeat(MAX_CONTENT_CHARS + 500) : `turn-${i}`,
    createdAt: i,
  })),
}
const sanitized = apiMessagesFromThread(longThread)
assert.equal(sanitized.length, API_CHAT_MESSAGES_MAX)
assert.ok(sanitized.every((m) => m.content.length <= MAX_CONTENT_CHARS))
assert.equal(sanitized[0]?.content, 'turn-20')
assert.equal(sanitized.at(-1)?.content, `turn-${API_CHAT_MESSAGES_MAX + 19}`)
const fatApi = sanitized.find((m) => m.content.startsWith('z'))
assert.ok(fatApi)
assert.equal(fatApi!.content.length, MAX_CONTENT_CHARS)

const fat = {
  ...emptyThread(),
  messages: Array.from({ length: 10 }, (_, i) => ({
    id: `a${i}`,
    role: 'assistant' as const,
    content: 'x'.repeat(20_000),
    createdAt: i,
    reasoning: `trace-${i}-${'y'.repeat(500)}`,
    thoughtMs: 100,
  })),
}
const { threads: pruned, changed } = pruneChatThreads([fat])
assert.equal(changed, true)
assert.equal(pruned[0]!.messages.length, 10)
assert.ok(pruned[0]!.messages.every((m) => m.content.length <= MAX_CONTENT_CHARS + 10))
assert.equal(pruned[0]!.messages.filter((m) => m.reasoning).length, 4)
assert.ok(
  pruned[0]!.messages
    .filter((m) => m.reasoning)
    .every((m) => (m.reasoning?.length || 0) <= MAX_REASONING_CHARS + 10),
)
assert.ok(CHAT_HYDRATE_MAX_RAW_BYTES >= 100_000)
assert.ok(MAX_REASONING_CHARS > MAX_CONTENT_CHARS, 'DeepThink storage exceeds answer body cap')
assert.ok(MAX_REASONING_CHARS >= 48_000, 'DeepThink storage fits long research traces')

const withSteps: ChatThread = {
  ...emptyThread(),
  messages: Array.from({ length: 8 }, (_, i) => ({
    id: `s${i}`,
    role: 'assistant' as const,
    content: `ans-${i}`,
    createdAt: i,
    searchSteps: [{ kind: 'search', queries: [`q${i}`] }],
  })),
}
const { threads: prunedSteps, changed: stepsChanged } = pruneChatThreads([withSteps])
assert.equal(stepsChanged, true)
assert.equal(prunedSteps[0]!.messages.filter((m) => m.searchSteps?.length).length, 4)

const hugeReason = {
  ...emptyThread(),
  messages: [
    {
      id: 'r1',
      role: 'assistant' as const,
      content: 'short',
      createdAt: 1,
      reasoning: 'z'.repeat(MAX_REASONING_CHARS + 5_000),
      thoughtMs: 50,
    },
  ],
}
const { threads: prunedReason, changed: reasonChanged } = pruneChatThreads([hugeReason])
assert.equal(reasonChanged, true)
assert.ok((prunedReason[0]!.messages[0]!.reasoning?.length || 0) <= MAX_REASONING_CHARS + 10)

const chatPage = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../pages/ChatPage.tsx'), 'utf8')
assert.match(chatPage, /hydrateChatThreadsAsync/, 'ChatPage uses async hydrate')
assert.match(chatPage, /revealCount/, 'ChatPage reveals history in batches')
assert.match(chatPage, /ds-chat-plain/, 'Streaming answers use plain text')
assert.match(chatPage, /renderChatMarkdown/, 'Settled answers use markdown')
assert.match(
  chatPage,
  /Plain while streaming|setRich\(true\)/,
  'Settled visible assistants promote to markdown (DOM already capped)',
)
assert.match(chatPage, /clearedHeavy/, 'ChatPage surfaces oversized-history recovery')
assert.match(chatPage, /beginBatchedReveal/, 'selectThread / hydrate share batched reveal')
assert.match(
  chatPage,
  /content\.length > MAX_CONTENT_CHARS/,
  'Composer rejects oversized drafts before POST',
)
assert.match(chatPage, /uploadDeepseekChatFile|onPickFile/, 'Composer supports file attach')
assert.match(chatPage, /editUserMessage/, 'User messages can be edited')
assert.match(chatPage, /searchSteps|SearchStepsList/, 'Search step cards render')
assert.match(chatPage, /publishedAt|siteIcon|snippet/, 'Search step cards can show richer source fields')
assert.match(chatPage, /chatQuotaLabel|chatTurnsLimit/, 'Chat quota chip wired')
assert.match(chatPage, /MessageActions/, 'Message action bar present')

const apiSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), './api.ts'), 'utf8')
assert.match(apiSrc, /sanitizeDeepseekChatMessages/, 'streamDeepseekChat sanitizes wire payload')
assert.match(apiSrc, /onSearchStep|onTitle/, 'Client handles harness SSE extensions')

const mdSrc = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), './renderChatMarkdown.tsx'),
  'utf8',
)
assert.match(mdSrc, /mermaid/i, 'Markdown renders Mermaid fences')

const historySrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), './chatHistory.ts'), 'utf8')
assert.match(historySrc, /requestIdleCallback/, 'Disk flush is idle-coalesced')
assert.match(historySrc, /pinned|archived|searchChatThreads/, 'History supports pin/archive/search')
assert.match(historySrc, /siteIcon/, 'History keeps source icons')
assert.match(historySrc, /publishedAt/, 'History keeps published dates')

console.log('chatHistory.smoke: ok')

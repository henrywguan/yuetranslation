import assert from 'node:assert/strict'
import {
  canUseDeepseekChat,
  DEEPSEEK_CHAT_CONTENT_MAX,
  DEEPSEEK_CHAT_MAX_TOKENS,
  DEEPSEEK_CHAT_MAX_TOKENS_FAST,
  DEEPSEEK_CHAT_MAX_TOKENS_MAX,
  DEEPSEEK_CHAT_MESSAGES_MAX,
  DEEPSEEK_CHAT_SYSTEM,
  deepseekChatLlmExtras,
  deepseekChatMaxTokens,
  deepseekChatPayloadMessage,
  deepseekChatPayloadReason,
  deepseekChatTurnLimit,
  DeepseekChatBodySchema,
  recentDeepseekChatMessages,
  resolveDeepseekChatReasoningEffort,
  resolveDeepseekChatTurnModel,
  deepseekChatModelIsTextOnly,
  DEEPSEEK_CHAT_PRO_MODEL,
  type DeepseekChatMessage,
} from './deepseekChat.js'
import {
  deepseekAnthropicBaseUrl,
  deepseekAnthropicMessagesUrl,
  deepseekChatSupportsSearch,
} from './deepseekChatSearch.js'
import { DEEPSEEK_CHAT_SSE_HEARTBEAT_MS } from './deepseekChatRoutes.js'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

assert.match(DEEPSEEK_CHAT_SYSTEM, /helpful AI assistant/i, 'System prompt is general assistant')
assert.doesNotMatch(DEEPSEEK_CHAT_SYSTEM, /concise/i, 'Do not bias chat toward shallow brevity')
assert.match(DEEPSEEK_CHAT_SYSTEM, /thorough/i, 'Encourage thorough answers when useful')
assert.ok(DEEPSEEK_CHAT_MAX_TOKENS >= 32_768, 'Chat needs room for thinking + answer')
assert.equal(DEEPSEEK_CHAT_MAX_TOKENS_FAST, 16_384)
assert.equal(DEEPSEEK_CHAT_MAX_TOKENS_MAX, 65_536)

assert.equal(
  resolveDeepseekChatReasoningEffort({
    thinkingEnabled: true,
    thinkingAuto: true,
    userText: 'Prove that √2 is irrational',
  }),
  'max',
  'Auto hard → max effort',
)
assert.equal(
  resolveDeepseekChatReasoningEffort({
    thinkingEnabled: true,
    chatMode: 'agent',
    userText: 'Debug why this race condition hangs',
  }),
  'max',
  'hard Agent → max effort',
)
assert.equal(
  resolveDeepseekChatReasoningEffort({
    thinkingEnabled: true,
    chatMode: 'agent',
    userText: 'Draft a polite follow-up email',
  }),
  'low',
  'light draft with thinking on → low',
)
assert.equal(
  resolveDeepseekChatReasoningEffort({ thinkingEnabled: false, userText: 'hi' }),
  null,
  'thinking off → no effort',
)
assert.equal(
  deepseekChatMaxTokens({ thinkingEnabled: false }),
  DEEPSEEK_CHAT_MAX_TOKENS_FAST,
  'thinking off stays cheap',
)
assert.equal(
  deepseekChatMaxTokens({
    thinkingEnabled: true,
    thinkingAuto: true,
    userText: 'Prove the quadratic formula step by step',
  }),
  DEEPSEEK_CHAT_MAX_TOKENS_MAX,
  'max effort gets 64K headroom',
)

// Dynamic system (temporal + skills) is built per request — base stays timeless.
const { buildDeepseekChatSystem } = await import('./deepseekChatPrompt.js')
const liveSystem = buildDeepseekChatSystem({ timeZone: 'UTC', plan: 'family' })
assert.match(liveSystem, /Current datetime/)
assert.match(liveSystem, /jyut_plan_limits/)
assert.match(liveSystem, /get_date/)

const extras = deepseekChatLlmExtras()
// When OPENAI_MODEL / base URL is not DeepSeek in this smoke env, extras may be {}.
// The helper must never force thinking:disabled (that was the quality bug).
assert.notEqual(
  (extras.thinking as { type?: string } | undefined)?.type,
  'disabled',
  'Chat must not disable DeepSeek thinking',
)
if (extras.reasoning_effort) {
  assert.ok(
    ['low', 'high', 'max'].includes(String(extras.reasoning_effort)),
    'effort is a DeepSeek ladder value',
  )
}

assert.equal(canUseDeepseekChat('guest', false), false)
assert.equal(canUseDeepseekChat('free', false), false)
assert.equal(canUseDeepseekChat('family', false), true)
assert.equal(canUseDeepseekChat('business', false), true)
assert.equal(canUseDeepseekChat('free', true), true, 'Admins can chat on Free')

assert.equal(deepseekChatTurnLimit('free', false), 0)
assert.ok(deepseekChatTurnLimit('family', false) >= 0)
assert.equal(deepseekChatTurnLimit('business', true), 0, 'Admin unlimited')

const many: DeepseekChatMessage[] = Array.from({ length: 40 }, (_, i) => ({
  role: i % 2 === 0 ? 'user' : 'assistant',
  content: `m${i}`,
}))
const recent = recentDeepseekChatMessages(many)
assert.equal(recent.length, 24)
assert.equal(recent[0]?.content, 'm16')
assert.equal(recent.at(-1)?.content, 'm39')

const ok = DeepseekChatBodySchema.safeParse({
  messages: [{ role: 'user', content: 'Hello' }],
  thinking: true,
  search: true,
  timeZone: 'America/Los_Angeles',
  locale: 'en-US',
})
assert.equal(ok.success, true)
assert.equal(ok.data?.search, true)
assert.equal(ok.data?.timeZone, 'America/Los_Angeles')

const proBody = DeepseekChatBodySchema.safeParse({
  messages: [{ role: 'user', content: 'Hard proof' }],
  chatMode: 'agent',
  chatModel: 'pro',
})
assert.equal(proBody.success, true)
assert.equal(proBody.data?.chatModel, 'pro')
assert.equal(
  DeepseekChatBodySchema.safeParse({
    messages: [{ role: 'user', content: 'Nope' }],
    chatModel: 'deepseek-v4-pro',
  }).success,
  false,
  'Clients cannot inject an arbitrary model id',
)
assert.equal(deepseekChatModelIsTextOnly(DEEPSEEK_CHAT_PRO_MODEL), true)
assert.equal(deepseekChatModelIsTextOnly('deepseek-flash'), false)
assert.equal(
  resolveDeepseekChatTurnModel({ chatMode: 'ask', chatModel: 'pro' }),
  resolveDeepseekChatTurnModel({ chatMode: 'ask' }),
  'Ask ignores Pro opt-in',
)

const harnessBody = DeepseekChatBodySchema.safeParse({
  messages: [{ role: 'user', content: 'Note this' }],
  harness: true,
  workspace: { files: [{ path: 'notes/a.md', text: 'hi' }] },
})
assert.equal(harnessBody.success, true)
assert.equal(harnessBody.data?.harness, true)
assert.equal(harnessBody.data?.workspace?.files[0]?.path, 'notes/a.md')

const inboxBody = DeepseekChatBodySchema.safeParse({
  messages: [{ role: 'user', content: 'plan the workers' }],
  inboxRole: 'overseer',
  projectMemory: 'Phase B local workers',
})
assert.equal(inboxBody.success, true)
assert.equal(inboxBody.data?.inboxRole, 'overseer')
assert.equal(inboxBody.data?.projectMemory, 'Phase B local workers')

const routes = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), './deepseekChatRoutes.ts'),
  'utf8',
)
assert.match(routes, /resolveChatCapabilities/, 'Routes resolve Auto DeepThink/Search capabilities')
assert.match(routes, /thinkingAuto/, 'Routes emit Auto thinking SSE when heuristic fires')
assert.match(routes, /searchAuto/, 'Routes emit Auto searching SSE when heuristic fires')
assert.match(routes, /thinkingAuto,/, 'Routes forward thinkingAuto into harness/agent effort')
assert.match(routes, /streamDeepseekChatHarness/, 'Routes use unified Completions harness')
assert.match(routes, /streamDeepseekChatAgent/, 'Routes keep tool agent as fallback')
assert.match(routes, /inboxRole/, 'Routes forward Inbox agent role into prompt')
assert.match(routes, /projectMemory/, 'Routes forward Project memory into prompt')
assert.match(
  readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), './deepseekChatHarness.ts'),
    'utf8',
  ),
  /deepseekChatMaxTokens/,
  'Harness uses mode-aware max_tokens',
)

const autoBody = DeepseekChatBodySchema.safeParse({
  messages: [{ role: 'user', content: 'Hello' }],
  thinking: 'auto',
  search: 'auto',
})
assert.equal(autoBody.success, true, 'Body accepts thinking/search auto')
assert.equal(autoBody.data?.thinking, 'auto')
assert.equal(autoBody.data?.search, 'auto')

const agent = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), './deepseekChatAgent.ts'),
  'utf8',
)
assert.match(agent, /DEEPSEEK_CHAT_TOOLS/, 'Agent registers chat tools')
assert.match(agent, /reasoning_content/, 'Tool rounds echo reasoning_content')

const bad = DeepseekChatBodySchema.safeParse({ messages: [] })
assert.equal(bad.success, false)
assert.equal(deepseekChatPayloadReason(bad.error!), 'empty_messages')

assert.equal(DEEPSEEK_CHAT_CONTENT_MAX, 12_000, 'Align with web MAX_CONTENT_CHARS')
assert.equal(DEEPSEEK_CHAT_MESSAGES_MAX, 48)

const atCap = DeepseekChatBodySchema.safeParse({
  messages: [{ role: 'user', content: 'x'.repeat(DEEPSEEK_CHAT_CONTENT_MAX) }],
})
assert.equal(atCap.success, true, 'Content at shared max must parse')

const overContent = DeepseekChatBodySchema.safeParse({
  messages: [
    { role: 'assistant', content: 'y'.repeat(DEEPSEEK_CHAT_CONTENT_MAX + 1) },
    { role: 'user', content: 'follow-up' },
  ],
})
assert.equal(overContent.success, false)
assert.equal(deepseekChatPayloadReason(overContent.error!), 'message_too_long')
assert.match(deepseekChatPayloadMessage('message_too_long'), /too long/i)

const atMsgCap = DeepseekChatBodySchema.safeParse({
  messages: Array.from({ length: DEEPSEEK_CHAT_MESSAGES_MAX }, (_, i) => ({
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `m${i}`,
  })),
})
assert.equal(atMsgCap.success, true)

const overMsg = DeepseekChatBodySchema.safeParse({
  messages: Array.from({ length: DEEPSEEK_CHAT_MESSAGES_MAX + 1 }, (_, i) => ({
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `m${i}`,
  })),
})
assert.equal(overMsg.success, false)
assert.equal(deepseekChatPayloadReason(overMsg.error!), 'too_many_messages')
assert.match(routes, /chat_payload_invalid/, 'Routes return structured payload error code')
assert.match(routes, /deepseekChatPayloadReason/, 'Routes classify Zod failures')

assert.equal(
  deepseekAnthropicBaseUrl('https://api.deepseek.com/v1'),
  'https://api.deepseek.com/anthropic',
)
assert.equal(
  deepseekAnthropicMessagesUrl('https://api.deepseek.com/v1'),
  'https://api.deepseek.com/anthropic/v1/messages',
)
assert.equal(
  deepseekAnthropicBaseUrl('https://api.deepseek.com/v1/'),
  'https://api.deepseek.com/anthropic',
)
assert.equal(typeof deepseekChatSupportsSearch(), 'boolean')

assert.ok(
  DEEPSEEK_CHAT_SSE_HEARTBEAT_MS >= 5_000 && DEEPSEEK_CHAT_SSE_HEARTBEAT_MS <= 30_000,
  'SSE heartbeats should be frequent enough for Vercel HTTP/1.1 idle proxies',
)

const vercelJsonPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../vercel.json')
const vercel = JSON.parse(readFileSync(vercelJsonPath, 'utf8')) as {
  functions?: { 'api/index.ts'?: { maxDuration?: number } }
}
const maxDuration = vercel.functions?.['api/index.ts']?.maxDuration
assert.ok(
  typeof maxDuration === 'number' && maxDuration >= 300,
  'DeepThink chat needs api maxDuration ≥ 300s (was timing out at 60s)',
)

console.log('deepseekChat.smoke: ok')

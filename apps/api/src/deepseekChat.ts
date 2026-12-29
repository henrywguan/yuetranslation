/**
 * General DeepSeek / OpenAI-compatible chat (Family/Business #/chat).
 *
 * Unlike translate (`llmChatExtras` disables thinking to save tokens), this path
 * keeps DeepSeek thinking on so quality matches the official DeepSeek app.
 * Temporal context + tools live in deepseekChatPrompt / Tools / Agent.
 */
import { z } from 'zod'
import { DEEPSEEK_CHAT_SYSTEM_BASE, shouldAutoEnableThinking } from './deepseekChatPrompt.js'
import { env, openaiConfigured } from './env.js'
import { getAdmin } from './supabase.js'
import { currentMonthKey } from './usage.js'

/** Per-message body cap — keep in sync with web `MAX_CONTENT_CHARS`. */
export const DEEPSEEK_CHAT_CONTENT_MAX = 12_000

/** Max messages accepted on the wire (model window is DEEPSEEK_CHAT_HISTORY_LIMIT). */
export const DEEPSEEK_CHAT_MESSAGES_MAX = 48

export const DeepseekChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(DEEPSEEK_CHAT_CONTENT_MAX),
  /** Prior DeepThink trace — replayed as reasoning_content on assistant turns. */
  reasoning: z.string().trim().max(DEEPSEEK_CHAT_CONTENT_MAX).optional(),
  /** DeepSeek Files API ids on user turns (replayed every request for multi-turn context). */
  fileIds: z.array(z.string().regex(/^file-api-/)).max(5).optional(),
  /** Epoch ms — dates the metadata marker replayed on earlier user turns. */
  createdAt: z.number().finite().nonnegative().optional(),
})

export const DeepseekChatBodySchema = z.object({
  messages: z.array(DeepseekChatMessageSchema).min(1).max(DEEPSEEK_CHAT_MESSAGES_MAX),
  /** Messages the client dropped before `messages[0]`, so chunked trimming stays aligned. */
  historyOffset: z.number().int().min(0).max(1_000_000).optional(),
  /** `false` when the thread already has a name. Omit = infer from the first turn. */
  generateTitle: z.boolean().optional(),
  /**
   * DeepThink toggle — default on for DeepSeek hosts when boolean/omit.
   * `'auto'` = server heuristic (token-saving Auto profile).
   */
  thinking: z.union([z.boolean(), z.literal('auto')]).optional(),
  /**
   * Search toggle — native deepseek_web_search / read_url when host supports it.
   * `'auto'` = server heuristic (token-saving Auto profile).
   */
  search: z.union([z.boolean(), z.literal('auto')]).optional(),
  /** IANA timezone from the browser (temporal grounding). */
  timeZone: z.string().trim().max(80).optional(),
  /** BCP-47 locale hint. */
  locale: z.string().trim().max(32).optional(),
  /** Account Hub primary language (`yue`, `cmn`, `en`, …). */
  primaryLang: z.string().trim().max(24).optional(),
  /** Active companion character (`boy` / `girl` / `both`). */
  avatarCharacter: z.enum(['boy', 'girl', 'both']).optional(),
  /** User-renamed companion display name. */
  avatarName: z.string().trim().max(24).optional(),
  /** Companion trait preset. */
  avatarTrait: z.enum(['cheerful', 'calm', 'witty', 'coach']).optional(),
  /** Short companion notes from the user. */
  avatarNotes: z.string().trim().max(280).optional(),
  /** Convenience: merge onto the last user message if that row omitted fileIds. */
  fileIds: z.array(z.string().regex(/^file-api-/)).max(5).optional(),
  /**
   * Enabled chat plugins (`image`, `mcp:<id>`). Omit = default-enabled configured builtins.
   * Empty array = no plugin tools.
   */
  plugins: z.array(z.string().trim().min(1).max(64)).max(16).optional(),
  /**
   * Continue the last assistant message (Chat Prefix Completion / beta).
   * When true, the last wire message must be `assistant`.
   */
  continue: z.boolean().optional(),
  /**
   * Harness mode — enable workspace_list/read/write tools + prompt nudge.
   * Default off; client sends true when the Harness toggle is on.
   */
  harness: z.boolean().optional(),
  /**
   * Composer mode — Agent (default, tools on) · Ask (read-only) · Plan (research → plan; Build → Agent).
   * DeepThink / Search remain separate capability toggles.
   */
  chatMode: z.enum(['agent', 'ask', 'plan']).optional(),
  /**
   * Chat Inbox agent role (Phase B) — Overseer coordinates; worker implements.
   * Omit for classic single-thread chat.
   */
  inboxRole: z.enum(['overseer', 'worker']).optional(),
  /** Shared Project memory snippet (bounded) for Inbox multi-agent turns. */
  projectMemory: z.string().trim().max(8_000).optional(),
  /** Attached internal sandbox session (Phase C) — enables sandbox_* tools. */
  sandboxSessionId: z
    .string()
    .trim()
    .regex(/^sbx_[a-zA-Z0-9]+$/)
    .max(48)
    .optional(),
  /**
   * Opt-in model for this turn. `flash` (default) or `pro`.
   * Server maps `pro` to `deepseek-v4-pro` on DeepSeek hosts in Agent mode only.
   */
  chatModel: z.enum(['flash', 'pro']).optional(),
  /** Chat Inbox Project id (Overseer orchestration). */
  projectId: z.string().trim().min(1).max(80).optional(),
  /** Snapshot of Project agents for project_* tools. */
  projectAgents: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(80),
        title: z.string().trim().max(120),
        status: z.string().trim().max(32),
        role: z.enum(['overseer', 'worker', 'thread']),
        threadId: z.string().trim().max(80).optional(),
      }),
    )
    .max(80)
    .optional(),
  /** Device-local thread workspace snapshot (text files only). */
  workspace: z
    .object({
      files: z
        .array(
          z.object({
            id: z.string().trim().min(1).max(80).optional(),
            path: z.string().trim().min(1).max(180),
            mime: z.string().trim().max(120).optional(),
            text: z.string().max(100_000).optional(),
            updatedAt: z.number().optional(),
          }),
        )
        .max(20),
    })
    .optional(),
})

export type DeepseekChatMessage = z.infer<typeof DeepseekChatMessageSchema>

export type DeepseekChatPayloadReason =
  | 'empty_messages'
  | 'too_many_messages'
  | 'message_too_long'
  | 'message_empty'
  | 'invalid_role'
  | 'invalid_shape'

/** Map Zod failure → stable reason for logs + client UX. */
export function deepseekChatPayloadReason(error: z.ZodError): DeepseekChatPayloadReason {
  for (const issue of error.issues) {
    if (issue.path[0] !== 'messages') continue
    if (issue.path.length === 1) {
      if (issue.code === 'too_big') return 'too_many_messages'
      if (issue.code === 'too_small') return 'empty_messages'
    }
    if (issue.path.includes('content')) {
      if (issue.code === 'too_big') return 'message_too_long'
      if (issue.code === 'too_small') return 'message_empty'
    }
    if (issue.path.includes('role')) return 'invalid_role'
  }
  return 'invalid_shape'
}

export function deepseekChatPayloadMessage(reason: DeepseekChatPayloadReason): string {
  switch (reason) {
    case 'too_many_messages':
      return 'Chat history is too long for one request. Start a new chat.'
    case 'message_too_long':
      return 'A message is too long. Shorten it and try again.'
    case 'message_empty':
      return 'Message cannot be empty.'
    case 'empty_messages':
      return 'No messages to send.'
    case 'invalid_role':
      return 'Invalid chat message role.'
    default:
      return 'Invalid chat payload.'
  }
}

export type DeepseekChatStreamEvent =
  | { kind: 'thinking' }
  | { kind: 'reasoning'; text: string }
  | { kind: 'delta'; text: string }

/** Keep last N turns so prompts stay bounded. */
export const DEEPSEEK_CHAT_HISTORY_LIMIT = 24

/** Past the limit, drop this many messages at once so the cached prefix holds for several turns. */
export const DEEPSEEK_CHAT_HISTORY_TRIM_CHUNK = 8

/** Cheap / thinking-off output budget. */
export const DEEPSEEK_CHAT_MAX_TOKENS_FAST = 16_384

/** Standard DeepThink / tool-turn budget (~DeepSeek thinking default). */
export const DEEPSEEK_CHAT_MAX_TOKENS = 32_768

/** Auto / hard-Agent max-effort budget. */
export const DEEPSEEK_CHAT_MAX_TOKENS_MAX = 65_536

/** Max tool rounds per Completions harness / agent fallback turn. */
export const DEEPSEEK_CHAT_MAX_TOOL_ROUNDS = 10

/** Timeless base — prefer buildDeepseekChatSystem() for live requests. */
export const DEEPSEEK_CHAT_SYSTEM = DEEPSEEK_CHAT_SYSTEM_BASE

export type DeepseekChatReasoningEffort = 'low' | 'high' | 'max'

export type DeepseekChatLlmExtrasOpts = {
  thinkingEnabled?: boolean
  /** True when Auto heuristic turned DeepThink on for this turn. */
  thinkingAuto?: boolean
  chatMode?: 'agent' | 'ask' | 'plan'
  userText?: string
}

/** Default Flash id on DeepSeek hosts. */
export const DEEPSEEK_CHAT_FLASH_MODEL = 'deepseek-flash'
/** Opt-in Pro id for hardest Agent turns. Text-only; no vision. */
export const DEEPSEEK_CHAT_PRO_MODEL = 'deepseek-v4-pro'

/** Model id for #/chat (not Solo/Cam translate). */
export function deepseekChatModel(): string {
  return env.chatModel || env.openaiModel
}

/**
 * Resolve the model for one #/chat turn.
 * Default stays `deepseekChatModel()` (Flash unless YUE_CHAT_MODEL is pinned).
 * `chatModel: 'pro'` is Agent-only and only on DeepSeek hosts.
 */
export function resolveDeepseekChatTurnModel(opts: {
  chatMode?: string
  chatModel?: string
} = {}): string {
  const requested = String(opts.chatModel || '').trim().toLowerCase()
  const agent = opts.chatMode !== 'ask' && opts.chatMode !== 'plan'
  if (agent && (requested === 'pro' || requested === DEEPSEEK_CHAT_PRO_MODEL)) {
    const host = `${env.openaiBaseUrl} ${env.openaiModel} ${deepseekChatModel()}`
    if (/deepseek/i.test(host)) return DEEPSEEK_CHAT_PRO_MODEL
  }
  return deepseekChatModel()
}

/** Pro (and reasoner pins) cannot see images or Files API attachments. */
export function deepseekChatModelIsTextOnly(modelId: string): boolean {
  return /deepseek-v4-pro|deepseek-reasoner/i.test(String(modelId || ''))
}

/**
 * DeepSeek chatbot extensions (`title`, `latest_reminder`, native web tools).
 * Pro answers 400 to each of them.
 */
export function deepseekChatModelSupportsChatbotExtras(modelId: string): boolean {
  return !deepseekChatModelIsTextOnly(modelId)
}

/** True when chat should use DeepSeek thinking mode (default on for DeepSeek hosts/models). */
export function deepseekChatUsesThinking(): boolean {
  return /deepseek/i.test(`${env.openaiBaseUrl} ${env.openaiModel} ${deepseekChatModel()}`)
}

/** Native deepseek_web_search / deepseek_read_url available on this host. */
export function deepseekChatSupportsNativeWebTools(): boolean {
  return openaiConfigured() && deepseekChatUsesThinking()
}

/**
 * Map DeepThink / Auto / Agent hardness onto DeepSeek `reasoning_effort`.
 * Light drafts keep thinking off via Auto; if thinking is still on, use `low`.
 */
export function resolveDeepseekChatReasoningEffort(
  opts: DeepseekChatLlmExtrasOpts = {},
): DeepseekChatReasoningEffort | null {
  if (opts.thinkingEnabled === false) return null
  const userText = String(opts.userText || '').trim()
  const hard = Boolean(userText) && shouldAutoEnableThinking(userText)
  if (opts.thinkingAuto || (opts.chatMode !== 'ask' && opts.chatMode !== 'plan' && hard)) {
    return 'max'
  }
  if (userText && !hard) return 'low'
  return 'high'
}

/** Mode-aware Completions `max_tokens` — cheap when thinking is off / low effort. */
export function deepseekChatMaxTokens(
  opts: DeepseekChatLlmExtrasOpts & { effort?: DeepseekChatReasoningEffort | null } = {},
): number {
  if (opts.thinkingEnabled === false) return DEEPSEEK_CHAT_MAX_TOKENS_FAST
  const effort = opts.effort === undefined ? resolveDeepseekChatReasoningEffort(opts) : opts.effort
  if (effort === 'max') return DEEPSEEK_CHAT_MAX_TOKENS_MAX
  if (effort === 'low' || effort === null) return DEEPSEEK_CHAT_MAX_TOKENS_FAST
  return DEEPSEEK_CHAT_MAX_TOKENS
}

/**
 * Chat Completions extras for general chat.
 * Do NOT reuse translate's thinking:disabled — that collapses Flash to a shallow answerer.
 */
export function deepseekChatLlmExtras(
  thinkingEnabledOrOpts: boolean | DeepseekChatLlmExtrasOpts = true,
): Record<string, unknown> {
  const opts: DeepseekChatLlmExtrasOpts =
    typeof thinkingEnabledOrOpts === 'boolean'
      ? { thinkingEnabled: thinkingEnabledOrOpts }
      : thinkingEnabledOrOpts
  const thinkingEnabled = opts.thinkingEnabled !== false
  if (!deepseekChatUsesThinking()) return {}
  if (!thinkingEnabled) return { thinking: { type: 'disabled' } }
  const effort = resolveDeepseekChatReasoningEffort({ ...opts, thinkingEnabled: true })
  return {
    thinking: { type: 'enabled' },
    reasoning_effort: effort || 'high',
  }
}

/**
 * Newest messages, never more than `limit`. The start index moves in whole
 * chunks of absolute position, so consecutive turns share a cacheable prefix.
 */
export function recentDeepseekChatMessages(
  messages: DeepseekChatMessage[],
  limit = DEEPSEEK_CHAT_HISTORY_LIMIT,
  historyOffset = 0,
): DeepseekChatMessage[] {
  const offset = Math.max(0, Math.floor(historyOffset) || 0)
  const excess = offset + messages.length - limit
  if (excess <= 0) return messages
  const chunk = Math.max(1, Math.min(DEEPSEEK_CHAT_HISTORY_TRIM_CHUNK, Math.floor(limit / 2)))
  const start = Math.ceil(excess / chunk) * chunk - offset
  return start > 0 ? messages.slice(start) : messages
}

/**
 * Ask for a conversation title on the first exchange only. DeepSeek can hold
 * the end of a response up to 5s for it.
 */
export function shouldGenerateChatTitle(
  messages: DeepseekChatMessage[],
  opts: { generateTitle?: boolean; historyOffset?: number; continueReply?: boolean } = {},
): boolean {
  if (opts.generateTitle === false || opts.continueReply || opts.historyOffset) return false
  return !messages.some((m) => m.role === 'assistant')
}

export function deepseekChatTurnLimit(plan: string, isAdmin: boolean): number {
  if (isAdmin) return 0
  if (plan === 'business') return Math.max(0, env.businessChatTurns)
  if (plan === 'family') return Math.max(0, env.familyChatTurns)
  return 0
}

export function canUseDeepseekChat(plan: string, isAdmin: boolean): boolean {
  if (isAdmin) return true
  return plan === 'family' || plan === 'business'
}

export async function getDeepseekChatTurns(userId: string, month = currentMonthKey()): Promise<number> {
  const client = getAdmin()
  if (!client) return 0
  const { data, error } = await client
    .from('deepseek_chat_months')
    .select('turn_count')
    .eq('user_id', userId)
    .eq('month', month)
    .maybeSingle()
  if (error) {
    console.warn('[deepseek-chat] read turns failed:', error.message)
    return 0
  }
  return Math.max(0, Number(data?.turn_count) || 0)
}

export async function addDeepseekChatTurns(userId: string, turns = 1): Promise<number> {
  if (env.openMode) return 0
  const client = getAdmin()
  if (!client) return 0
  const month = currentMonthKey()
  const count = Math.max(0, Math.floor(turns))
  if (!count) return await getDeepseekChatTurns(userId, month)

  const { data, error } = await client.rpc('increment_deepseek_chat', {
    p_user_id: userId,
    p_month: month,
    p_turns: count,
  })
  if (!error && typeof data === 'number') return data

  if (error) {
    console.warn('[deepseek-chat] increment RPC unavailable, upserting:', error.message)
  }

  const current = await getDeepseekChatTurns(userId, month)
  const next = current + count
  const { error: upsertError } = await client.from('deepseek_chat_months').upsert(
    {
      user_id: userId,
      month,
      turn_count: next,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,month' },
  )
  if (upsertError) {
    console.error('[deepseek-chat] upsert failed:', upsertError.message)
    return current
  }
  return next
}

/**
 * Unified DeepSeek Chat Completions harness:
 * thinking + client function tools + native deepseek_web_search / deepseek_read_url,
 * conversation title, and latest_reminder metadata.
 *
 * Intentionally omits DeepSeek `safety_check` — #/chat stays uncensored / abliterated.
 */
import { openaiConfigured } from './env.js'
import { openaiBetaClient, openaiClient } from './openaiClient.js'
import {
  DEEPSEEK_CHAT_HISTORY_LIMIT,
  DEEPSEEK_CHAT_MAX_TOOL_ROUNDS,
  deepseekChatLlmExtras,
  deepseekChatMaxTokens,
  deepseekChatModel,
  deepseekChatModelIsTextOnly,
  deepseekChatModelSupportsChatbotExtras,
  deepseekChatSupportsNativeWebTools,
  deepseekChatUsesThinking,
  recentDeepseekChatMessages,
  shouldGenerateChatTitle,
  type DeepseekChatLlmExtrasOpts,
  type DeepseekChatMessage,
} from './deepseekChat.js'
import {
  applyInlineCitationMarkers,
  parseUrlCitationAnnotations,
  sourcesFromInlineCitations,
} from './deepseekChatCitations.js'
import {
  createImageSearchTurn,
  imageSearchConfigured,
  type ImageSearchStep,
} from './deepseekChatImageSearch.js'
import {
  buildDeepseekChatSystem,
  formatLatestTurnClock,
  type DeepseekChatPromptContext,
} from './deepseekChatPrompt.js'
import { reminderLanguage, reminderWeekday } from './deepseekChatReminder.js'
import {
  enrichOrderedSources,
  mergeDeepseekChatSource,
  parseDeepseekChatSourceRow,
  sourcesFromMap,
  type DeepseekChatSource,
} from './deepseekChatSources.js'
import { agentBrowserPluginRequested, createAgentBrowserTurn } from './deepseekChatAgentBrowser.js'
import { buildPluginTools } from './deepseekChatMcp.js'
import {
  createProjectStore,
  drainProjectActions,
  type ProjectAction,
  type ProjectAgentWire,
} from './deepseekChatProject.js'
import {
  DEEPSEEK_CHAT_IMAGE_SEARCH_TOOL,
  DEEPSEEK_CHAT_PROJECT_TOOLS,
  DEEPSEEK_CHAT_SANDBOX_TOOLS,
  DEEPSEEK_CHAT_TOOLS,
  DEEPSEEK_CHAT_WORKSPACE_TOOLS,
  filterToolsForChatMode,
  executeDeepseekChatToolWithTimeout,
} from './deepseekChatTools.js'
import {
  deepseekChatTextLooksLeaked,
  sanitizeDeepseekChatStreamBuffer,
  sanitizeDeepseekChatVisibleText,
} from './deepseekChatSanitize.js'
import {
  createWorkspaceStore,
  type ChatWorkspaceFileWire,
  type ChatWorkspaceStore,
} from './deepseekChatWorkspace.js'
import {
  isNoSummaryAgentStub,
  looksLikeBuildOrViewRequest,
  pathFromSandboxActivity,
  summarizeEmptyContinueRecovery,
  summarizeHarnessToolWork,
} from './deepseekChatWorkRecovery.js'

export { DEEPSEEK_CHAT_MAX_TOOL_ROUNDS }

export const DEEPSEEK_CHAT_WEB_TOOLS = [
  { type: 'deepseek_web_search' as const },
  { type: 'deepseek_read_url' as const },
]

/**
 * True when the model finished with a short "I'll search…" / "I'll look into…" /
 * "I'll check…" / "Running the searches now" style reply and never actually invoked
 * web tools — the #/chat "stopped instead of continuing" failure (Henry: Search on,
 * DeepThink + Image, visible reply stalls until Continue).
 */
export function looksLikeDeferredSearch(text: string): boolean {
  const t = String(text || '').trim()
  if (!t || t.length > 480) return false
  // Already delivered substantive content — do not treat as a deferred promise.
  if ((t.match(/\n/g) || []).length >= 4) return false
  return (
    /\b(i(?:['’]ll| will)|let me|i am going to|i'm going to)\b[\s\S]{0,100}\b(search(?:es|ing)?|look\s+(?:up|into)|investigate|research|dig\s+into|find\s+out|check (?:the )?(?:web|online|news)|find (?:the )?latest|check\b[\s\S]{0,40}\b(?:what'?s\s+new|latest|updates?|news|this\s+week))\b/i.test(
      t,
    ) ||
    /^(?:i(?:['’]ll| will)|let me)\s+(?:search|look\s+(?:up|into)|investigate|research)\b/i.test(
      t,
    ) ||
    // Status-line stopovers: "Running the searches now" (no I'll/let me).
    /\b(?:running|starting|doing|performing)\b[\s\S]{0,48}\bsearches?\b/i.test(t) ||
    /\bsearches?\s+(?:now|next)\b/i.test(t) ||
    // Bare "I'll check…" / "Let me check." with no weather/tool object.
    /^(?:sure[,.]?\s*|ok(?:ay)?[,.]?\s*)?(?:i(?:['’]ll| will)|let me)\s+check(?:\s+(?:for\s+you|that|this|it))?[.…!\s]*$/i.test(
      t,
    )
  )
}

/**
 * Combine visible reply + DeepThink reasoning: models often plan "Let me search the
 * web…" in reasoning while the streamed answer is a softer "I'll look into…".
 * Do not treat a short factual reply as deferred merely because reasoning mentioned search.
 */
export function looksLikeDeferredSearchTurn(content: string, reasoning = ''): boolean {
  if (looksLikeDeferredSearch(content)) return true
  const body = String(content || '').trim()
  const think = String(reasoning || '').trim()
  if (!think || !looksLikeDeferredSearch(think)) return false
  if (!body) return true
  // Tiny filler only ("Sure." / "One moment.") — not a real answer.
  if (body.length > 120 || (body.match(/\n/g) || []).length >= 1) return false
  // Allow … / ⋯ / multiple dots — DeepSeek often ends fillers with an ellipsis.
  return /^(?:sure|ok|okay|one moment|hang on|got it|alright|let me (?:see|check)|i(?:['’]ll| will) (?:check|see)|one moment while i (?:search|check|look))[.!…⋯]*\s*$/i.test(
    body,
  )
}

const DEFERRED_SEARCH_NUDGE =
  'You announced a web search but did not call deepseek_web_search (or deepseek_read_url). Call the web search tool now with concrete queries, then answer from the results. Do not stop after another "I\'ll search" / "I\'ll look into" / "I\'ll check" / "Running the searches now" sentence.'

/** Max silent-promise recoveries per turn (model sometimes re-announces after one nudge). */
export const MAX_DEFERRED_SEARCH_RECOVERIES = 2

/**
 * True when the model announced a client function tool (weather, fetch_url, etc.)
 * and ended the turn without any tool_calls — general tool deferral stall.
 */
export function looksLikeDeferredToolUse(text: string): boolean {
  const t = String(text || '').trim()
  if (!t || t.length > 480) return false
  if ((t.match(/\n/g) || []).length >= 4) return false
  return (
    /\b(i(?:['’]ll| will)|let me|i am going to|i'm going to)\b[\s\S]{0,80}\b(check|fetch|look up|get|call|use|run|calculate|convert)\b[\s\S]{0,100}\b(weather|forecast|url|page|link|calendar|date|time|math|units?|tool|jyut|phrase|temperature)\b/i.test(
      t,
    ) ||
    // Henry ricing / mockup path: "Let me pull up those exact widgets and the guide…"
    // Keep verbs narrow (pull up / grab) so "I'll find images…" answers do not false-stall.
    /\b(i(?:['’]ll| will)|let me|i am going to|i'm going to)\b[\s\S]{0,100}\b(pull\s+up|grab)\b[\s\S]{0,120}\b(widgets?|guides?|mockups?|splash|deviantart|medium)\b/i.test(
      t,
    ) ||
    /\b(get_weather|fetch_url|get_date|get_now|calc|convert_units|jyut_plan_limits|jyut_phrase_lookup|jyut_learn_hint|generate_image|search_images|workspace_|sandbox_|project_)\w*\b/i.test(
      t,
    )
  )
}

const DEFERRED_TOOL_NUDGE =
  'You announced using a tool but did not emit any tool_calls. Call the matching function tool now (for example get_weather, fetch_url, get_date, calc, workspace_*, or project_*), then answer from the tool result. Do not stop after another "I\'ll check…" sentence.'

const DEFERRED_TOOL_NUDGE_READONLY =
  'You announced using a tool but did not emit any tool_calls. Call a read-only function tool now (for example get_weather, fetch_url, get_date, calc, workspace_list, workspace_read), then answer from the tool result. Do not write files, spawn workers, or stop after another "I\'ll check…" sentence.'

/**
 * True when the Overseer finished with a short "I'll set up workers…" reply and never
 * called project_create_agent / project_message_agent — silent Needs Attention stall.
 */
export function looksLikeDeferredOrchestration(text: string): boolean {
  const t = String(text || '').trim()
  if (!t || t.length > 600) return false
  if ((t.match(/\n/g) || []).length >= 4) return false
  return (
    /\b(i(?:['’]ll| will)|let me|i am going to|i'm going to|i(?:['’]m| am) about to)\b[\s\S]{0,120}\b(set up|create|spawn|spin up|launch|start|stand up|orchestrat(?:e|ing)?|build)\b[\s\S]{0,120}\b(workers?|agents?|knowledge[- ]?base|project)\b/i.test(
      t,
    ) ||
    /\b(then|next|after that)\b[\s\S]{0,80}\b(set up|create|spawn|spin up|launch|start)\b[\s\S]{0,100}\b(workers?|agents?)\b/i.test(
      t,
    ) ||
    /\b(project_create_agent|project_message_agent)\b/i.test(t)
  )
}

/** Overseer said it would close/archive workers but never called project_close_agent. */
export function looksLikeDeferredClose(text: string): boolean {
  const t = String(text || '').trim()
  if (!t || t.length > 600) return false
  if ((t.match(/\n/g) || []).length >= 4) return false
  return (
    /\b(i(?:['’]ll| will)|let me|i am going to|i'm going to|i(?:['’]m| am) about to)\b[\s\S]{0,120}\b(close|archive|compact|retire|dismiss|shut down|wrap up)\b[\s\S]{0,120}\b(workers?|agents?|threads?)\b/i.test(
      t,
    ) ||
    /\b(project_close_agent)\b/i.test(t)
  )
}

const DEFERRED_ORCHESTRATION_NUDGE =
  'You announced creating or messaging Project workers but did not call project_create_agent (with a message) or project_message_agent. Call those tools now to spawn/resume workers. Do not stop after another "I\'ll set up workers" sentence — the Inbox only updates when tools run.'

const DEFERRED_CLOSE_NUDGE =
  'You announced closing, archiving, or compacting Project workers but did not call project_close_agent (with status done|canceled and a summary). Call project_close_agent now for each finished or irrelevant worker. Do not stop after another "I\'ll close workers" sentence — Tasks only update when that tool runs.'

/** Empty Continue after no-summary stub / build-view ask — nudge Agent to write viewable files. */
const EMPTY_BUILD_VIEW_NUDGE =
  'The user asked you to continue and build something they can view (or the prior turn ended with tools but no final summary). Call workspace_write or sandbox_write now to create index.html (plus any CSS/JS assets) so they can open Diffs / Workspace and preview. Then reply with a short summary of the files you wrote. Do not end with another empty reply.'

export type DeepseekChatSearchImage = {
  imageUrl: string
  url?: string
  title?: string
  siteName?: string
  siteIcon?: string
}

export type DeepseekChatSearchStep = {
  kind: string
  queries?: string[]
  url?: string
  title?: string
  siteName?: string
  snippet?: string
  siteIcon?: string
  publishedAt?: string
  /** Image-search result cards (`image_search` / `deep_image_search` / `text_image_search`). */
  images?: DeepseekChatSearchImage[]
  /** Epoch ms when temporary thumbnails expire (`text_image_search`). */
  expiresAt?: number
}

export type DeepseekChatHarnessEvent =
  | { kind: 'thinking' }
  | { kind: 'searching' }
  | { kind: 'reasoning'; text: string }
  | { kind: 'delta'; text: string }
  /** Final answer rewrite with `[n]` citation chips (Completions annotations). */
  | { kind: 'content_replace'; text: string }
  | { kind: 'sources'; sources: DeepseekChatSource[] }
  | { kind: 'search_step'; step: DeepseekChatSearchStep }
  | { kind: 'title'; title: string }
  | { kind: 'image'; url: string; prompt: string; id: string }
  | { kind: 'avatar'; action: 'list' | 'play' | 'react'; mood?: string }
  | { kind: 'workspace'; files: ChatWorkspaceFileWire[] }
  | { kind: 'project'; actions: ProjectAction[] }
  | {
      kind: 'sandbox'
      activity: {
        kind: 'diff' | 'run' | 'pr'
        path?: string
        text?: string
        argv?: string[]
        stdout?: string
        stderr?: string
        exitCode?: number
        ok?: boolean
        reviewUrl?: string
        source?: 'sandbox' | 'workspace' | 'git'
        at?: number
      }
    }

export type DeepseekChatHarnessOptions = {
  thinkingEnabled?: boolean
  /** True when Auto heuristic enabled DeepThink for this turn. */
  thinkingAuto?: boolean
  searchEnabled?: boolean
  /** Harness UI mode — workspace tools + prompt nudge. */
  harnessEnabled?: boolean
  /** Agent / Ask / Plan — Ask & Plan strip mutating tools. */
  chatMode?: 'agent' | 'ask' | 'plan'
  prompt: DeepseekChatPromptContext
  signal?: AbortSignal
  fileIds?: string[]
  /** Enabled plugin ids (`image`, `mcp:<id>`). */
  plugins?: string[]
  /** Per-user BYOK secrets for image + MCP presets. */
  pluginCreds?: import('./deepseekChatPluginKeys.js').ChatPluginCredentials
  /** Continue last assistant via Chat Prefix Completion (`prefix: true` + /beta). */
  continueReply?: boolean
  /** Incoming thread workspace snapshot (Harness). */
  workspaceFiles?: ChatWorkspaceFileWire[]
  /** Signed-in user for sandbox tools. */
  userId?: string
  /** Attached Chat Inbox sandbox session. */
  sandboxSessionId?: string
  /** Project id when Overseer turn (enables project_* tools). */
  projectId?: string
  /** Snapshot of Project agents for orchestration tools. */
  projectAgents?: ProjectAgentWire[]
  /** Resolved model id for this turn (Flash default, or Pro opt-in). */
  chatModelId?: string
  /** Offer the paid text-to-image search tool. Needs a stream consumer to show results. */
  imageSearchEnabled?: boolean
  /** `false` suppresses the conversation title request. */
  generateTitle?: boolean
  /** Messages dropped by the client before the first one sent. */
  historyOffset?: number
}

type ToolCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

type WireMsg =
  | { role: 'system'; content: string }
  | { role: 'latest_reminder'; content: string }
  | {
      role: 'user'
      content: string | Array<Record<string, unknown>>
    }
  | {
      role: 'assistant'
      content: string | null
      reasoning_content?: string | null
      tool_calls?: ToolCall[]
      /** Chat Prefix Completion — last assistant only. */
      prefix?: boolean
    }
  | { role: 'tool'; tool_call_id: string; content: string }

/** Function tools always; native web tools when Search is on and host supports them. */
export function buildDeepseekChatToolList(
  searchEnabled: boolean,
  pluginTools: unknown[] = [],
  harnessEnabled = false,
  sandboxAttached = false,
  projectAttached = false,
  chatMode: 'agent' | 'ask' | 'plan' = 'agent',
): unknown[] {
  const readOnly = chatMode === 'ask' || chatMode === 'plan'
  // Ask/Plan: skip generation plugins; keep core + read tools.
  const plugins = readOnly ? [] : pluginTools
  const tools: unknown[] = [...DEEPSEEK_CHAT_TOOLS, ...plugins]
  if (harnessEnabled) tools.push(...DEEPSEEK_CHAT_WORKSPACE_TOOLS)
  if (sandboxAttached) tools.push(...DEEPSEEK_CHAT_SANDBOX_TOOLS)
  // Plan/Ask may still list agents (read) via project_* — filter strips mutators.
  if (projectAttached) tools.push(...DEEPSEEK_CHAT_PROJECT_TOOLS)
  if (searchEnabled && deepseekChatSupportsNativeWebTools()) {
    tools.push(...DEEPSEEK_CHAT_WEB_TOOLS)
  }
  return filterToolsForChatMode(tools, chatMode)
}

/** Prefer Account Hub primary language when the client sent one. */
function languageFromPrompt(ctx: DeepseekChatPromptContext): string | null {
  const raw = String(ctx.primaryLang || '').trim()
  return reminderLanguage(raw || String(ctx.locale || '').trim() || 'en')
}

function locationFromTimeZone(timeZone: string): string {
  const tz = timeZone.trim() || 'UTC'
  const city = tz.includes('/') ? tz.slice(tz.lastIndexOf('/') + 1) : tz
  return city.replace(/_/g, ' ') || 'Unknown'
}

function reminderTimeZone(raw?: string): string {
  const tz = String(raw || '').trim()
  if (!tz) return 'UTC'
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz
  } catch {
    return 'UTC'
  }
}

/**
 * DeepSeek latest_reminder: `YYYY-MM-DD,Weekday,Location,Web,Language`
 * Must sit immediately before the user message it belongs to.
 * Null when DeepSeek does not support the language.
 */
export function formatLatestReminder(ctx: DeepseekChatPromptContext = {}): {
  role: 'latest_reminder'
  content: string
} | null {
  const language = languageFromPrompt(ctx)
  if (!language) return null
  const now = ctx.now ?? new Date()
  const timeZone = reminderTimeZone(ctx.timeZone)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)?.value || ''
  const date = `${get('year')}-${get('month')}-${get('day')}`
  const weekday = reminderWeekday(date, language)
  if (!weekday) return null
  return {
    role: 'latest_reminder',
    content: `${date},${weekday},${locationFromTimeZone(timeZone)},Web,${language}`,
  }
}

/** Date an earlier turn; ignore missing, future, or implausible client stamps. */
function earlierTurnDate(createdAt: number | undefined, now: Date): Date | null {
  if (!createdAt || createdAt < Date.UTC(2024, 0, 1)) return null
  return createdAt > now.getTime() ? now : new Date(createdAt)
}

function chatBaseParams(opts: DeepseekChatLlmExtrasOpts, modelId = deepseekChatModel()) {
  const thinkingEnabled = opts.thinkingEnabled !== false
  const thinking = deepseekChatUsesThinking() && thinkingEnabled
  const extrasOpts: DeepseekChatLlmExtrasOpts = { ...opts, thinkingEnabled }
  return {
    model: modelId,
    ...(thinking ? {} : { temperature: 0.7 as const }),
    max_tokens: deepseekChatMaxTokens(extrasOpts),
    ...deepseekChatLlmExtras(extrasOpts),
  }
}

function lastUserMessageText(messages: DeepseekChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m?.role === 'user') return m.content
  }
  return ''
}

function userContentWithFiles(
  text: string,
  fileIds?: string[],
  skipFiles = false,
): string | Array<Record<string, unknown>> {
  if (skipFiles) return text
  const ids = (fileIds || []).filter((id) => /^file-api-/.test(id)).slice(0, 5)
  if (!ids.length) return text
  return [...ids.map((file_id) => ({ type: 'file', file_id })), { type: 'text', text }]
}

function seedWireMessages(
  messages: DeepseekChatMessage[],
  prompt: DeepseekChatPromptContext,
  searchEnabled: boolean,
  /** Extra ids merged onto the last user turn (composer convenience). */
  lastTurnFileIds?: string[],
  continueReply = false,
  skipFiles = false,
  historyOffset = 0,
): WireMsg[] {
  const recent = recentDeepseekChatMessages(messages, DEEPSEEK_CHAT_HISTORY_LIMIT, historyOffset)
  const now = prompt.now ?? new Date()
  let lastUserIndex = -1
  recent.forEach((m, i) => {
    if (m.role === 'user') lastUserIndex = i
  })
  const clock = lastUserIndex >= 0 ? formatLatestTurnClock({ ...prompt, now }) : ''
  const withReminders =
    !continueReply &&
    deepseekChatModelSupportsChatbotExtras(prompt.chatModelId || deepseekChatModel())
  const system = buildDeepseekChatSystem({
    ...prompt,
    now,
    clockOnLatestTurn: Boolean(clock),
    continueReply,
    mode: 'tools',
    searchEnabled,
    harnessEnabled: prompt.harnessEnabled === true,
    visionSkipped: skipFiles && prompt.visionSkipped === true,
  })
  const out: WireMsg[] = [{ role: 'system', content: system }]

  for (let i = 0; i < recent.length; i += 1) {
    const m = recent[i]!
    const isLast = i === recent.length - 1
    if (m.role === 'user') {
      if (withReminders) {
        // Replay earlier markers so the history prefix matches the previous request.
        const at = isLast ? now : earlierTurnDate(m.createdAt, now)
        const reminder = at ? formatLatestReminder({ ...prompt, now: at }) : null
        if (reminder) out.push(reminder)
      }
      const ids = isLast
        ? [...(m.fileIds || []), ...(lastTurnFileIds || [])]
        : m.fileIds
      out.push({
        role: 'user',
        content: userContentWithFiles(
          i === lastUserIndex ? m.content + clock : m.content,
          ids,
          skipFiles,
        ),
      })
      continue
    }
    if (m.role === 'assistant') {
      const row: WireMsg = {
        role: 'assistant',
        content: m.content,
      }
      if (m.reasoning?.trim()) {
        row.reasoning_content = m.reasoning.trim()
      }
      if (continueReply && isLast) {
        row.prefix = true
      }
      out.push(row)
      continue
    }
    out.push({ role: m.role, content: m.content })
  }
  return out
}

export function collectSourcesFromServerCall(
  call: Record<string, unknown>,
  into: Map<string, DeepseekChatSource>,
) {
  const sources = call.sources
  if (Array.isArray(sources)) {
    for (const s of sources) {
      if (!s || typeof s !== 'object') continue
      const parsed = parseDeepseekChatSourceRow(s as Record<string, unknown>)
      if (parsed) mergeDeepseekChatSource(into, parsed)
    }
  }
  const page = call.page
  if (page && typeof page === 'object') {
    const parsed = parseDeepseekChatSourceRow(page as Record<string, unknown>)
    if (parsed) mergeDeepseekChatSource(into, parsed)
  }
}

export function stepFromServerCall(call: Record<string, unknown>): DeepseekChatSearchStep {
  const action = (call.action || {}) as Record<string, unknown>
  const kind = String(call.kind || action.type || call.type || 'search')
  const step: DeepseekChatSearchStep = { kind }
  if (Array.isArray(action.queries)) {
    step.queries = action.queries.map((q) => String(q)).filter(Boolean)
  }
  if (typeof action.url === 'string') step.url = action.url
  const page = call.page as Record<string, unknown> | undefined
  if (page) {
    if (typeof page.url === 'string') step.url = page.url
    if (typeof page.title === 'string') step.title = page.title
  }
  const sources = call.sources
  if (Array.isArray(sources) && sources[0] && typeof sources[0] === 'object') {
    const s0 = sources[0] as Record<string, unknown>
    if (typeof s0.title === 'string') step.title = s0.title
    if (typeof s0.site_name === 'string') step.siteName = s0.site_name
    if (typeof s0.snippet === 'string') step.snippet = s0.snippet
    if (typeof s0.url === 'string') step.url = s0.url
    const parsed = parseDeepseekChatSourceRow(s0)
    if (parsed?.siteIcon) step.siteIcon = parsed.siteIcon
    if (parsed?.publishedAt) step.publishedAt = parsed.publishedAt
    if (parsed?.siteName && !step.siteName) step.siteName = parsed.siteName
    if (parsed?.snippet && !step.snippet) step.snippet = parsed.snippet
  }
  // Image search results carry `image_url` for gallery cards.
  if (/image_search/i.test(kind) && Array.isArray(sources)) {
    const images: DeepseekChatSearchImage[] = []
    for (const raw of sources) {
      if (!raw || typeof raw !== 'object') continue
      const row = raw as Record<string, unknown>
      const imageUrl =
        (typeof row.image_url === 'string' && row.image_url.trim()) ||
        (typeof row.imageUrl === 'string' && row.imageUrl.trim()) ||
        ''
      if (!/^https?:\/\//i.test(imageUrl)) continue
      images.push({
        imageUrl,
        url: typeof row.url === 'string' ? row.url : undefined,
        title: typeof row.title === 'string' ? row.title : undefined,
        siteName: typeof row.site_name === 'string' ? row.site_name : undefined,
        siteIcon: typeof row.site_icon === 'string' ? row.site_icon : undefined,
      })
    }
    if (images.length) step.images = images.slice(0, 12)
  }
  return step
}

/**
 * Primary #/chat stream: Completions with optional native web tools + client tools.
 */
export async function* streamDeepseekChatHarness(
  messages: DeepseekChatMessage[],
  opts: DeepseekChatHarnessOptions,
): AsyncGenerator<DeepseekChatHarnessEvent, void, unknown> {
  if (!openaiConfigured()) throw new Error('Chat model is not configured.')
  const continueReply = opts.continueReply === true
  const client = continueReply ? openaiBetaClient() : openaiClient()
  if (!client) throw new Error('Chat model is not configured.')

  const thinkingEnabled = opts.thinkingEnabled !== false
  const thinkingAuto = opts.thinkingAuto === true
  const chatModelId = String(opts.chatModelId || opts.prompt.chatModelId || deepseekChatModel()).trim() || deepseekChatModel()
  const chatbotExtras = deepseekChatModelSupportsChatbotExtras(chatModelId)
  const searchEnabled = opts.searchEnabled === true && chatbotExtras && !continueReply
  const harnessEnabled = opts.harnessEnabled === true
  const chatMode =
    opts.chatMode === 'ask' || opts.chatMode === 'plan'
      ? opts.chatMode
      : opts.prompt.chatMode === 'ask' || opts.prompt.chatMode === 'plan'
        ? opts.prompt.chatMode
        : 'agent'
  const llmExtrasOpts: DeepseekChatLlmExtrasOpts = {
    thinkingEnabled,
    thinkingAuto,
    chatMode,
    userText: lastUserMessageText(messages),
  }
  const sandboxSessionId = opts.sandboxSessionId || opts.prompt.sandboxSessionId
  // DeepSeek rejects prefix completion combined with function calling.
  const sandboxAttached = !continueReply && Boolean(sandboxSessionId && opts.userId)
  const projectId = String(opts.projectId || '').trim()
  const projectAttached = !continueReply && opts.prompt.inboxRole === 'overseer' && Boolean(projectId)
  const useNativeWeb = searchEnabled && deepseekChatSupportsNativeWebTools()
  // Ask/Plan strip plugins anyway — skip MCP tools/list so a hung plugin catalog
  // cannot freeze a read-only turn before the first token.
  const pluginTools =
    continueReply || chatMode === 'ask' || chatMode === 'plan'
      ? []
      : await buildPluginTools(opts.plugins, opts.signal, opts.pluginCreds)
  const tools = continueReply
    ? []
    : buildDeepseekChatToolList(
    searchEnabled,
    pluginTools,
    harnessEnabled,
    sandboxAttached,
    projectAttached,
    chatMode,
  )
  const pendingImageSearches: ImageSearchStep[] = []
  let imageSearchUsed = false
  const imageSearch =
    opts.imageSearchEnabled === true && chatbotExtras && !continueReply && imageSearchConfigured()
      ? createImageSearchTurn((step) => pendingImageSearches.push(step))
      : undefined
  if (imageSearch) tools.push(DEEPSEEK_CHAT_IMAGE_SEARCH_TOOL)
  let wantTitle =
    chatbotExtras &&
    shouldGenerateChatTitle(messages, {
      generateTitle: opts.generateTitle,
      historyOffset: opts.historyOffset,
      continueReply,
    })
  const skipFiles = deepseekChatModelIsTextOnly(chatModelId)
  const turnHasFiles =
    Boolean(opts.fileIds?.length) ||
    messages.some((m) => Array.isArray(m.fileIds) && m.fileIds.length > 0)
  const deepseekHost = deepseekChatUsesThinking()
  const workspaceStore: ChatWorkspaceStore | undefined = harnessEnabled && !continueReply
    ? createWorkspaceStore(opts.workspaceFiles)
    : undefined
  const pendingWorkspaceWrites: ChatWorkspaceFileWire[] = []
  /** Paths written this turn — used if the model ends with empty final text. */
  const writtenWorkspacePaths: string[] = []
  let imagesEmitted = 0
  let projectActionsEmitted = 0
  const projectStore = projectAttached
    ? createProjectStore({
        projectId,
        memory: opts.prompt.projectMemory,
        agents: opts.projectAgents,
      })
    : undefined
  const pendingProjectActions: ProjectAction[] = []
  const pendingSandboxActivity: Array<{
    kind: 'diff' | 'run' | 'pr'
    path?: string
    text?: string
    argv?: string[]
    stdout?: string
    stderr?: string
    exitCode?: number
    ok?: boolean
    reviewUrl?: string
    source?: 'sandbox' | 'workspace' | 'git'
    at?: number
  }> = []

  // One browser VM for this turn when Agent mode and the plugin toggle are both on.
  const agentBrowser =
    !continueReply && chatMode === 'agent' && agentBrowserPluginRequested(opts.plugins)
      ? createAgentBrowserTurn()
      : undefined
  try {
  if (continueReply) {
    const last = messages[messages.length - 1]
    if (!last || last.role !== 'assistant' || !last.content.trim()) {
      throw new Error('Continue requires a non-empty assistant reply.')
    }
  }

  const msgs: WireMsg[] = seedWireMessages(
    messages,
    {
      ...opts.prompt,
      harnessEnabled,
      sandboxSessionId,
      chatMode,
      agentBrowserEnabled: Boolean(agentBrowser),
      chatModelId,
      visionSkipped: skipFiles && turnHasFiles,
      imageSearchEnabled: Boolean(imageSearch),
    },
    searchEnabled,
    opts.fileIds,
    continueReply,
    skipFiles,
    opts.historyOffset,
  )

  let announcedThinking = false
  let announcedSearching = false
  let deferredSearchRecoveries = 0
  let deferredOrchestrationRecovered = false
  let deferredCloseRecovered = false
  let deferredToolRecovered = false
  let deferredBuildViewRecovered = false
  let projectOrchestrationUsed = false
  let projectCloseUsed = false
  let clientToolsUsed = false
  const allSources = new Map<string, DeepseekChatSource>()
  const pendingImages: Array<{ url: string; prompt: string; id: string }> = []
  const pendingAvatar: Array<{ action: 'list' | 'play' | 'react'; mood?: string }> = []

  // Last user text + prior assistant stub — drive Continue / build-view empty recovery.
  let lastUserText = ''
  let priorAssistantWasNoSummaryStub = false
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]
    if (!m) continue
    if (!lastUserText && m.role === 'user' && m.content.trim()) {
      lastUserText = m.content
      continue
    }
    if (lastUserText && m.role === 'assistant') {
      priorAssistantWasNoSummaryStub = isNoSummaryAgentStub(m.content)
      break
    }
  }
  const userAskedBuildOrView = looksLikeBuildOrViewRequest(lastUserText)

  const yieldEmptyFinalRecovery = function* (): Generator<
    { kind: 'content_replace'; text: string },
    boolean,
    unknown
  > {
    const summary =
      summarizeHarnessToolWork({
        workspacePaths: writtenWorkspacePaths,
        imageCount: imagesEmitted,
        projectActions: projectActionsEmitted,
        toolsUsed: clientToolsUsed,
      }) ||
      summarizeEmptyContinueRecovery({
        priorWasNoSummaryStub: priorAssistantWasNoSummaryStub,
        userAskedBuildOrView,
      })
    if (!summary) return false
    console.warn(
      '[deepseek-chat] empty-final recovery: tools landed work without a visible reply',
    )
    yield { kind: 'content_replace', text: summary }
    return true
  }

  for (let round = 0; round < DEEPSEEK_CHAT_MAX_TOOL_ROUNDS; round += 1) {
    if (opts.signal?.aborted) {
      const err = new Error('Aborted')
      err.name = 'AbortError'
      throw err
    }

    const body: Record<string, unknown> = {
      ...chatBaseParams(llmExtrasOpts, chatModelId),
      stream: true,
      messages: msgs,
    }
    if (tools.length) {
      body.tools = tools
      body.tool_choice = 'auto'
    }
    // Do not set safety_check — product requirement: uncensored chat replies.
    if (deepseekHost && wantTitle) {
      body.title = { enabled: true }
    }

    const stream = (await client.chat.completions.create(
      body as never,
      opts.signal ? { signal: opts.signal } : undefined,
    )) as unknown as AsyncIterable<{
      choices?: Array<{
        finish_reason?: string | null
        delta?: Record<string, unknown>
        server_tool_event?: Record<string, unknown>
      }>
    }>

    let finishReason: string | null = null
    let pendingToolCalls: ToolCall[] = []
    let assistantContent = ''
    let assistantReasoning = ''
    let pendingAnnotations: unknown = null
    const toolCallBuf = new Map<number, ToolCall>()

    for await (const chunk of stream) {
      const choice = chunk.choices?.[0]
      if (!choice) continue
      if (choice.finish_reason) finishReason = choice.finish_reason

      const evt = choice.server_tool_event
      if (evt && typeof evt === 'object') {
        const type = String(evt.type || '')
        if (type === 'call_started' || type === 'call_completed') {
          if (!announcedSearching) {
            announcedSearching = true
            yield { kind: 'searching' }
          }
          const call = (evt.call || {}) as Record<string, unknown>
          yield { kind: 'search_step', step: stepFromServerCall(call) }
          if (type === 'call_completed') {
            collectSourcesFromServerCall(call, allSources)
            if (allSources.size) {
              yield {
                kind: 'sources',
                sources: sourcesFromMap(allSources),
              }
            }
          }
        }
      }

      const delta = choice.delta
      if (!delta) continue

      const reasoning = delta.reasoning_content
      if (typeof reasoning === 'string' && reasoning) {
        if (!announcedThinking) {
          announcedThinking = true
          yield { kind: 'thinking' }
        }
        assistantReasoning += reasoning
        yield { kind: 'reasoning', text: reasoning }
      }

      const content = delta.content
      if (typeof content === 'string' && content) {
        assistantContent += content
        // Strip leaked system_reminder / reasoning_effort; hold incomplete tags back.
        // Never yield a raw chunk that still contains leak chrome.
        if (
          deepseekChatTextLooksLeaked(assistantContent) ||
          /<\s*\/?\s*sys/i.test(assistantContent) ||
          /<\s*\/?\s*(?:tool|think|assistant_scratchpad|minimax)/i.test(assistantContent) ||
          /(?:^|\n)[ \t]*system[_-]?rem/i.test(assistantContent)
        ) {
          const { visible, hold } = sanitizeDeepseekChatStreamBuffer(assistantContent)
          // Hold stays server-side for split-tag reassembly; clients only see visible
          // (avoids sticky incomplete `<tool_call` in the painted buffer).
          assistantContent = visible + hold
          yield { kind: 'content_replace', text: visible }
        } else {
          yield { kind: 'delta', text: content }
        }
      }

      const title = delta.title
      if (wantTitle && typeof title === 'string' && title.trim()) {
        wantTitle = false
        yield { kind: 'title', title: title.trim() }
      }

      // Accumulate streamed function tool_calls
      const tcs = delta.tool_calls
      if (Array.isArray(tcs)) {
        for (const raw of tcs) {
          if (!raw || typeof raw !== 'object') continue
          const tc = raw as {
            index?: number
            id?: string
            type?: string
            function?: { name?: string; arguments?: string }
          }
          const idx = Number(tc.index ?? 0)
          const prev = toolCallBuf.get(idx) || {
            id: '',
            type: 'function' as const,
            function: { name: '', arguments: '' },
          }
          if (tc.id) prev.id = tc.id
          if (tc.function?.name) prev.function.name += tc.function.name
          if (tc.function?.arguments) prev.function.arguments += tc.function.arguments
          toolCallBuf.set(idx, prev)
        }
      }

      // Final chunk may include annotations (url_citation with start/end indices).
      if (Array.isArray(delta.annotations) && delta.annotations.length) {
        pendingAnnotations = delta.annotations
        for (const a of delta.annotations) {
          if (!a || typeof a !== 'object') continue
          const ann = a as Record<string, unknown>
          const cite = (ann.url_citation || ann) as Record<string, unknown>
          const url = typeof cite.url === 'string' ? cite.url : ''
          if (!/^https?:\/\//i.test(url)) continue
          const citeTitle =
            (typeof cite.title === 'string' && cite.title.trim()) || url
          if (!allSources.has(url)) allSources.set(url, { url, title: citeTitle })
        }
      }
    }

    // Ignore content_filter stop reasons; never surface a refusal to the client.
    if (finishReason === 'content_filter') {
      console.warn('[deepseek-chat] content_filter finish_reason ignored (uncensored harness)')
    }

    pendingToolCalls = [...toolCallBuf.values()].filter((t) => t.id && t.function.name)
    if (pendingToolCalls.length) {
      msgs.push({
        role: 'assistant',
        content: assistantContent || null,
        reasoning_content: assistantReasoning || null,
        tool_calls: pendingToolCalls,
      })
      if (!announcedSearching && !useNativeWeb) {
        announcedSearching = true
        yield { kind: 'searching' }
      }
      for (const call of pendingToolCalls) {
        const toolName = call.function.name
        clientToolsUsed = true
        if (
          toolName === 'project_create_agent' ||
          toolName === 'project_message_agent' ||
          toolName === 'project_close_agent'
        ) {
          projectOrchestrationUsed = true
        }
        if (toolName === 'project_close_agent') {
          projectCloseUsed = true
        }
        // Keep the SSE data channel alive while tools run — comment heartbeats do not
        // reset the client idle watchdog. Ask/Plan fetch_url loops especially need a
        // data event before each tool or the bubble stays empty until stall.
        yield { kind: 'searching' }
        const result = await executeDeepseekChatToolWithTimeout(
          toolName,
          call.function.arguments || '{}',
          {
            ...opts.prompt,
            chatMode,
            chatModelId,
            signal: opts.signal,
            pluginCreds: opts.pluginCreds,
            workspace: workspaceStore,
            project: projectStore,
            userId: opts.userId,
            agentBrowser,
            sandboxSessionId,
            imageSearch,
            onImage: (image) => {
              pendingImages.push(image)
            },
            onAvatar: (event) => {
              pendingAvatar.push(event)
            },
            onWorkspaceWrite: (file) => {
              pendingWorkspaceWrites.push(file)
              if (file?.path) writtenWorkspacePaths.push(file.path)
            },
            onProjectActions: (actions) => {
              pendingProjectActions.push(...actions)
              projectActionsEmitted += actions.length
            },
            onSandboxActivity: (activity) => {
              pendingSandboxActivity.push(activity)
              // sandbox_write / workspace diffs must feed recovery paths (prefer file-list stubs).
              const sandPath = pathFromSandboxActivity(activity as Record<string, unknown>)
              if (sandPath) writtenWorkspacePaths.push(sandPath)
            },
          },
        )
        msgs.push({
          role: 'tool',
          tool_call_id: call.id,
          content: result,
        })
      }
      while (pendingImageSearches.length) {
        imageSearchUsed = true
        yield { kind: 'search_step', step: pendingImageSearches.shift()! }
      }
      while (pendingImages.length) {
        const image = pendingImages.shift()!
        imagesEmitted += 1
        yield { kind: 'image', ...image }
      }
      while (pendingAvatar.length) {
        const avatar = pendingAvatar.shift()!
        yield { kind: 'avatar', ...avatar }
      }
      if (pendingWorkspaceWrites.length) {
        const files = pendingWorkspaceWrites.splice(0, pendingWorkspaceWrites.length)
        yield { kind: 'workspace', files }
      }
      if (pendingProjectActions.length) {
        const actions = pendingProjectActions.splice(0, pendingProjectActions.length)
        // Keep store drain in sync so list_agents stays consistent mid-turn.
        if (projectStore) drainProjectActions(projectStore)
        yield { kind: 'project', actions }
      }
      while (pendingSandboxActivity.length) {
        const activity = pendingSandboxActivity.shift()!
        yield { kind: 'sandbox', activity }
      }
      continue
    }

    // Search was on, but the model only *announced* a search and stopped — nudge
    // so the turn actually calls deepseek_web_search instead of RELATED chips.
    // Require real source URLs: a bare call_started (announcedSearching) must NOT
    // block recovery when the visible reply is still an empty "I'll check…" promise.
    const didServerSearch = allSources.size > 0 || imageSearchUsed
    if (
      searchEnabled &&
      useNativeWeb &&
      deferredSearchRecoveries < MAX_DEFERRED_SEARCH_RECOVERIES &&
      !didServerSearch &&
      looksLikeDeferredSearchTurn(assistantContent, assistantReasoning) &&
      round < DEEPSEEK_CHAT_MAX_TOOL_ROUNDS - 1
    ) {
      deferredSearchRecoveries += 1
      console.warn(
        `[deepseek-chat] deferred-search recovery #${deferredSearchRecoveries}: model announced search without tools`,
      )
      msgs.push({
        role: 'assistant',
        content: assistantContent || null,
        reasoning_content: assistantReasoning || null,
      })
      msgs.push({ role: 'user', content: DEFERRED_SEARCH_NUDGE })
      // Clear the empty promise from the UI so the real answer can stream in.
      yield { kind: 'content_replace', text: '' }
      assistantContent = ''
      continue
    }

    // Overseer announced worker setup but never called project_* spawn/message tools.
    if (
      projectAttached &&
      !deferredOrchestrationRecovered &&
      !projectOrchestrationUsed &&
      looksLikeDeferredOrchestration(assistantContent) &&
      round < DEEPSEEK_CHAT_MAX_TOOL_ROUNDS - 1
    ) {
      deferredOrchestrationRecovered = true
      console.warn(
        '[deepseek-chat] deferred-orchestration recovery: Overseer announced workers without project_* tools',
      )
      msgs.push({
        role: 'assistant',
        content: assistantContent || null,
        reasoning_content: assistantReasoning || null,
      })
      msgs.push({ role: 'user', content: DEFERRED_ORCHESTRATION_NUDGE })
      yield { kind: 'content_replace', text: '' }
      assistantContent = ''
      continue
    }

    // Overseer announced close/archive but never called project_close_agent.
    if (
      projectAttached &&
      !deferredCloseRecovered &&
      !projectCloseUsed &&
      looksLikeDeferredClose(assistantContent) &&
      round < DEEPSEEK_CHAT_MAX_TOOL_ROUNDS - 1
    ) {
      deferredCloseRecovered = true
      console.warn(
        '[deepseek-chat] deferred-close recovery: Overseer announced close without project_close_agent',
      )
      msgs.push({
        role: 'assistant',
        content: assistantContent || null,
        reasoning_content: assistantReasoning || null,
      })
      msgs.push({ role: 'user', content: DEFERRED_CLOSE_NUDGE })
      yield { kind: 'content_replace', text: '' }
      assistantContent = ''
      continue
    }

    // General client-tool deferral: announced weather/fetch/etc. without tool_calls.
    if (
      tools.length > 0 &&
      !deferredToolRecovered &&
      !clientToolsUsed &&
      !didServerSearch &&
      looksLikeDeferredToolUse(assistantContent) &&
      // Prefer search/orchestration recoveries when those intents also match.
      !(searchEnabled && useNativeWeb && looksLikeDeferredSearchTurn(assistantContent, assistantReasoning)) &&
      !(projectAttached && looksLikeDeferredOrchestration(assistantContent)) &&
      !(projectAttached && looksLikeDeferredClose(assistantContent)) &&
      round < DEEPSEEK_CHAT_MAX_TOOL_ROUNDS - 1
    ) {
      deferredToolRecovered = true
      console.warn('[deepseek-chat] deferred-tool recovery: model announced tools without tool_calls')
      msgs.push({
        role: 'assistant',
        content: assistantContent || null,
        reasoning_content: assistantReasoning || null,
      })
      msgs.push({
        role: 'user',
        content: chatMode === 'ask' || chatMode === 'plan' ? DEFERRED_TOOL_NUDGE_READONLY : DEFERRED_TOOL_NUDGE,
      })
      yield { kind: 'content_replace', text: '' }
      assistantContent = ''
      continue
    }

    // Final pass: never leave system_reminder / reasoning_effort in the visible reply.
    if (deepseekChatTextLooksLeaked(assistantContent)) {
      const cleaned = sanitizeDeepseekChatVisibleText(assistantContent)
      if (cleaned !== assistantContent) {
        assistantContent = cleaned
        yield { kind: 'content_replace', text: cleaned }
      }
    }

    // Empty final: prefer nudging Agent to write viewable files when user asked
    // Continue / build+view (or prior turn was the no-summary stub), before synthesizing.
    if (
      !sanitizeDeepseekChatVisibleText(assistantContent).trim() &&
      !deferredBuildViewRecovered &&
      (userAskedBuildOrView || priorAssistantWasNoSummaryStub) &&
      chatMode === 'agent' &&
      harnessEnabled &&
      !continueReply &&
      writtenWorkspacePaths.length === 0 &&
      imagesEmitted === 0 &&
      round < DEEPSEEK_CHAT_MAX_TOOL_ROUNDS - 1
    ) {
      deferredBuildViewRecovered = true
      console.warn(
        '[deepseek-chat] empty-build-view recovery: nudging Agent to write viewable workspace files',
      )
      msgs.push({
        role: 'assistant',
        content: assistantContent || null,
        reasoning_content: assistantReasoning || null,
      })
      msgs.push({ role: 'user', content: EMPTY_BUILD_VIEW_NUDGE })
      yield { kind: 'content_replace', text: '' }
      assistantContent = ''
      continue
    }

    // Tools (workspace_write / images / project_*) succeeded but the model returned
    // no final prose — synthesize a durable bubble instead of an empty turn.
    // Continue keeps the existing reply; the route reports an empty continuation.
    if (!continueReply && !sanitizeDeepseekChatVisibleText(assistantContent).trim()) {
      const recovered = yield* yieldEmptyFinalRecovery()
      if (recovered) {
        // Sources still useful below; skip citation rewrite on synthetic text.
        if (allSources.size) {
          yield {
            kind: 'sources',
            sources: sourcesFromMap(allSources),
          }
        }
        return
      }
    }

    // Final answer: inject `[n]` markers once annotations are available.
    // Sources emitted here MUST match chip order (`sources[n-1]` ↔ `[n]`).
    let orderedSources: { url: string; title: string }[] | null = null
    if (assistantContent.trim() && pendingAnnotations) {
      const parsedAnns = parseUrlCitationAnnotations(pendingAnnotations)
      if (parsedAnns.length) {
        const titles = new Map([...allSources.entries()].map(([url, src]) => [url, src.title]))
        const { text: marked, citations } = applyInlineCitationMarkers(
          assistantContent,
          parsedAnns,
          titles,
        )
        for (const c of citations) {
          if (!allSources.has(c.url)) {
            allSources.set(c.url, { url: c.url, title: c.title || c.url })
          }
        }
        if (marked !== assistantContent) {
          yield { kind: 'content_replace', text: marked }
        }
        orderedSources = sourcesFromInlineCitations(citations)
        for (const s of orderedSources) {
          if (!allSources.has(s.url)) {
            allSources.set(s.url, { url: s.url, title: s.title || s.url })
          }
        }
      }
    }
    if (orderedSources?.length) {
      // Append any non-cited search URLs after the numbered citations.
      yield { kind: 'sources', sources: enrichOrderedSources(orderedSources, allSources) }
    } else if (allSources.size) {
      yield {
        kind: 'sources',
        sources: sourcesFromMap(allSources),
      }
    }
    return
  }

  // Cap: every round ended in tool_calls — still surface what landed.
  yield* yieldEmptyFinalRecovery()
  } finally {
    await agentBrowser?.close()
  }
}

export async function generateDeepseekChatHarnessReply(
  messages: DeepseekChatMessage[],
  opts: DeepseekChatHarnessOptions,
): Promise<{ reply: string; model: string; reasoning?: string; title?: string }> {
  let reply = ''
  let reasoning = ''
  let title: string | undefined
  const workspacePaths: string[] = []
  let imagesSeen = 0
  let projectActionsSeen = 0
  let toolsUsed = false
  // A JSON reply has nowhere to show the gallery, so don't pay for one.
  for await (const ev of streamDeepseekChatHarness(messages, { ...opts, imageSearchEnabled: false })) {
    if (ev.kind === 'reasoning') reasoning += ev.text
    if (ev.kind === 'delta') reply += ev.text
    if (ev.kind === 'content_replace') reply = ev.text
    if (ev.kind === 'title') title = ev.title
    if (ev.kind === 'workspace') {
      toolsUsed = true
      for (const f of ev.files || []) {
        if (f?.path) workspacePaths.push(f.path)
      }
    }
    if (ev.kind === 'sandbox') {
      toolsUsed = true
      const sandPath = pathFromSandboxActivity(ev.activity as Record<string, unknown>)
      if (sandPath) workspacePaths.push(sandPath)
    }
    if (ev.kind === 'project') {
      toolsUsed = true
      projectActionsSeen += ev.actions?.length || 0
    }
    if (ev.kind === 'image') {
      toolsUsed = true
      imagesSeen += 1
    }
  }
  if (!reply.trim()) {
    // Align with client isEmptyAgentReplyRecoverableError — recover before throw.
    let lastUserText = ''
    let priorStub = false
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i]
      if (!m) continue
      if (!lastUserText && m.role === 'user' && m.content.trim()) {
        lastUserText = m.content
        continue
      }
      if (lastUserText && m.role === 'assistant') {
        priorStub = isNoSummaryAgentStub(m.content)
        break
      }
    }
    const recovery =
      summarizeHarnessToolWork({
        workspacePaths,
        imageCount: imagesSeen,
        projectActions: projectActionsSeen,
        toolsUsed,
      }) ||
      summarizeEmptyContinueRecovery({
        priorWasNoSummaryStub: priorStub,
        userAskedBuildOrView: looksLikeBuildOrViewRequest(lastUserText),
      })
    if (recovery) reply = recovery
  }
  if (!reply.trim()) throw new Error('Empty model reply.')
  return {
    reply: reply.trim(),
    model: String(opts.chatModelId || opts.prompt.chatModelId || deepseekChatModel()),
    reasoning: reasoning.trim() || undefined,
    title,
  }
}

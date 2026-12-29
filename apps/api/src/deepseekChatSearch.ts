/**
 * DeepSeek Anthropic Messages fallback with native deepseek_web_search / read_url.
 * Primary path is Completions harness (deepseekChatHarness.ts).
 */
import { env, openaiConfigured } from './env.js'
import {
  deepseekChatMaxTokens,
  deepseekChatModel,
  deepseekChatUsesThinking,
  recentDeepseekChatMessages,
  resolveDeepseekChatReasoningEffort,
  shouldGenerateChatTitle,
  type DeepseekChatLlmExtrasOpts,
  type DeepseekChatMessage,
  type DeepseekChatStreamEvent,
} from './deepseekChat.js'
import {
  buildDeepseekChatSystem,
  type DeepseekChatPromptContext,
} from './deepseekChatPrompt.js'
import {
  mergeDeepseekChatSource,
  parseDeepseekChatSourceRow,
  type DeepseekChatSource,
} from './deepseekChatSources.js'

export type { DeepseekChatSource }

export type DeepseekChatSearchStreamEvent =
  | DeepseekChatStreamEvent
  | { kind: 'searching' }
  | { kind: 'sources'; sources: DeepseekChatSource[] }

/** True when the configured host can use DeepSeek native web tools. */
export function deepseekChatSupportsSearch(): boolean {
  return (
    openaiConfigured() &&
    /deepseek/i.test(`${env.openaiBaseUrl} ${env.openaiModel} ${deepseekChatModel()}`)
  )
}

/**
 * Anthropic SDK base: strip trailing `/v1` from the OpenAI-compatible URL, then append `/anthropic`.
 * Example: https://api.deepseek.com/v1 → https://api.deepseek.com/anthropic
 */
export function deepseekAnthropicBaseUrl(openaiBaseUrl = env.openaiBaseUrl): string {
  const trimmed = openaiBaseUrl.trim().replace(/\/+$/, '')
  const withoutV1 = trimmed.replace(/\/v1$/i, '')
  const root = withoutV1 || 'https://api.deepseek.com'
  return `${root}/anthropic`
}

export function deepseekAnthropicMessagesUrl(openaiBaseUrl = env.openaiBaseUrl): string {
  return `${deepseekAnthropicBaseUrl(openaiBaseUrl)}/v1/messages`
}

function lastUserMessageText(messages: DeepseekChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m?.role === 'user') return m.content
  }
  return ''
}

function anthropicMessagesPayload(
  messages: DeepseekChatMessage[],
  thinkingEnabled: boolean,
  prompt: DeepseekChatPromptContext = {},
  extras: Pick<DeepseekChatLlmExtrasOpts, 'thinkingAuto' | 'chatMode'> & { modelId?: string; generateTitle?: boolean } = {},
): Record<string, unknown> {
  const recent = recentDeepseekChatMessages(messages)
  const llmOpts: DeepseekChatLlmExtrasOpts = {
    thinkingEnabled,
    thinkingAuto: extras.thinkingAuto,
    chatMode: extras.chatMode || prompt.chatMode,
    userText: lastUserMessageText(messages),
  }
  const body: Record<string, unknown> = {
    model: extras.modelId || deepseekChatModel(),
    max_tokens: deepseekChatMaxTokens(llmOpts),
    stream: true,
    system: buildDeepseekChatSystem({
      ...prompt,
      searchEnabled: true,
      chatModelId: extras.modelId || prompt.chatModelId,
    }),
    messages: recent.map((m) => ({
      role: m.role,
      content: m.content,
    })),
    tools: [
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
    ],
    // No safety_check — #/chat is uncensored.
    ...(shouldGenerateChatTitle(messages, extras) ? { title: { enabled: true } } : null),
  }
  // Thinking on Anthropic path (budget_tokens ignored on DeepSeek; effort via output_config).
  if (deepseekChatUsesThinking() && thinkingEnabled) {
    const effort = resolveDeepseekChatReasoningEffort(llmOpts) || 'high'
    body.thinking = { type: 'enabled' }
    body.output_config = { effort }
  }
  return body
}

function collectSourcesFromContent(value: unknown, into: Map<string, DeepseekChatSource>) {
  if (!value) return
  if (Array.isArray(value)) {
    for (const item of value) collectSourcesFromContent(item, into)
    return
  }
  if (typeof value !== 'object') return
  const block = value as Record<string, unknown>
  const type = String(block.type || '')
  if (type === 'web_search_result' || type === 'search_result') {
    const parsed = parseDeepseekChatSourceRow(block)
    if (parsed) mergeDeepseekChatSource(into, parsed)
  }
  if (block.content !== undefined) collectSourcesFromContent(block.content, into)
}

function sourceRichness(row: DeepseekChatSource): string {
  return `${row.title}\0${row.siteName || ''}\0${row.snippet || ''}\0${row.siteIcon || ''}\0${row.publishedAt || ''}`
}

function pushUniqueSources(
  map: Map<string, DeepseekChatSource>,
  sources: DeepseekChatSource[],
): DeepseekChatSource[] {
  const changed: DeepseekChatSource[] = []
  for (const entry of map.values()) {
    const idx = sources.findIndex((s) => s.url === entry.url)
    if (idx < 0) {
      sources.push(entry)
      changed.push(entry)
      continue
    }
    const merged = new Map([[sources[idx]!.url, sources[idx]!]])
    mergeDeepseekChatSource(merged, entry)
    const next = merged.get(entry.url)!
    if (sourceRichness(next) === sourceRichness(sources[idx]!)) continue
    sources[idx] = next
    changed.push(next)
  }
  return changed
}

/**
 * Stream chat with DeepSeek Anthropic web_search.
 * Yields searching/thinking/reasoning/delta/sources events compatible with the chat SSE route.
 */
export async function* streamDeepseekChatWithSearch(
  messages: DeepseekChatMessage[],
  thinkingEnabled = true,
  signal?: AbortSignal,
  prompt: DeepseekChatPromptContext = {},
  extras: Pick<DeepseekChatLlmExtrasOpts, 'thinkingAuto' | 'chatMode'> & { modelId?: string; generateTitle?: boolean } = {},
): AsyncGenerator<DeepseekChatSearchStreamEvent, void, unknown> {
  if (!openaiConfigured()) {
    throw new Error('Chat model is not configured.')
  }
  if (!deepseekChatSupportsSearch()) {
    throw new Error('Web search requires a DeepSeek host.')
  }
  if (!env.openaiApiKey) {
    throw new Error('Chat model is not configured.')
  }

  const url = deepseekAnthropicMessagesUrl()
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': env.openaiApiKey,
      'anthropic-version': '2023-06-01',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(anthropicMessagesPayload(messages, thinkingEnabled, prompt, extras)),
    signal,
  })

  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 400)
    throw new Error(detail || `Anthropic chat failed (${res.status}).`)
  }
  if (!res.body) throw new Error('Anthropic chat stream unavailable.')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let eventName = ''
  let announcedThinking = false
  let announcedSearching = false
  const allSources: DeepseekChatSource[] = []
  const pendingSourceMap = new Map<string, DeepseekChatSource>()

  const flushSources = function* (): Generator<DeepseekChatSearchStreamEvent> {
    const added = pushUniqueSources(pendingSourceMap, allSources)
    pendingSourceMap.clear()
    if (added.length) yield { kind: 'sources', sources: [...allSources] }
  }

  const handleData = function* (payload: string): Generator<DeepseekChatSearchStreamEvent> {
    if (!payload || payload === '[DONE]') return
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(payload) as Record<string, unknown>
    } catch {
      return
    }

    const type = String(parsed.type || eventName || '')

    if (type === 'error') {
      const err = parsed.error as { message?: string } | string | undefined
      const message =
        (typeof err === 'object' && err?.message) ||
        (typeof err === 'string' ? err : null) ||
        'Anthropic chat failed.'
      throw new Error(message)
    }

    if (type === 'content_block_start') {
      const block = (parsed.content_block || {}) as Record<string, unknown>
      const blockType = String(block.type || '')
      if (blockType === 'thinking' || blockType === 'redacted_thinking') {
        if (!announcedThinking) {
          announcedThinking = true
          yield { kind: 'thinking' }
        }
      }
      if (
        blockType === 'server_tool_use' &&
        /deepseek_web_search|deepseek_read_url|web_search/i.test(String(block.name || ''))
      ) {
        if (!announcedSearching) {
          announcedSearching = true
          yield { kind: 'searching' }
        }
      }
      if (
        blockType === 'web_search_tool_result' ||
        blockType === 'web_fetch_tool_result'
      ) {
        if (!announcedSearching) {
          announcedSearching = true
          yield { kind: 'searching' }
        }
        collectSourcesFromContent(block, pendingSourceMap)
        yield* flushSources()
      }
      return
    }

    if (type === 'content_block_delta') {
      const delta = (parsed.delta || {}) as Record<string, unknown>
      const deltaType = String(delta.type || '')
      if (deltaType === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
        if (!announcedThinking) {
          announcedThinking = true
          yield { kind: 'thinking' }
        }
        yield { kind: 'reasoning', text: delta.thinking }
        return
      }
      if (deltaType === 'text_delta' && typeof delta.text === 'string' && delta.text) {
        yield { kind: 'delta', text: delta.text }
        return
      }
      // Some hosts stream tool payloads as input_json_delta — ignore for text.
      return
    }

    if (type === 'content_block_stop') {
      yield* flushSources()
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const rawLine of lines) {
        const line = rawLine.replace(/\r$/, '')
        if (!line) {
          eventName = ''
          continue
        }
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim()
          continue
        }
        if (line.startsWith('data:')) {
          const data = line.slice(5).trim()
          yield* handleData(data)
        }
      }
    }
    if (buffer.trim()) {
      const line = buffer.trim()
      if (line.startsWith('data:')) {
        yield* handleData(line.slice(5).trim())
      }
    }
    if (allSources.length) {
      yield { kind: 'sources', sources: [...allSources] }
    }
  } finally {
    reader.releaseLock()
  }
}

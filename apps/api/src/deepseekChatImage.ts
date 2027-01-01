/**
 * Chat image generation for #/chat `generate_image`.
 *
 * Prefer Google Gemini image models (shared GEMINI_API_KEY so Family users need no BYOK).
 * Fall back to OpenAI Images when Gemini is unavailable.
 * DeepSeek Completions hosts do not serve /v1/images.
 */
import OpenAI from 'openai'
import { env } from './env.js'
import { randomUUID } from 'node:crypto'
import type { ChatPluginCredentials } from './deepseekChatPluginKeys.js'

export type GeneratedChatImage = {
  id: string
  prompt: string
  mime: string
  /** Public URL (OpenAI temp URL or our /api/chat/generated-images/:id). */
  url: string
  createdAt: number
  /** Raw bytes when we host the image ourselves. */
  bytes?: Buffer
  provider?: 'gemini' | 'openai'
}

/** Cap hung Gemini/OpenAI image calls so DeepThink+Image turns cannot spin forever. */
export const CHAT_IMAGE_TIMEOUT_MS = 90_000

function signalWithTimeout(parent: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(ms)
      : (() => {
          const c = new AbortController()
          setTimeout(() => c.abort(), ms).unref?.()
          return c.signal
        })()
  if (!parent) return timeout
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([parent, timeout])
  }
  const merged = new AbortController()
  const forward = () => merged.abort()
  if (parent.aborted || timeout.aborted) {
    merged.abort()
    return merged.signal
  }
  parent.addEventListener('abort', forward, { once: true })
  timeout.addEventListener('abort', forward, { once: true })
  return merged.signal
}

const STORE = new Map<string, GeneratedChatImage>()
const TTL_MS = 24 * 60 * 60 * 1000
const MAX_STORE = 40

function pruneStore() {
  const now = Date.now()
  for (const [id, row] of STORE) {
    if (now - row.createdAt > TTL_MS) STORE.delete(id)
  }
  if (STORE.size <= MAX_STORE) return
  const oldest = [...STORE.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)
  for (const [id] of oldest.slice(0, STORE.size - MAX_STORE)) STORE.delete(id)
}

export function geminiImageApiKey(userKey?: string): string {
  return (
    (userKey || '').trim() ||
    env.geminiApiKey ||
    ''
  )
}

export function openaiImageApiKey(userKey?: string): string {
  return (userKey || '').trim() || env.openaiImageApiKey || ''
}

export function chatImageConfigured(): boolean {
  return Boolean(geminiImageApiKey() || openaiImageApiKey())
}

/** Env and/or per-user BYOK (Gemini preferred, OpenAI fallback). */
export function chatImageConfiguredWith(creds?: ChatPluginCredentials | string): boolean {
  if (typeof creds === 'string') {
    return Boolean(geminiImageApiKey() || openaiImageApiKey(creds))
  }
  return Boolean(geminiImageApiKey(creds?.gemini) || openaiImageApiKey(creds?.image))
}

export function chatImageProviderLabel(creds?: ChatPluginCredentials): 'gemini' | 'openai' | 'none' {
  if (geminiImageApiKey(creds?.gemini)) return 'gemini'
  if (openaiImageApiKey(creds?.image)) return 'openai'
  return 'none'
}

/** Host screenshot / other bytes on the same short-lived image route the thread already renders. */
export function hostChatImageBytes(input: {
  bytes: Buffer
  mime?: string
  prompt?: string
}): GeneratedChatImage {
  pruneStore()
  const id = randomUUID()
  const row: GeneratedChatImage = {
    id,
    prompt: String(input.prompt || 'Browser screenshot').slice(0, 200),
    mime: input.mime || 'image/png',
    url: publicImagePath(id),
    createdAt: Date.now(),
    bytes: input.bytes,
  }
  STORE.set(id, row)
  return row
}

const HOST_FETCH_MAX_BYTES = 4_000_000

/**
 * Keep a generated portrait on our short-lived image route.
 * OpenAI may return a temporary https URL with no bytes; fetch that URL once
 * from the server and host the result. Callers must pass an image this process just generated.
 */
export async function ensureHostedChatImage(image: GeneratedChatImage): Promise<GeneratedChatImage> {
  if (image.bytes?.length && image.url.startsWith('/api/chat/generated-images/')) {
    STORE.set(image.id, image)
    return image
  }
  if (image.bytes?.length) {
    return hostChatImageBytes({ bytes: image.bytes, mime: image.mime, prompt: image.prompt })
  }
  if (!/^https:\/\//i.test(image.url)) {
    throw new Error('Image could not be saved.')
  }
  const res = await fetch(image.url, {
    signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(20_000) : undefined,
  })
  if (!res.ok) throw new Error('Image could not be saved.')
  const bytes = Buffer.from(await res.arrayBuffer())
  if (!bytes.length || bytes.length > HOST_FETCH_MAX_BYTES) {
    throw new Error('Image could not be saved.')
  }
  const mime = res.headers.get('content-type')?.split(';')[0]?.trim() || image.mime || 'image/png'
  return hostChatImageBytes({ bytes, mime, prompt: image.prompt })
}

export function getGeneratedChatImage(id: string): GeneratedChatImage | null {
  pruneStore()
  const row = STORE.get(id)
  if (!row) return null
  if (Date.now() - row.createdAt > TTL_MS) {
    STORE.delete(id)
    return null
  }
  return row
}

function publicImagePath(id: string): string {
  return `/api/chat/generated-images/${id}`
}

export function geminiAspectRatio(
  size?: '1024x1024' | '1024x1792' | '1792x1024',
): '1:1' | '9:16' | '16:9' {
  if (size === '1024x1792') return '9:16'
  if (size === '1792x1024') return '16:9'
  return '1:1'
}

type GeminiPart = {
  text?: string
  inlineData?: { mimeType?: string; data?: string }
  inline_data?: { mime_type?: string; data?: string }
}

async function generateViaGemini(
  prompt: string,
  opts: {
    signal?: AbortSignal
    size?: '1024x1024' | '1024x1792' | '1792x1024'
    apiKey: string
  },
): Promise<GeneratedChatImage> {
  const model = env.chatGeminiImageModel
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': opts.apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          aspectRatio: geminiAspectRatio(opts.size),
        },
      },
    }),
    signal: opts.signal,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Gemini image HTTP ${res.status}: ${text.slice(0, 240)}`)
  }
  const json = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: GeminiPart[] } }>
    error?: { message?: string }
  }
  if (json.error?.message) throw new Error(json.error.message)
  const parts = json.candidates?.[0]?.content?.parts || []
  for (const part of parts) {
    const mime =
      part.inlineData?.mimeType || part.inline_data?.mime_type || 'image/png'
    const data = part.inlineData?.data || part.inline_data?.data
    if (!data) continue
    const bytes = Buffer.from(data, 'base64')
    const id = randomUUID()
    return {
      id,
      prompt,
      mime,
      url: publicImagePath(id),
      createdAt: Date.now(),
      bytes,
      provider: 'gemini',
    }
  }
  throw new Error('Gemini returned no image data.')
}

async function generateViaOpenAI(
  prompt: string,
  opts: {
    signal?: AbortSignal
    size?: '1024x1024' | '1024x1792' | '1792x1024'
    apiKey: string
  },
): Promise<GeneratedChatImage> {
  const client = new OpenAI({
    apiKey: opts.apiKey,
    ...(env.openaiImageBaseUrl ? { baseURL: env.openaiImageBaseUrl } : {}),
  })
  const model = env.chatImageModel
  const size = opts.size || '1024x1024'
  const result = await client.images.generate(
    {
      model,
      prompt,
      n: 1,
      size,
      ...(model.startsWith('dall-e') ? { response_format: 'url' } : {}),
    } as never,
    opts.signal ? { signal: opts.signal } : undefined,
  )
  const row = result.data?.[0]
  if (!row) throw new Error('Image API returned no data.')
  const id = randomUUID()
  if (typeof row.url === 'string' && /^https?:\/\//i.test(row.url)) {
    return {
      id,
      prompt,
      mime: 'image/png',
      url: row.url,
      createdAt: Date.now(),
      provider: 'openai',
    }
  }
  if (typeof row.b64_json === 'string' && row.b64_json) {
    const bytes = Buffer.from(row.b64_json, 'base64')
    return {
      id,
      prompt,
      mime: 'image/png',
      url: publicImagePath(id),
      createdAt: Date.now(),
      bytes,
      provider: 'openai',
    }
  }
  throw new Error('Image API returned neither url nor b64_json.')
}

/**
 * Generate one image. Gemini first (shared or BYOK), then OpenAI.
 * Returns markdown the model should include in its reply.
 */
export async function generateChatImage(
  prompt: string,
  opts?: {
    signal?: AbortSignal
    size?: '1024x1024' | '1024x1792' | '1792x1024'
    /** Per-user BYOK OpenAI Images key. */
    apiKey?: string
    /** Per-user BYOK Gemini API key. */
    geminiApiKey?: string
    pluginCreds?: ChatPluginCredentials
  },
): Promise<{ markdown: string; image: GeneratedChatImage }> {
  const cleaned = prompt.trim().slice(0, 3_000)
  if (!cleaned) throw new Error('prompt required')

  const geminiKey = geminiImageApiKey(opts?.geminiApiKey || opts?.pluginCreds?.gemini)
  const openaiKey = openaiImageApiKey(opts?.apiKey || opts?.pluginCreds?.image)

  pruneStore()
  const signal = signalWithTimeout(opts?.signal, CHAT_IMAGE_TIMEOUT_MS)
  const isAbortLike = (err: unknown) =>
    (err as Error)?.name === 'AbortError' ||
    /aborted|timeout|timed out/i.test(String((err as Error)?.message || err))
  const timeoutError = () =>
    new Error(`Image generation timed out after ${CHAT_IMAGE_TIMEOUT_MS / 1000}s.`)

  let image: GeneratedChatImage
  if (geminiKey) {
    try {
      image = await generateViaGemini(cleaned, {
        signal,
        size: opts?.size,
        apiKey: geminiKey,
      })
    } catch (err) {
      // Deadline AbortSignal must not fall through to a second 90s OpenAI attempt.
      if (opts?.signal?.aborted) throw err
      if (signal.aborted || isAbortLike(err)) throw timeoutError()
      if (!openaiKey) throw err
      console.warn(
        '[deepseek-chat] Gemini image failed, falling back to OpenAI:',
        err instanceof Error ? err.message : err,
      )
      image = await generateViaOpenAI(cleaned, {
        signal: signalWithTimeout(opts?.signal, CHAT_IMAGE_TIMEOUT_MS),
        size: opts?.size,
        apiKey: openaiKey,
      })
    }
  } else if (openaiKey) {
    try {
      image = await generateViaOpenAI(cleaned, {
        signal,
        size: opts?.size,
        apiKey: openaiKey,
      })
    } catch (err) {
      if (opts?.signal?.aborted) throw err
      if (signal.aborted || isAbortLike(err)) throw timeoutError()
      throw err
    }
  } else {
    throw new Error(
      'Image generation is not configured. Set GEMINI_API_KEY on the API (preferred), or add a key in Plugins → API keys.',
    )
  }

  STORE.set(image.id, image)
  const alt = cleaned.replace(/[\[\]]/g, '').slice(0, 120)
  const markdown = `![${alt}](${image.url})`
  return { markdown, image }
}

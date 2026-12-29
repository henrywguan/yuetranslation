/**
 * Text-to-image search for #/chat through the DeepSeek Search API.
 *
 * Billed per successful call, so each turn is capped. Results carry no license
 * information: only DeepSeek's temporary thumbnails reach the client, each one
 * credited and linked to its source page. Nothing is copied into Workspace.
 */
import { env } from './env.js'

export const IMAGE_SEARCH_TOOL_NAME = 'search_images'
export const IMAGE_SEARCHES_PER_TURN = 2
/** Billing is per search regardless of count, so ask for spares. 12 matches the client cap. */
export const IMAGE_SEARCH_RESULT_COUNT = 12
const IMAGE_SEARCH_REQUEST_COUNT = 20
/** DeepSeek image links expire after 7 days. */
export const IMAGE_SEARCH_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000
/** Distinct from native `image_search` so the client renders this as a gallery. */
export const IMAGE_SEARCH_STEP_KIND = 'text_image_search'

export type ImageSearchResult = {
  imageUrl: string
  url: string
  title?: string
  siteName?: string
}

export type ImageSearchStep = {
  kind: typeof IMAGE_SEARCH_STEP_KIND
  queries: string[]
  images?: ImageSearchResult[]
  /** Epoch ms after which thumbnails fall back to source links. */
  expiresAt: number
}

/** Per-turn budget and delivery sink. Absent on paths that cannot show a gallery. */
export type ImageSearchTurn = {
  used: number
  onResults: (step: ImageSearchStep) => void
}

export function createImageSearchTurn(onResults: ImageSearchTurn['onResults']): ImageSearchTurn {
  return { used: 0, onResults }
}

function searchApiBase(baseUrl: string): string | null {
  try {
    const u = new URL(baseUrl.trim())
    return u.protocol === 'https:' && u.hostname === 'api.deepseek.com' ? u.origin : null
  } catch {
    return null
  }
}

export function imageSearchConfigured(): boolean {
  return Boolean(env.openaiApiKey && searchApiBase(env.openaiBaseUrl || ''))
}

function httpUrl(raw: unknown, httpsOnly = false): string {
  if (typeof raw !== 'string' || !raw || raw.length > 2_048) return ''
  try {
    const u = new URL(raw)
    if (u.username || u.password) return ''
    if (u.protocol === 'https:' || (!httpsOnly && u.protocol === 'http:')) return raw
  } catch {
    /* ignore malformed links */
  }
  return ''
}

function clip(raw: unknown, max: number): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

export function parseImageSearchResults(body: unknown): ImageSearchResult[] {
  const rows = (body as { results?: unknown } | null)?.results
  if (!Array.isArray(rows)) return []
  const out: ImageSearchResult[] = []
  const seen = new Set<string>()
  for (const row of rows as Array<Record<string, unknown> | null>) {
    const image = (row?.image || {}) as Record<string, unknown>
    // Temporary thumbnail only — never the original image.
    const imageUrl = httpUrl(image.thumbnail_url, true)
    const url = httpUrl(row?.url)
    if (!row || !imageUrl || !url || seen.has(imageUrl)) continue
    seen.add(imageUrl)
    const title = clip(image.image_alt, 140) || clip(row.title, 140)
    const siteName = clip(row.site_name, 80) || new URL(url).hostname.replace(/^www\./, '')
    out.push({ imageUrl, url, siteName, ...(title ? { title } : null) })
    if (out.length >= IMAGE_SEARCH_RESULT_COUNT) break
  }
  return out
}

const NO_RESULTS =
  'No image results were found. The gallery area already says so. Tell the user briefly and neutrally that no pictures came up; do not speculate about why.'

/** Run one text-to-image search and return the tool result for the model. */
export async function runImageSearch(
  rawQuery: unknown,
  turn: ImageSearchTurn | undefined,
  opts: { signal?: AbortSignal; fetchImpl?: typeof fetch; now?: number } = {},
): Promise<string> {
  if (!turn) {
    return JSON.stringify({ error: 'Image search is not available on this turn.' })
  }
  const query = clip(rawQuery, 200)
  if (!query) return JSON.stringify({ error: 'query required' })
  if (turn.used >= IMAGE_SEARCHES_PER_TURN) {
    return JSON.stringify({
      error: `Image search is limited to ${IMAGE_SEARCHES_PER_TURN} per turn. Answer with what you have.`,
    })
  }
  turn.used += 1

  const now = opts.now ?? Date.now()
  const deliver = (images: ImageSearchResult[]) => {
    if (opts.signal?.aborted) return
    turn.onResults({
      kind: IMAGE_SEARCH_STEP_KIND,
      queries: [query],
      ...(images.length ? { images } : null),
      expiresAt: now + IMAGE_SEARCH_LINK_TTL_MS,
    })
  }

  try {
    const base = searchApiBase(env.openaiBaseUrl || '') || 'https://api.deepseek.com'
    const res = await (opts.fetchImpl || fetch)(`${base}/v1/tools/search`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.openaiApiKey}`,
        'Content-Type': 'application/json',
      },
      // Deliberately no `localization` (user IP) and no full user message.
      body: JSON.stringify({ type: 'text_to_image', query, count: IMAGE_SEARCH_REQUEST_COUNT }),
      signal: opts.signal,
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      if (res.status === 400 && /content exists risk/i.test(detail)) {
        deliver([])
        return JSON.stringify({ results: [], note: NO_RESULTS })
      }
      console.warn('[deepseek-chat] image search failed', res.status)
      return JSON.stringify({ error: 'Image search is unavailable right now. Do not retry this turn.' })
    }
    const images = parseImageSearchResults(await res.json())
    deliver(images)
    if (!images.length) return JSON.stringify({ results: [], note: NO_RESULTS })
    return JSON.stringify({
      // Image links stay out of the model context so they are not pasted into prose or files.
      results: images.slice(0, 6).map((i) => ({ title: i.title, source: i.siteName })),
      note: `The app shows these thumbnails with source credits automatically. Introduce them in one or two natural sentences without mentioning the app, the tool, or where the gallery sits. Do not embed images, repeat every result, or save them to files. You cannot see the pixels, so do not describe details.`,
    })
  } catch (err) {
    if (!opts.signal?.aborted) {
      console.warn('[deepseek-chat] image search error', err instanceof Error ? err.message : err)
    }
    return JSON.stringify({ error: 'Image search is unavailable right now. Do not retry this turn.' })
  }
}

/**
 * Parse DeepSeek web-tool source rows into the #/chat sources payload.
 * Completions / Anthropic fields already include site_icon, published_at, and snippets.
 */

export type DeepseekChatSource = {
  url: string
  title: string
  siteName?: string
  snippet?: string
  siteIcon?: string
  publishedAt?: string
}

function clipField(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (!text) return undefined
  return text.slice(0, max)
}

/** Icons must be https so the chat thread does not load mixed or non-http URLs. */
export function httpsChatSourceIcon(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const url = value.trim()
  if (!/^https:\/\//i.test(url) || url.length > 2048) return undefined
  return url
}

export function parseDeepseekChatSourceRow(row: Record<string, unknown>): DeepseekChatSource | null {
  const url = typeof row.url === 'string' ? row.url.trim() : ''
  if (!/^https?:\/\//i.test(url)) return null
  const title =
    clipField(row.title, 300) ||
    clipField(row.site_name ?? row.siteName, 120) ||
    clipField(row.page_age ?? row.pageAge, 80) ||
    url
  const source: DeepseekChatSource = { url, title }
  const siteName = clipField(row.site_name ?? row.siteName, 120)
  const snippet = clipField(row.snippet ?? row.description, 400)
  const siteIcon = httpsChatSourceIcon(row.site_icon ?? row.siteIcon)
  const publishedAt = clipField(
    row.published_at ?? row.publishedAt ?? row.page_age ?? row.pageAge,
    80,
  )
  if (siteName) source.siteName = siteName
  if (snippet) source.snippet = snippet
  if (siteIcon) source.siteIcon = siteIcon
  if (publishedAt) source.publishedAt = publishedAt
  return source
}

export function mergeDeepseekChatSource(
  into: Map<string, DeepseekChatSource>,
  next: DeepseekChatSource,
): void {
  const prev = into.get(next.url)
  if (!prev) {
    into.set(next.url, next)
    return
  }
  into.set(next.url, {
    url: prev.url,
    title: prev.title && prev.title !== prev.url ? prev.title : next.title,
    siteName: prev.siteName || next.siteName,
    snippet: prev.snippet || next.snippet,
    siteIcon: prev.siteIcon || next.siteIcon,
    publishedAt: prev.publishedAt || next.publishedAt,
  })
}

export function sourcesFromMap(map: Map<string, DeepseekChatSource>): DeepseekChatSource[] {
  return [...map.values()]
}

/** Keep citation chip order, then fill extras from the search map. */
export function enrichOrderedSources(
  ordered: Array<{ url: string; title: string }>,
  map: Map<string, DeepseekChatSource>,
): DeepseekChatSource[] {
  const out: DeepseekChatSource[] = []
  const cited = new Set<string>()
  for (const row of ordered) {
    const extra = map.get(row.url)
    out.push({
      url: row.url,
      title: row.title || extra?.title || row.url,
      ...(extra?.siteName ? { siteName: extra.siteName } : null),
      ...(extra?.snippet ? { snippet: extra.snippet } : null),
      ...(extra?.siteIcon ? { siteIcon: extra.siteIcon } : null),
      ...(extra?.publishedAt ? { publishedAt: extra.publishedAt } : null),
    })
    cited.add(row.url)
  }
  for (const extra of map.values()) {
    if (cited.has(extra.url)) continue
    out.push(extra)
  }
  return out
}

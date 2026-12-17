/** Hosted #/chat images (generate_image and agent-browser screenshots). */
const HOSTED_IMAGE_SOURCE =
  '!\\[[^\\]]*\\]\\(\\/api\\/chat\\/generated-images\\/[0-9a-f-]{36}\\)'

/**
 * Keep screenshot / generated-image markdown when a later content replace
 * rewrites the assistant bubble (citation markers, empty-search recovery).
 */
export function retainHostedChatImages(previous: string, next: string): string {
  const prior = String(previous || '')
  let out = String(next || '')
  const seen = new Set<string>()
  const hosted = new RegExp(HOSTED_IMAGE_SOURCE, 'gi')
  for (const match of prior.matchAll(hosted)) {
    const block = match[0]
    const url = /\(([^)]+)\)/.exec(block)?.[1]
    if (!url || seen.has(url) || out.includes(url)) continue
    seen.add(url)
    out = out.trim() ? `${out}\n\n${block}` : block
  }
  return out
}

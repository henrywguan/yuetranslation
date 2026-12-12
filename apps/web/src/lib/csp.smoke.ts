/**
 * Offline smoke for CSP (Report-Only) in vercel.json and Mermaid SRI pinning.
 *
 * Promotion to enforcement (after a clean soak):
 * 1. Open production / preview DevTools across #, #/app (Solo + Conversation + Cam + Docs),
 *    #/chat (Mermaid diagram + web search + artifacts), #/learn (Harbor Quest 3D + Presence),
 *    #/pricing (Stripe checkout redirect), and Google/Apple OAuth sign-in.
 * 2. Confirm zero unexpected `Content-Security-Policy-Report-Only` violations
 *    (note: pdf.worker.min.mjs feature-probes `new Function("")` inside try/catch;
 *    pass `isEvalSupported: false` to `pdfjs.getDocument` before enforcing if desired).
 * 3. Replace the `Content-Security-Policy` header value (`frame-ancestors 'self'`) with
 *    the soaked policy and remove `Content-Security-Policy-Report-Only`.
 * 4. Whenever an inline `<script>` in `apps/web/index.html` changes, re-run this smoke to
 *    verify and update its `'sha256-...'` hash in `vercel.json`.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MERMAID_SCRIPT_INTEGRITY, MERMAID_SCRIPT_SRC } from './renderChatMarkdown.js'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '../../../..')

const vercel = JSON.parse(readFileSync(join(repoRoot, 'vercel.json'), 'utf8')) as {
  headers?: Array<{
    source: string
    headers: Array<{ key: string; value: string }>
  }>
}

const catchAll = vercel.headers?.find((h) => h.source === '/(.*)')?.headers ?? []
const headerMap = new Map(catchAll.map((h) => [h.key, h.value]))

assert.equal(
  headerMap.get('Content-Security-Policy'),
  "frame-ancestors 'self'",
  'preserve enforced frame-ancestors CSP while soaking Report-Only',
)
assert.ok(headerMap.get('Strict-Transport-Security'), 'HSTS header preserved')
assert.equal(headerMap.get('X-Content-Type-Options'), 'nosniff', 'nosniff header preserved')
assert.equal(
  headerMap.get('Referrer-Policy'),
  'strict-origin-when-cross-origin',
  'Referrer-Policy preserved',
)
assert.ok(headerMap.get('Permissions-Policy'), 'Permissions-Policy preserved')

const cspRo = headerMap.get('Content-Security-Policy-Report-Only')
assert.ok(cspRo, 'Content-Security-Policy-Report-Only header present in vercel.json')

const directives = new Map<string, string[]>()
for (const part of cspRo.split(';')) {
  const trimmed = part.trim()
  if (!trimmed) continue
  const [name, ...tokens] = trimmed.split(/\s+/)
  assert.ok(name, `valid directive: ${trimmed}`)
  directives.set(name, tokens)
}

assert.deepEqual(directives.get('default-src'), ["'self'"])
assert.deepEqual(directives.get('base-uri'), ["'self'"])
assert.deepEqual(directives.get('object-src'), ["'none'"])
assert.deepEqual(directives.get('frame-ancestors'), ["'self'"])
assert.deepEqual(directives.get('frame-src'), ["'self'"])
assert.deepEqual(directives.get('form-action'), ["'self'"])

const scriptSrc = directives.get('script-src') ?? []
assert.ok(scriptSrc.includes("'self'"), 'script-src allows self')
assert.ok(scriptSrc.includes('blob:'), 'script-src allows blob: for Azure Speech AudioWorklet')
assert.ok(scriptSrc.includes("'wasm-unsafe-eval'"), 'script-src allows wasm-unsafe-eval for pdf.js')
assert.ok(!scriptSrc.includes("'unsafe-inline'"), 'script-src does not allow unsafe-inline')
assert.ok(!scriptSrc.includes("'unsafe-eval'"), 'script-src does not allow unsafe-eval')
assert.ok(
  scriptSrc.includes(MERMAID_SCRIPT_SRC),
  'script-src allows the exact pinned Mermaid URL',
)

// Every inline <script> in apps/web/index.html must have its SHA-256 hash in script-src.
const indexHtml = readFileSync(join(repoRoot, 'apps/web/index.html'), 'utf8')
const scriptTagRe = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi
const inlineHashes: string[] = []
for (const match of indexHtml.matchAll(scriptTagRe)) {
  const openTag = match[0].slice(0, match[0].indexOf('>'))
  if (/\bsrc\s*=/.test(openTag)) continue
  const body = match[1] ?? ''
  const digest = createHash('sha256').update(body, 'utf8').digest('base64')
  inlineHashes.push(`'sha256-${digest}'`)
}
assert.ok(inlineHashes.length >= 3, 'found expected inline bootstrap scripts in index.html')
for (const hash of inlineHashes) {
  assert.ok(
    scriptSrc.includes(hash),
    `vercel.json CSP script-src missing inline script hash ${hash}`,
  )
}

const styleSrc = directives.get('style-src') ?? []
assert.ok(styleSrc.includes("'self'") && styleSrc.includes("'unsafe-inline'"))
assert.ok(styleSrc.includes('https://fonts.googleapis.com'))

const fontSrc = directives.get('font-src') ?? []
assert.ok(fontSrc.includes("'self'") && fontSrc.includes('https://fonts.gstatic.com'))

const imgSrc = directives.get('img-src') ?? []
for (const tok of ["'self'", 'data:', 'blob:', 'https:']) {
  assert.ok(imgSrc.includes(tok), `img-src includes ${tok}`)
}

const mediaSrc = directives.get('media-src') ?? []
for (const tok of ["'self'", 'blob:', 'data:']) {
  assert.ok(mediaSrc.includes(tok), `media-src includes ${tok}`)
}

const workerSrc = directives.get('worker-src') ?? []
for (const tok of ["'self'", 'blob:']) {
  assert.ok(workerSrc.includes(tok), `worker-src includes ${tok}`)
}

const connectSrc = directives.get('connect-src') ?? []
for (const tok of [
  "'self'",
  'blob:',
  'data:',
  'https://*.supabase.co',
  'wss://*.supabase.co',
  'https://*.speech.microsoft.com',
  'wss://*.speech.microsoft.com',
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
]) {
  assert.ok(connectSrc.includes(tok), `connect-src includes ${tok}`)
}

// Mermaid script pinning + SRI checks
assert.match(
  MERMAID_SCRIPT_SRC,
  /^https:\/\/cdn\.jsdelivr\.net\/npm\/mermaid@\d+\.\d+\.\d+\/dist\/mermaid\.min\.js$/,
  'Mermaid CDN URL is pinned to an exact semver',
)
assert.match(
  MERMAID_SCRIPT_INTEGRITY,
  /^sha384-[A-Za-z0-9+/=]{64}$/,
  'Mermaid script has a valid SHA-384 SRI hash',
)

const mdSrc = readFileSync(join(here, 'renderChatMarkdown.tsx'), 'utf8')
assert.match(mdSrc, /script\.integrity\s*=\s*MERMAID_SCRIPT_INTEGRITY/, 'sets script.integrity')
assert.match(mdSrc, /script\.crossOrigin\s*=\s*'anonymous'/, 'sets crossOrigin=anonymous for SRI')
assert.match(mdSrc, /securityLevel:\s*'strict'/, 'keeps Mermaid securityLevel strict')
assert.match(mdSrc, /mermaidLoader\s*=\s*null/, 'clears cached Mermaid loader promise on CDN error')

const pdfSrc = readFileSync(join(here, 'pdfDocTranslate.ts'), 'utf8')
assert.equal(
  (pdfSrc.match(/getDocument\(\{\s*data,\s*isEvalSupported:\s*false\s*\}\)/g) ?? []).length,
  2,
  'pdfDocTranslate passes isEvalSupported: false on both getDocument calls',
)

console.log('csp.smoke: ok')

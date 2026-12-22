/**
 * Opt-in #/chat Agent browser.
 * One Vercel Sandbox per chat turn (open / snapshot / click / type / fill / scroll / screenshot), then the VM stops.
 * Headless sandbox browser only — do not add hidden-browser flags or desktop control.
 * Private and local URLs are rejected before navigation.
 * Sandbox time is billed. On Vercel, Sandbox auth is OIDC. AGENT_BROWSER_SNAPSHOT_ID is optional.
 */
import dns from 'node:dns/promises'
import net from 'node:net'
import { hostChatImageBytes } from './deepseekChatImage.js'

export const AGENT_BROWSER_PLUGIN_ID = 'agent-browser'
export const AGENT_BROWSER_MAX_ACTIONS = 8
/** VM lifetime cap. The turn always calls stop(); this is the backstop if the process dies. */
export const AGENT_BROWSER_SANDBOX_TIMEOUT_MS = 180_000
const SNAPSHOT_CAP = 12_000
const BROWSER_TEXT_CAP = 2_000
const BROWSER_SCROLL_MIN = 1
const BROWSER_SCROLL_MAX = 2_000
const BROWSER_SCROLL_DEFAULT = 300
const SCREENSHOT_MAX_BYTES = 1_500_000
const BROWSER_SESSION = 'jyut'

export type AgentBrowserLookup = (hostname: string) => Promise<string[]>

export type AgentBrowserSandboxHandle = {
  runCommand(
    command: string,
    args: readonly string[],
    opts?: { signal?: AbortSignal },
  ): Promise<{
    exitCode?: number
    stdout(): Promise<string>
    stderr(): Promise<string>
  }>
  stop(): Promise<void>
}

export type AgentBrowserRunResult = {
  stdout: string
  stderr: string
  json: unknown
}

export type AgentBrowserRuntime = {
  lookup: AgentBrowserLookup
  createSandbox: () => Promise<AgentBrowserSandboxHandle>
  run: (
    sandbox: AgentBrowserSandboxHandle,
    args: readonly string[],
    options?: { json?: boolean; signal?: AbortSignal },
  ) => Promise<AgentBrowserRunResult>
}

type OpenAiTool = {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export const AGENT_BROWSER_TOOLS: OpenAiTool[] = [
  {
    type: 'function',
    function: {
      name: 'agent_browser_open',
      description:
        'Open a public https page in this turn\'s headless browser (one Vercel Sandbox for the whole turn, then it stops). Private networks and localhost are blocked. Prefer deepseek_web_search or deepseek_read_url for cheap lookups.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Public https URL' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_browser_snapshot',
      description:
        'Accessibility snapshot of the current page (interactive, compact). Use the @eN refs with click, type, and fill. Prefer this over a screenshot.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_browser_click',
      description:
        'Click a snapshot ref such as @e3 in the current page. CSS selectors are rejected. After navigation, call agent_browser_snapshot again.',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: 'Snapshot ref (@eN)' },
        },
        required: ['ref'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_browser_type',
      description:
        'Type text into a snapshot ref such as @e3. CSS selectors are rejected. Call agent_browser_snapshot first. After the page changes, snapshot again.',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: 'Snapshot ref (@eN)' },
          text: { type: 'string', description: 'Text to type (max 2000 characters)' },
        },
        required: ['ref', 'text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_browser_fill',
      description:
        'Clear and fill a snapshot ref such as @e3. CSS selectors are rejected. Call agent_browser_snapshot first. After the page changes, snapshot again.',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: 'Snapshot ref (@eN)' },
          text: { type: 'string', description: 'Text to fill (max 2000 characters)' },
        },
        required: ['ref', 'text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_browser_scroll',
      description:
        'Scroll the current public page up, down, left, or right. Optional pixels 1–2000 (default 300). Call agent_browser_snapshot after scrolling if you need new refs.',
      parameters: {
        type: 'object',
        properties: {
          direction: {
            type: 'string',
            description: 'up, down, left, or right',
          },
          pixels: { type: 'number', description: 'Pixels to scroll (1–2000)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_browser_screenshot',
      description:
        'Capture the current page. The image is shown in the chat thread. Describe it; do not paste image bytes. Prefer snapshot unless the user needs a picture.',
      parameters: { type: 'object', properties: {} },
    },
  },
]

export function agentBrowserPluginRequested(plugins: string[] | undefined): boolean {
  if (!plugins || !plugins.length) return false
  return plugins.some((id) => String(id) === AGENT_BROWSER_PLUGIN_ID)
}

function stripHost(host: string): string {
  return host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

function ipv4Parts(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (!m) return null
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
  if (parts.some((n) => n > 255)) return null
  return parts
}

function hextet(part: string): number | null {
  if (!/^[0-9a-f]{1,4}$/.test(part)) return null
  return Number.parseInt(part, 16)
}

function expandIpv6(address: string): number[] | null {
  if (!address.includes(':') || address.includes('.') || address.includes(':::')) return null
  const halves = address.split('::')
  if (halves.length > 2) return null
  const parseSide = (side: string): number[] | null => {
    if (!side) return []
    const out: number[] = []
    for (const part of side.split(':')) {
      const n = hextet(part)
      if (n === null) return null
      out.push(n)
    }
    return out
  }
  if (halves.length === 1) {
    const full = parseSide(address)
    if (!full || full.length !== 8) return null
    return full
  }
  const left = parseSide(halves[0] ?? '')
  const right = parseSide(halves[1] ?? '')
  if (!left || !right) return null
  const fill = 8 - left.length - right.length
  if (fill < 1) return null
  return [...left, ...new Array<number>(fill).fill(0), ...right]
}

function isIpv4Mapped(groups: number[]): boolean {
  return (
    groups.length === 8 &&
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  )
}

/**
 * Embedded IPv4 from any ::ffff:0:0/96 spelling, or null.
 * Covers dotted, hex (::ffff:7f00:1), and expanded (0:0:0:0:0:ffff:10.0.0.1) forms.
 * Hostnames such as fda.gov are not addresses and return null.
 */
function unwrapIpv4Mapped(address: string): string | null {
  const zoneAt = address.indexOf('%')
  const ip = zoneAt === -1 ? address : address.slice(0, zoneAt)
  if (net.isIP(ip) !== 6) return null
  const dotted = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip)
  if (dotted) {
    const parts = ipv4Parts(dotted[2] ?? '')
    if (!parts) return null
    const hi = ((parts[0] ?? 0) << 8) | (parts[1] ?? 0)
    const lo = ((parts[2] ?? 0) << 8) | (parts[3] ?? 0)
    const groups = expandIpv6(`${dotted[1] ?? ''}${hi.toString(16)}:${lo.toString(16)}`)
    if (!groups || !isIpv4Mapped(groups)) return null
    return `${parts[0]}.${parts[1]}.${parts[2]}.${parts[3]}`
  }
  const groups = expandIpv6(ip)
  if (!groups || !isIpv4Mapped(groups)) return null
  const hi = groups[6] ?? 0
  const lo = groups[7] ?? 0
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
}

/** True for loopback, link-local, RFC1918, CGNAT, and other non-public addresses. */
export function isBlockedBrowserAddress(address: string): boolean {
  let ip = stripHost(address).trim()
  const mapped = unwrapIpv4Mapped(ip)
  if (mapped) ip = mapped
  if (ip === '::1' || ip === '::' || ip === '0.0.0.0') return true
  // ULA / link-local / multicast only. A leading "fd" or "fc" on a hostname (fda.gov) is not an address.
  if (ip.includes(':') && (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80') || ip.startsWith('ff'))) {
    return true
  }
  const parts = ipv4Parts(ip)
  if (!parts) return false
  const a = parts[0]!
  const b = parts[1]!
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a >= 224) return true
  return false
}

/** Hostname / literal-IP gate shared with chat `fetch_url` SSRF checks. */
export function isBlockedBrowserHostname(hostname: string): boolean {
  const h = stripHost(hostname)
  if (!h) return true
  if (h === 'localhost' || h === 'metadata' || h === 'metadata.google.internal') return true
  if (
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.localdomain')
  ) {
    return true
  }
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true
  if (/^127\.\d{1,3}(?:\.\d{1,3}){0,2}$/.test(h)) return true
  return isBlockedBrowserAddress(h)
}

/** Syntax gate only. DNS rebinding is checked by assertPublicAgentBrowserUrl. */
export function parsePublicAgentBrowserUrl(raw: string): URL {
  const text = String(raw || '').trim()
  if (!text || text.length > 2048) throw new Error('URL is missing or too long.')
  if (/[\s\u0000]/.test(text)) throw new Error('URL is invalid.')
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error('URL is invalid.')
  }
  if (url.username || url.password) throw new Error('URLs with credentials are blocked.')
  if (url.protocol !== 'https:') throw new Error('Only public https URLs are allowed.')
  // Hostname is checked after IPv4-mapped forms are unwrapped (hex and expanded included).
  if (isBlockedBrowserHostname(url.hostname)) {
    throw new Error('Private or local hosts are blocked.')
  }
  return url
}

export async function assertPublicAgentBrowserUrl(
  raw: string,
  lookup: AgentBrowserLookup,
): Promise<URL> {
  const url = parsePublicAgentBrowserUrl(raw)
  let addresses: string[] = []
  try {
    addresses = await lookup(url.hostname)
  } catch {
    throw new Error('DNS lookup failed.')
  }
  const list = (Array.isArray(addresses) ? addresses : [])
    .map((item) => String(item || '').trim())
    .filter(Boolean)
  // DNS answers use the same unwrap, so hex and expanded mapped addresses are private too.
  if (!list.length || list.some((address) => isBlockedBrowserAddress(address))) {
    throw new Error('Resolved address is private or local, which is blocked.')
  }
  return url
}

function landedUrl(json: unknown, stdout: string): string {
  const obj = json && typeof json === 'object' ? (json as Record<string, unknown>) : null
  const data =
    obj?.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : null
  for (const candidate of [data?.url, obj?.url, data?.href]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
  }
  const match = String(stdout || '').match(/https?:\/\/[^\s"'<>]+/)
  return match?.[0]?.replace(/[),.;]+$/, '') || ''
}

function screenshotPath(json: unknown): string {
  if (!json || typeof json !== 'object') return ''
  const obj = json as Record<string, unknown>
  const data = obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : null
  const path = data?.path ?? obj.path
  return typeof path === 'string' ? path : ''
}

function isSafeScreenshotPath(p: string): boolean {
  if (!p.startsWith('/')) return false
  if (p.includes('..') || p.includes('\0')) return false
  return /^\/[A-Za-z0-9._/-]+$/.test(p)
}

function clipError(err: unknown): string {
  const msg = err instanceof Error ? err.message : 'Agent browser failed'
  return msg.replace(/\s+/g, ' ').trim().slice(0, 500)
}

function abortError(): Error {
  const err = new Error('Aborted')
  err.name = 'AbortError'
  return err
}

function parseSnapshotRef(raw: unknown, action: string): string {
  const ref = String(raw || '').trim()
  if (!/^@e\d{1,4}$/.test(ref)) {
    throw new Error(`${action} ref must be a snapshot ref like @e3.`)
  }
  return ref
}

function parseBrowserText(raw: unknown, action: string): string {
  const text = String(raw ?? '')
  if (!text.trim()) throw new Error(`${action} text is missing.`)
  if (text.length > BROWSER_TEXT_CAP) {
    throw new Error(`${action} text is too long (max ${BROWSER_TEXT_CAP} characters).`)
  }
  if (/[\u0000]/.test(text)) throw new Error(`${action} text is invalid.`)
  return text
}

function parseScrollDirection(raw: unknown): 'up' | 'down' | 'left' | 'right' {
  const dir = String(raw || 'down').trim().toLowerCase()
  if (dir === 'up' || dir === 'down' || dir === 'left' || dir === 'right') return dir
  throw new Error('scroll direction must be up, down, left, or right.')
}

function parseScrollPixels(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return BROWSER_SCROLL_DEFAULT
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n)) throw new Error('scroll pixels must be a number.')
  const px = Math.round(n)
  if (px < BROWSER_SCROLL_MIN || px > BROWSER_SCROLL_MAX) {
    throw new Error(`scroll pixels must be between ${BROWSER_SCROLL_MIN} and ${BROWSER_SCROLL_MAX}.`)
  }
  return px
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

/** Every A and AAAA record. One private address blocks the host. */
async function lookupPublicAddresses(hostname: string): Promise<string[]> {
  const looked = await dns.lookup(hostname, { all: true, verbatim: true })
  return looked.map((row) => row.address)
}

const productionRuntime: AgentBrowserRuntime = {
  lookup: lookupPublicAddresses,
  async createSandbox() {
    const { createAgentBrowserSandbox } = await import('@agent-browser/sandbox/vercel')
    // Library reads AGENT_BROWSER_SNAPSHOT_ID and uses OIDC when Vercel token trio is absent.
    return createAgentBrowserSandbox({
      timeout: AGENT_BROWSER_SANDBOX_TIMEOUT_MS,
    })
  },
  async run(sandbox, args, options) {
    if (options?.signal?.aborted) throw abortError()
    const { buildAgentBrowserArgv } = await import('@agent-browser/sandbox/vercel')
    const { createAgentBrowserCommandResult, throwIfCommandFailed } = await import(
      '@agent-browser/sandbox'
    )
    const argv = buildAgentBrowserArgv(args, {
      json: options?.json !== false,
      session: BROWSER_SESSION,
    })
    // The package helper does not forward AbortSignal. Sandbox.runCommand does, and kills the process.
    const result = await sandbox.runCommand('agent-browser', argv, { signal: options?.signal })
    const stdout = await result.stdout()
    const stderr = await result.stderr()
    if (options?.signal?.aborted) throw abortError()
    const settled = throwIfCommandFailed(
      createAgentBrowserCommandResult({
        command: ['agent-browser', ...argv].join(' '),
        exitCode: result.exitCode,
        stderr,
        stdout,
      }),
    )
    return { stdout: settled.stdout, stderr: settled.stderr, json: settled.json }
  },
}

export class AgentBrowserTurn {
  private sandbox: AgentBrowserSandboxHandle | null = null
  private creating: Promise<AgentBrowserSandboxHandle> | null = null
  private closed = false
  private aborted = false
  private signal: AbortSignal | undefined
  private actions = 0
  private lastUrl = ''
  private gate: Promise<unknown> = Promise.resolve()

  constructor(private readonly runtime: AgentBrowserRuntime) {}

  /** Remember the tool signal. A later tool gets its own signal; an earlier abort still sticks. */
  bindSignal(signal?: AbortSignal): void {
    this.signal = signal
    if (!signal) return
    if (signal.aborted) {
      this.aborted = true
      return
    }
    signal.addEventListener(
      'abort',
      () => {
        this.aborted = true
      },
      { once: true },
    )
  }

  isAborted(): boolean {
    return this.aborted || Boolean(this.signal?.aborted)
  }

  private runExclusive<T>(fn: () => Promise<T>, opts?: { ignoreAbort?: boolean }): Promise<T> {
    const run = async () => {
      if (!opts?.ignoreAbort && (this.aborted || this.signal?.aborted)) {
        this.aborted = true
        await this.closeInner()
        throw abortError()
      }
      return fn()
    }
    const next = this.gate.then(run, run)
    this.gate = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  private async rejectIfAborted(): Promise<void> {
    if (!(this.aborted || this.signal?.aborted)) return
    this.aborted = true
    await this.closeInner()
    throw abortError()
  }

  private async ensure(): Promise<AgentBrowserSandboxHandle> {
    if (this.closed) throw new Error('Agent browser sandbox is closed.')
    if (this.sandbox) return this.sandbox
    if (!this.creating) {
      const pending = this.runtime.createSandbox()
      this.creating = pending.then(
        (sb) => {
          if (!this.closed) this.sandbox = sb
          return sb
        },
        (err: unknown) => {
          this.creating = null
          throw err
        },
      )
    }
    const sb = await this.creating
    if (this.closed) throw new Error('Agent browser sandbox is closed.')
    return sb
  }

  /** Counts an action only after the VM exists, so a failed boot can be retried. */
  private async reserve(): Promise<AgentBrowserSandboxHandle> {
    await this.rejectIfAborted()
    if (this.closed) throw new Error('Agent browser sandbox is closed.')
    if (this.actions >= AGENT_BROWSER_MAX_ACTIONS) {
      throw new Error(
        `Agent browser action cap (${AGENT_BROWSER_MAX_ACTIONS}) reached for this turn. Answer from what you have. Cheap lookups stay on deepseek_web_search and deepseek_read_url.`,
      )
    }
    const sb = await this.ensure()
    await this.rejectIfAborted()
    this.actions += 1
    return sb
  }

  private async runChecked(
    sb: AgentBrowserSandboxHandle,
    args: readonly string[],
    options?: { json?: boolean; signal?: AbortSignal },
  ): Promise<AgentBrowserRunResult> {
    await this.rejectIfAborted()
    let result: AgentBrowserRunResult
    try {
      result = await this.runtime.run(sb, args, {
        json: options?.json,
        signal: options?.signal,
      })
    } catch (err) {
      if (isAbortError(err) || options?.signal?.aborted || this.aborted) {
        this.aborted = true
        await this.closeInner()
        throw abortError()
      }
      throw err
    }
    await this.rejectIfAborted()
    return result
  }

  /**
   * Snapshot, click, and screenshot must not call ensure/createSandbox until open has
   * stored a public page. A blocked host fails this check and does not boot a VM.
   */
  private requireEstablishedPublicPage(): void {
    if (!this.lastUrl) {
      throw new Error('No public page is open. Call agent_browser_open first.')
    }
    parsePublicAgentBrowserUrl(this.lastUrl)
  }

  /** Missing or non-public URLs close the page. Checked before snapshot, click, and screenshot, and after navigation. */
  private async assertLandedPublic(
    sb: AgentBrowserSandboxHandle,
    signal?: AbortSignal,
  ): Promise<void> {
    const result = await this.runChecked(sb, ['get', 'url'], { signal })
    const landed = landedUrl(result.json, result.stdout)
    if (!landed) {
      await this.runtime.run(sb, ['close'], { json: false }).catch(() => undefined)
      throw new Error('Browser URL could not be verified, so the page was closed.')
    }
    try {
      const url = await assertPublicAgentBrowserUrl(landed, this.runtime.lookup)
      this.lastUrl = url.toString()
    } catch (err) {
      await this.runtime.run(sb, ['close'], { json: false }).catch(() => undefined)
      throw err
    }
  }

  open(urlRaw: string): Promise<{ ok: true; url: string }> {
    const signal = this.signal
    return this.runExclusive(async () => {
      await this.rejectIfAborted()
      if (this.closed) throw new Error('Agent browser sandbox is closed.')
      const url = await assertPublicAgentBrowserUrl(urlRaw, this.runtime.lookup)
      await this.rejectIfAborted()
      const sb = await this.reserve()
      await this.runChecked(sb, ['open', url.toString()], { signal })
      await this.assertLandedPublic(sb, signal)
      return { ok: true as const, url: this.lastUrl || url.toString() }
    })
  }

  snapshot(): Promise<{ ok: true; snapshot: string }> {
    const signal = this.signal
    return this.runExclusive(async () => {
      await this.rejectIfAborted()
      this.requireEstablishedPublicPage()
      const sb = await this.reserve()
      await this.assertLandedPublic(sb, signal)
      const result = await this.runChecked(sb, ['snapshot', '-i', '-c'], {
        json: false,
        signal,
      })
      const text = String(result.stdout || '').trim().slice(0, SNAPSHOT_CAP)
      if (!text) throw new Error('Snapshot was empty.')
      return { ok: true as const, snapshot: text }
    })
  }

  click(refRaw: string): Promise<{ ok: true; ref: string; url: string }> {
    const signal = this.signal
    return this.runExclusive(async () => {
      await this.rejectIfAborted()
      const ref = parseSnapshotRef(refRaw, 'click')
      this.requireEstablishedPublicPage()
      const sb = await this.reserve()
      await this.assertLandedPublic(sb, signal)
      await this.runChecked(sb, ['click', ref], { signal })
      await this.assertLandedPublic(sb, signal)
      return { ok: true as const, ref, url: this.lastUrl }
    })
  }

  typeText(refRaw: string, textRaw: unknown): Promise<{ ok: true; ref: string; url: string }> {
    return this.editField('type', refRaw, textRaw)
  }

  fill(refRaw: string, textRaw: unknown): Promise<{ ok: true; ref: string; url: string }> {
    return this.editField('fill', refRaw, textRaw)
  }

  private editField(
    action: 'type' | 'fill',
    refRaw: string,
    textRaw: unknown,
  ): Promise<{ ok: true; ref: string; url: string }> {
    const signal = this.signal
    return this.runExclusive(async () => {
      await this.rejectIfAborted()
      const ref = parseSnapshotRef(refRaw, action)
      const text = parseBrowserText(textRaw, action)
      this.requireEstablishedPublicPage()
      const sb = await this.reserve()
      await this.assertLandedPublic(sb, signal)
      await this.runChecked(sb, [action, ref, text], { signal })
      await this.assertLandedPublic(sb, signal)
      return { ok: true as const, ref, url: this.lastUrl }
    })
  }

  scroll(
    directionRaw: unknown,
    pixelsRaw?: unknown,
  ): Promise<{ ok: true; direction: string; pixels: number; url: string }> {
    const signal = this.signal
    return this.runExclusive(async () => {
      await this.rejectIfAborted()
      const direction = parseScrollDirection(directionRaw)
      const pixels = parseScrollPixels(pixelsRaw)
      this.requireEstablishedPublicPage()
      const sb = await this.reserve()
      await this.assertLandedPublic(sb, signal)
      await this.runChecked(sb, ['scroll', direction, String(pixels)], { signal })
      await this.assertLandedPublic(sb, signal)
      return { ok: true as const, direction, pixels, url: this.lastUrl }
    })
  }

  screenshot(): Promise<{ bytes: Buffer; pageUrl: string }> {
    const signal = this.signal
    return this.runExclusive(async () => {
      await this.rejectIfAborted()
      this.requireEstablishedPublicPage()
      const sb = await this.reserve()
      await this.assertLandedPublic(sb, signal)
      const result = await this.runChecked(sb, ['screenshot'], { signal })
      await this.assertLandedPublic(sb, signal)
      const path = screenshotPath(result.json)
      if (!isSafeScreenshotPath(path)) {
        throw new Error('Screenshot did not return a safe file path.')
      }
      let encoded: Awaited<ReturnType<AgentBrowserSandboxHandle['runCommand']>>
      try {
        encoded = await sb.runCommand('base64', ['-w', '0', path], { signal })
      } catch (err) {
        if (isAbortError(err) || signal?.aborted || this.aborted) {
          this.aborted = true
          await this.closeInner()
          throw abortError()
        }
        throw err
      }
      await this.rejectIfAborted()
      if (encoded.exitCode && encoded.exitCode !== 0) {
        throw new Error('Screenshot read failed.')
      }
      const raw = (await encoded.stdout()).replace(/\s+/g, '')
      const bytes = Buffer.from(raw, 'base64')
      if (!bytes.length || bytes.length > SCREENSHOT_MAX_BYTES) {
        throw new Error('Screenshot was empty or too large.')
      }
      return { bytes, pageUrl: this.lastUrl }
    })
  }

  close(): Promise<void> {
    return this.runExclusive(() => this.closeInner(), { ignoreAbort: true })
  }

  private async closeInner(): Promise<void> {
    if (this.closed) return
    this.closed = true
    let sb = this.sandbox
    if (!sb && this.creating) {
      try {
        sb = await this.creating
      } catch {
        sb = null
      }
    }
    this.sandbox = null
    this.creating = null
    if (!sb) return
    try {
      await this.runtime.run(sb, ['close'], { json: false })
    } catch {
      /* browser may already be down */
    }
    try {
      await sb.stop()
    } catch {
      /* already stopped */
    }
  }
}

export function createAgentBrowserTurn(runtime: AgentBrowserRuntime = productionRuntime): AgentBrowserTurn {
  return new AgentBrowserTurn(runtime)
}

export async function executeAgentBrowserTool(
  name: string,
  args: Record<string, unknown>,
  ctx: {
    agentBrowser?: AgentBrowserTurn
    signal?: AbortSignal
    onImage?: (image: { url: string; prompt: string; id: string }) => void
  },
): Promise<string> {
  if (!ctx.agentBrowser) {
    return JSON.stringify({
      error: 'Agent browser is off. Enable the Agent browser plugin in Agent mode.',
      code: 'agent_browser_off',
    })
  }
  ctx.agentBrowser.bindSignal(ctx.signal)
  if (ctx.agentBrowser.isAborted()) {
    return JSON.stringify({ error: 'Aborted', code: 'aborted' })
  }
  try {
    if (name === 'agent_browser_open') {
      return JSON.stringify(await ctx.agentBrowser.open(String(args.url || '')))
    }
    if (name === 'agent_browser_snapshot') {
      return JSON.stringify(await ctx.agentBrowser.snapshot())
    }
    if (name === 'agent_browser_click') {
      return JSON.stringify(await ctx.agentBrowser.click(String(args.ref || '')))
    }
    if (name === 'agent_browser_type') {
      return JSON.stringify(await ctx.agentBrowser.typeText(String(args.ref || ''), args.text))
    }
    if (name === 'agent_browser_fill') {
      return JSON.stringify(await ctx.agentBrowser.fill(String(args.ref || ''), args.text))
    }
    if (name === 'agent_browser_scroll') {
      return JSON.stringify(await ctx.agentBrowser.scroll(args.direction, args.pixels))
    }
    if (name === 'agent_browser_screenshot') {
      const shot = await ctx.agentBrowser.screenshot()
      const hosted = hostChatImageBytes({
        bytes: shot.bytes,
        mime: 'image/png',
        prompt: (shot.pageUrl || 'Browser screenshot').replace(/[\[\]\r\n]/g, ' ').slice(0, 160),
      })
      ctx.onImage?.({ url: hosted.url, prompt: hosted.prompt, id: hosted.id })
      return JSON.stringify({
        ok: true,
        url: hosted.url,
        note: 'Screenshot is already shown in the thread. Describe it; do not paste image bytes.',
      })
    }
    return JSON.stringify({ error: `Unknown agent browser tool: ${name}` })
  } catch (err) {
    if (isAbortError(err)) return JSON.stringify({ error: 'Aborted', code: 'aborted' })
    return JSON.stringify({ error: clipError(err) })
  }
}

/**
 * Opt-in #/chat Agent browser.
 * One Vercel Sandbox per chat turn (open / snapshot / click / screenshot), then the VM stops.
 * Headless sandbox browser only — do not add hidden-browser flags or desktop control.
 * Private and local URLs are rejected before navigation.
 * Sandbox time is billed. On Vercel, Sandbox auth is OIDC. AGENT_BROWSER_SNAPSHOT_ID is optional.
 */
import dns from 'node:dns/promises'
import { hostChatImageBytes } from './deepseekChatImage.js'

export const AGENT_BROWSER_PLUGIN_ID = 'agent-browser'
export const AGENT_BROWSER_MAX_ACTIONS = 8
/** VM lifetime cap. The turn always calls stop(); this is the backstop if the process dies. */
export const AGENT_BROWSER_SANDBOX_TIMEOUT_MS = 180_000
const SNAPSHOT_CAP = 12_000
const SCREENSHOT_MAX_BYTES = 1_500_000
const BROWSER_SESSION = 'jyut'

export type AgentBrowserLookup = (hostname: string) => Promise<string>

export type AgentBrowserSandboxHandle = {
  runCommand(
    command: string,
    args: readonly string[],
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
    options?: { json?: boolean },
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
        'Accessibility snapshot of the current page (interactive, compact). Use the @eN refs with agent_browser_click. Prefer this over a screenshot.',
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

/** True for loopback, link-local, RFC1918, CGNAT, and other non-public addresses. */
export function isBlockedBrowserAddress(address: string): boolean {
  let ip = stripHost(address)
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip)
  if (mapped) ip = mapped[1]!
  if (ip === '::1' || ip === '::' || ip === '0.0.0.0') return true
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80') || ip.startsWith('ff')) {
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

function isBlockedBrowserHostname(hostname: string): boolean {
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
  let address = ''
  try {
    address = await lookup(url.hostname)
  } catch {
    throw new Error('DNS lookup failed.')
  }
  if (!address || isBlockedBrowserAddress(address)) {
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

async function lookupPublicAddress(hostname: string): Promise<string> {
  const looked = await dns.lookup(hostname)
  return looked.address
}

const productionRuntime: AgentBrowserRuntime = {
  lookup: lookupPublicAddress,
  async createSandbox() {
    const { createAgentBrowserSandbox } = await import('@agent-browser/sandbox/vercel')
    // Library reads AGENT_BROWSER_SNAPSHOT_ID and uses OIDC when Vercel token trio is absent.
    return createAgentBrowserSandbox({
      timeout: AGENT_BROWSER_SANDBOX_TIMEOUT_MS,
    })
  },
  async run(sandbox, args, options) {
    const { runAgentBrowserCommand } = await import('@agent-browser/sandbox/vercel')
    const result = await runAgentBrowserCommand(
      sandbox as Parameters<typeof runAgentBrowserCommand>[0],
      args,
      {
        json: options?.json !== false,
        session: BROWSER_SESSION,
      },
    )
    return { stdout: result.stdout, stderr: result.stderr, json: result.json }
  },
}

export class AgentBrowserTurn {
  private sandbox: AgentBrowserSandboxHandle | null = null
  private creating: Promise<AgentBrowserSandboxHandle> | null = null
  private closed = false
  private actions = 0
  private lastUrl = ''
  private gate: Promise<unknown> = Promise.resolve()

  constructor(private readonly runtime: AgentBrowserRuntime) {}

  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.gate.then(fn, fn)
    this.gate = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  private async ensure(): Promise<AgentBrowserSandboxHandle> {
    if (this.closed) throw new Error('Agent browser sandbox is closed.')
    if (this.sandbox) return this.sandbox
    if (!this.creating) {
      const pending = this.runtime.createSandbox()
      this.creating = pending.then((sb) => {
        if (!this.closed) this.sandbox = sb
        return sb
      })
    }
    const sb = await this.creating
    if (this.closed) throw new Error('Agent browser sandbox is closed.')
    return sb
  }

  private async reserve(): Promise<AgentBrowserSandboxHandle> {
    if (this.closed) throw new Error('Agent browser sandbox is closed.')
    if (this.actions >= AGENT_BROWSER_MAX_ACTIONS) {
      throw new Error(
        `Agent browser action cap (${AGENT_BROWSER_MAX_ACTIONS}) reached for this turn. Answer from what you have. Cheap lookups stay on deepseek_web_search and deepseek_read_url.`,
      )
    }
    this.actions += 1
    return this.ensure()
  }

  private async assertLandedPublic(sb: AgentBrowserSandboxHandle): Promise<void> {
    const result = await this.runtime.run(sb, ['get', 'url'])
    const landed = landedUrl(result.json, result.stdout)
    if (!landed) return
    try {
      const url = await assertPublicAgentBrowserUrl(landed, this.runtime.lookup)
      this.lastUrl = url.toString()
    } catch (err) {
      await this.runtime.run(sb, ['close'], { json: false }).catch(() => undefined)
      throw err
    }
  }

  open(urlRaw: string): Promise<{ ok: true; url: string }> {
    return this.runExclusive(async () => {
      if (this.closed) throw new Error('Agent browser sandbox is closed.')
      const url = await assertPublicAgentBrowserUrl(urlRaw, this.runtime.lookup)
      const sb = await this.reserve()
      await this.runtime.run(sb, ['open', url.toString()])
      await this.assertLandedPublic(sb)
      return { ok: true as const, url: this.lastUrl || url.toString() }
    })
  }

  snapshot(): Promise<{ ok: true; snapshot: string }> {
    return this.runExclusive(async () => {
      const sb = await this.reserve()
      const result = await this.runtime.run(sb, ['snapshot', '-i', '-c'], { json: false })
      const text = String(result.stdout || '').trim().slice(0, SNAPSHOT_CAP)
      if (!text) throw new Error('Snapshot was empty.')
      return { ok: true as const, snapshot: text }
    })
  }

  click(refRaw: string): Promise<{ ok: true; ref: string; url: string }> {
    return this.runExclusive(async () => {
      const ref = String(refRaw || '').trim()
      if (!/^@e\d{1,4}$/.test(ref)) {
        throw new Error('click ref must be a snapshot ref like @e3.')
      }
      const sb = await this.reserve()
      await this.runtime.run(sb, ['click', ref])
      await this.assertLandedPublic(sb)
      return { ok: true as const, ref, url: this.lastUrl }
    })
  }

  screenshot(): Promise<{ bytes: Buffer; pageUrl: string }> {
    return this.runExclusive(async () => {
      const sb = await this.reserve()
      const result = await this.runtime.run(sb, ['screenshot'])
      const path = screenshotPath(result.json)
      if (!isSafeScreenshotPath(path)) {
        throw new Error('Screenshot did not return a safe file path.')
      }
      const encoded = await sb.runCommand('base64', ['-w', '0', path])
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
    return this.runExclusive(() => this.closeInner())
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
  if (ctx.signal?.aborted) {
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
    return JSON.stringify({ error: clipError(err) })
  }
}

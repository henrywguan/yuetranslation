import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AGENT_BROWSER_MAX_ACTIONS,
  AGENT_BROWSER_PLUGIN_ID,
  AGENT_BROWSER_TOOLS,
  agentBrowserPluginRequested,
  assertPublicAgentBrowserUrl,
  createAgentBrowserTurn,
  isBlockedBrowserAddress,
  parsePublicAgentBrowserUrl,
  type AgentBrowserRuntime,
  type AgentBrowserSandboxHandle,
} from './deepseekChatAgentBrowser.js'
import { deepseekChatSupportsNativeWebTools } from './deepseekChat.js'
import { buildDeepseekChatToolList, DEEPSEEK_CHAT_WEB_TOOLS } from './deepseekChatHarness.js'
import { getGeneratedChatImage } from './deepseekChatImage.js'
import { buildPluginTools, listChatPlugins } from './deepseekChatMcp.js'
import {
  executeDeepseekChatTool,
  executeDeepseekChatToolWithTimeout,
  isMutatingChatTool,
} from './deepseekChatTools.js'

const here = path.dirname(fileURLToPath(import.meta.url))

assert.equal(agentBrowserPluginRequested(undefined), false)
assert.equal(agentBrowserPluginRequested([]), false)
assert.equal(agentBrowserPluginRequested(['image']), false)
assert.equal(agentBrowserPluginRequested(['agent-browser']), true)
assert.equal(AGENT_BROWSER_PLUGIN_ID, 'agent-browser')
assert.equal(AGENT_BROWSER_TOOLS.length, 7)
assert.deepEqual(
  AGENT_BROWSER_TOOLS.map((t) => t.function.name),
  [
    'agent_browser_open',
    'agent_browser_snapshot',
    'agent_browser_click',
    'agent_browser_type',
    'agent_browser_fill',
    'agent_browser_scroll',
    'agent_browser_screenshot',
  ],
)

const catalog = listChatPlugins()
const row = catalog.find((p) => p.id === 'agent-browser')
assert.ok(row, 'Agent browser is in the plugin catalog')
assert.equal(row?.kind, 'builtin')
assert.equal(row?.defaultEnabled, false, 'Browser plugin is default off')
assert.equal(row?.category, 'general')

const defaults = await buildPluginTools(undefined)
assert.ok(
  !defaults.some((t) => t.function.name.startsWith('agent_browser_')),
  'Default plugins do not declare browser tools',
)
const none = await buildPluginTools([])
assert.ok(!none.some((t) => t.function.name.startsWith('agent_browser_')))
const enabled = await buildPluginTools(['agent-browser'])
assert.equal(
  enabled.filter((t) => t.function.name.startsWith('agent_browser_')).length,
  7,
)

const withSearch = buildDeepseekChatToolList(true, enabled, false, false, false, 'agent')
assert.ok(DEEPSEEK_CHAT_WEB_TOOLS.some((t) => t.type === 'deepseek_web_search'))
assert.ok(DEEPSEEK_CHAT_WEB_TOOLS.some((t) => t.type === 'deepseek_read_url'))
assert.ok(
  withSearch.some(
    (t) => (t as { function?: { name?: string } }).function?.name === 'agent_browser_open',
  ),
)
if (deepseekChatSupportsNativeWebTools()) {
  assert.ok(
    withSearch.some((t) => (t as { type?: string }).type === 'deepseek_web_search'),
    'Cheap web search stays declared beside the browser plugin',
  )
  assert.ok(
    withSearch.some((t) => (t as { type?: string }).type === 'deepseek_read_url'),
  )
}
const ask = buildDeepseekChatToolList(true, enabled, false, false, false, 'ask')
assert.ok(
  !ask.some((t) =>
    String((t as { function?: { name?: string } }).function?.name || '').startsWith(
      'agent_browser_',
    ),
  ),
  'Ask mode strips browser tools',
)
assert.equal(isMutatingChatTool('agent_browser_click'), true)
assert.equal(isMutatingChatTool('agent_browser_open'), true)

for (const blocked of [
  'http://example.com',
  'https://localhost/admin',
  'https://127.0.0.1/',
  'https://10.1.2.3/secret',
  'https://192.168.0.5/',
  'https://172.16.0.1/',
  'https://169.254.169.254/',
  'https://[::1]/',
  'file:///etc/passwd',
  'https://user:pass@example.com/',
  'https://metadata.google.internal/',
  'https://printer.local/',
]) {
  assert.throws(() => parsePublicAgentBrowserUrl(blocked), Error, blocked)
}
assert.equal(isBlockedBrowserAddress('8.8.8.8'), false)
assert.equal(isBlockedBrowserAddress('::ffff:127.0.0.1'), true)
assert.equal(isBlockedBrowserAddress('fd00::1'), true)
assert.equal(isBlockedBrowserAddress('2606:4700:4700::1111'), false)
assert.equal(isBlockedBrowserAddress('fda.gov'), false, 'Hostname prefix is not an IPv6 address')
assert.equal(isBlockedBrowserAddress('fcc.gov'), false, 'Hostname prefix is not an IPv6 address')
for (const [address, label] of [
  ['::ffff:7f00:1', 'hex loopback'],
  ['::ffff:a00:1', 'hex RFC1918 10/8'],
  ['::ffff:c0a8:1', 'hex RFC1918 192.168/16'],
  ['::ffff:c0a8:10a', 'hex RFC1918 192.168.1.10'],
  ['::ffff:ac10:1', 'hex RFC1918 172.16/12'],
  ['::ffff:a9fe:a9fe', 'hex link-local'],
  ['::ffff:7f00:1%lo', 'hex loopback with zone'],
  ['::FFFF:A00:1', 'hex RFC1918 uppercase'],
  ['0:0:0:0:0:ffff:127.0.0.1', 'expanded dotted loopback'],
  ['0:0:0:0:0:ffff:10.0.0.1', 'expanded dotted RFC1918 10/8'],
  ['0:0:0:0:0:ffff:192.168.0.1', 'expanded dotted RFC1918 192.168/16'],
  ['0:0:0:0:0:ffff:172.16.0.1', 'expanded dotted RFC1918 172.16/12'],
  ['0:0:0:0:0:ffff:169.254.169.254', 'expanded dotted link-local'],
  ['0:0:0:0:0:ffff:7f00:1', 'expanded hex loopback'],
  ['0:0:0:0:0:ffff:a00:1', 'expanded hex RFC1918'],
  ['0:0:0:0:0:ffff:a9fe:a9fe', 'expanded hex link-local'],
  ['0000:0000:0000:0000:0000:ffff:0a00:0001', 'zero-padded hex RFC1918'],
  ['0000:0000:0000:0000:0000:ffff:7f00:0001', 'zero-padded hex loopback'],
  ['0000:0000:0000:0000:0000:ffff:a9fe:a9fe', 'zero-padded hex link-local'],
] as const) {
  assert.equal(isBlockedBrowserAddress(address), true, label)
}
for (const [address, label] of [
  ['::ffff:8.8.8.8', 'dotted public'],
  ['::ffff:808:808', 'hex public'],
  ['0:0:0:0:0:ffff:8.8.8.8', 'expanded dotted public'],
  ['0:0:0:0:0:ffff:808:808', 'expanded hex public'],
] as const) {
  assert.equal(isBlockedBrowserAddress(address), false, label)
}
assert.doesNotThrow(() => parsePublicAgentBrowserUrl('https://example.com/docs'))
assert.doesNotThrow(() => parsePublicAgentBrowserUrl('https://fda.gov/'))
assert.doesNotThrow(() => parsePublicAgentBrowserUrl('https://fcc.gov/news'))
assert.doesNotThrow(() => parsePublicAgentBrowserUrl('https://[::ffff:8.8.8.8]/'))
assert.doesNotThrow(() => parsePublicAgentBrowserUrl('https://[0:0:0:0:0:ffff:8.8.8.8]/'))
assert.throws(() => parsePublicAgentBrowserUrl('https://[fd00::1]/'), Error)
for (const blocked of [
  'https://[::ffff:127.0.0.1]/',
  'https://[::ffff:7f00:1]/',
  'https://[::ffff:10.0.0.1]/',
  'https://[::ffff:a00:1]/',
  'https://[::ffff:192.168.0.1]/',
  'https://[::ffff:c0a8:1]/',
  'https://[::ffff:172.16.0.1]/',
  'https://[::ffff:ac10:1]/',
  'https://[::ffff:169.254.169.254]/',
  'https://[::ffff:a9fe:a9fe]/',
  'https://[0:0:0:0:0:ffff:10.0.0.1]/',
  'https://[0:0:0:0:0:ffff:127.0.0.1]/',
  'https://[0:0:0:0:0:ffff:192.168.0.1]/',
  'https://[0:0:0:0:0:ffff:169.254.169.254]/',
  'https://[0000:0000:0000:0000:0000:ffff:0a00:0001]/',
  'https://[0000:0000:0000:0000:0000:ffff:7f00:0001]/',
]) {
  assert.throws(() => parsePublicAgentBrowserUrl(blocked), /private|local/i, blocked)
}
for (const address of [
  '::ffff:7f00:1',
  '::ffff:a00:1',
  '::ffff:c0a8:1',
  '::ffff:ac10:1',
  '::ffff:a9fe:a9fe',
  '0:0:0:0:0:ffff:10.0.0.1',
  '0:0:0:0:0:ffff:127.0.0.1',
  '0:0:0:0:0:ffff:192.168.0.1',
  '0:0:0:0:0:ffff:169.254.169.254',
  '0000:0000:0000:0000:0000:ffff:7f00:0001',
  '::ffff:7f00:1%lo',
]) {
  await assert.rejects(
    () => assertPublicAgentBrowserUrl('https://example.com/', async () => [address]),
    /private|local/i,
    address,
  )
}
await assert.rejects(
  () =>
    assertPublicAgentBrowserUrl('https://example.com/', async () => ['93.184.216.34', '::ffff:a00:1']),
  /private|local/i,
)
await assert.rejects(
  () =>
    assertPublicAgentBrowserUrl('https://[0:0:0:0:0:ffff:10.0.0.1]/', async () => {
      throw new Error('DNS should not run for a blocked mapped host')
    }),
  /private|local/i,
)
await assert.rejects(
  () =>
    assertPublicAgentBrowserUrl('https://[::ffff:7f00:1]/', async () => {
      throw new Error('DNS should not run for a blocked mapped host')
    }),
  /private|local/i,
)
const mappedPublicDns = await assertPublicAgentBrowserUrl('https://example.com/', async () => [
  '::ffff:8.8.8.8',
  '0:0:0:0:0:ffff:808:808',
])
assert.equal(mappedPublicDns.hostname, 'example.com')

type Fake = {
  runtime: AgentBrowserRuntime
  commands: string[][]
  creates: () => number
  stops: () => number
  redirectTo?: string
}

function installFake(opts?: { lookup?: AgentBrowserRuntime['lookup']; redirectTo?: string }): Fake {
  const commands: string[][] = []
  let creates = 0
  let stops = 0
  let pageUrl = ''
  const redirectTo = opts?.redirectTo
  const sandbox: AgentBrowserSandboxHandle = {
    async runCommand(command, args) {
      commands.push([command, ...args])
      if (command === 'base64') {
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
        return { exitCode: 0, stdout: async () => png.toString('base64'), stderr: async () => '' }
      }
      return { exitCode: 0, stdout: async () => '', stderr: async () => '' }
    },
    async stop() {
      stops += 1
    },
  }
  const runtime: AgentBrowserRuntime = {
    lookup: opts?.lookup ?? (async () => ['93.184.216.34']),
    async createSandbox() {
      creates += 1
      return sandbox
    },
    async run(_sb, args, options) {
      if (options?.signal?.aborted) {
        const err = new Error('Aborted')
        err.name = 'AbortError'
        throw err
      }
      commands.push(['agent-browser', ...args, options?.json === false ? 'json:off' : 'json:on'])
      const cmd = args[0]
      const arg = args[1]
      if (cmd === 'open') {
        pageUrl = redirectTo || String(arg || '')
        return { stdout: pageUrl, stderr: '', json: { data: { url: pageUrl } } }
      }
      if (cmd === 'get' && arg === 'url') {
        return { stdout: pageUrl, stderr: '', json: { data: { url: pageUrl } } }
      }
      if (cmd === 'snapshot') {
        return { stdout: '@e1 [link] "Example"', stderr: '', json: null }
      }
      if (cmd === 'click' || cmd === 'type' || cmd === 'fill' || cmd === 'scroll') {
        return { stdout: '', stderr: '', json: { ok: true } }
      }
      if (cmd === 'screenshot') {
        return { stdout: '', stderr: '', json: { data: { path: '/tmp/shot.png' } } }
      }
      if (cmd === 'close') {
        pageUrl = ''
        return { stdout: '', stderr: '', json: null }
      }
      return { stdout: '', stderr: '', json: null }
    },
  }
  return {
    runtime,
    commands,
    creates: () => creates,
    stops: () => stops,
  }
}

const off = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent' },
  ),
) as { code?: string }
assert.equal(off.code, 'agent_browser_off')

const rebind = installFake({ lookup: async () => ['10.0.0.8'] })
const rebindTurn = createAgentBrowserTurn(rebind.runtime)
const rebindResult = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: rebindTurn },
  ),
) as { error?: string }
assert.match(String(rebindResult.error), /private|local/i)
assert.equal(rebind.creates(), 0, 'Private DNS does not boot a sandbox')

const mixedDns = installFake({ lookup: async () => ['93.184.216.34', '10.0.0.8'] })
const mixedResult = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: createAgentBrowserTurn(mixedDns.runtime) },
  ),
) as { error?: string }
assert.match(String(mixedResult.error), /private|local/i)
assert.equal(mixedDns.creates(), 0, 'One private A record blocks the host')

const emptyDns = installFake({ lookup: async () => [] })
const emptyDnsResult = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: createAgentBrowserTurn(emptyDns.runtime) },
  ),
) as { error?: string }
assert.match(String(emptyDnsResult.error), /private|local/i)
assert.equal(emptyDns.creates(), 0, 'Empty DNS does not boot a sandbox')

const mappedOpen = installFake()
const mappedOpenResult = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://[::ffff:7f00:1]/' }),
    { chatMode: 'agent', agentBrowser: createAgentBrowserTurn(mappedOpen.runtime) },
  ),
) as { error?: string }
assert.match(String(mappedOpenResult.error), /private|local/i)
assert.equal(mappedOpen.creates(), 0, 'Hex-mapped loopback does not boot a sandbox')

const mappedDnsOpen = installFake({ lookup: async () => ['0:0:0:0:0:ffff:10.0.0.1'] })
const mappedDnsResult = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: createAgentBrowserTurn(mappedDnsOpen.runtime) },
  ),
) as { error?: string }
assert.match(String(mappedDnsResult.error), /private|local/i)
assert.equal(mappedDnsOpen.creates(), 0, 'Expanded mapped DNS does not boot a sandbox')

const flaky = installFake()
let boots = 0
const bootInner = flaky.runtime.createSandbox.bind(flaky.runtime)
flaky.runtime.createSandbox = async () => {
  boots += 1
  if (boots === 1) throw new Error('boot failed')
  return bootInner()
}
const flakyTurn = createAgentBrowserTurn(flaky.runtime)
const bootFail = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: flakyTurn },
  ),
) as { error?: string }
assert.match(String(bootFail.error), /boot failed/)
assert.equal(flaky.creates(), 0)
const bootOk = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: flakyTurn },
  ),
) as { ok?: boolean }
assert.equal(bootOk.ok, true, 'A failed boot does not poison the turn')
assert.equal(boots, 2)
assert.equal(flaky.creates(), 1)
await flakyTurn.close()

const askBlock = installFake()
const askResult = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'ask', agentBrowser: createAgentBrowserTurn(askBlock.runtime) },
  ),
) as { code?: string }
assert.equal(askResult.code, 'chat_mode_readonly')
assert.equal(askBlock.creates(), 0)

const badClick = installFake()
const badClickTurn = createAgentBrowserTurn(badClick.runtime)
const badClickResult = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_click',
    JSON.stringify({ ref: '#submit' }),
    { chatMode: 'agent', agentBrowser: badClickTurn },
  ),
) as { error?: string }
assert.match(String(badClickResult.error), /@e3/)
assert.equal(badClick.creates(), 0, 'Bad refs do not boot a sandbox')

for (const tool of ['agent_browser_snapshot', 'agent_browser_screenshot'] as const) {
  const idle = installFake()
  const idleResult = JSON.parse(
    await executeDeepseekChatTool(tool, '{}', {
      chatMode: 'agent',
      agentBrowser: createAgentBrowserTurn(idle.runtime),
    }),
  ) as { error?: string }
  assert.match(String(idleResult.error), /public page|agent_browser_open/i, tool)
  assert.equal(idle.creates(), 0, `${tool} does not boot without a public page`)
  assert.equal(idle.commands.length, 0, `${tool} does not run browser commands without a page`)
}
const idleClick = installFake()
const idleClickResult = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_click',
    JSON.stringify({ ref: '@e1' }),
    { chatMode: 'agent', agentBrowser: createAgentBrowserTurn(idleClick.runtime) },
  ),
) as { error?: string }
assert.match(String(idleClickResult.error), /public page|agent_browser_open/i)
assert.equal(idleClick.creates(), 0, 'click does not boot without a public page')
assert.equal(idleClick.commands.length, 0)

for (const [tool, payload] of [
  ['agent_browser_type', { ref: '#q', text: 'hi' }],
  ['agent_browser_fill', { ref: 'input', text: 'hi' }],
] as const) {
  const bad = installFake()
  const badResult = JSON.parse(
    await executeDeepseekChatTool(tool, JSON.stringify(payload), {
      chatMode: 'agent',
      agentBrowser: createAgentBrowserTurn(bad.runtime),
    }),
  ) as { error?: string }
  assert.match(String(badResult.error), /@e3/, tool)
  assert.equal(bad.creates(), 0, `${tool} rejects CSS selectors without booting`)
}

for (const tool of ['agent_browser_type', 'agent_browser_fill', 'agent_browser_scroll'] as const) {
  const idle = installFake()
  const idleResult = JSON.parse(
    await executeDeepseekChatTool(
      tool,
      JSON.stringify(tool === 'agent_browser_scroll' ? { direction: 'down' } : { ref: '@e1', text: 'hi' }),
      {
        chatMode: 'agent',
        agentBrowser: createAgentBrowserTurn(idle.runtime),
      },
    ),
  ) as { error?: string }
  assert.match(String(idleResult.error), /public page|agent_browser_open/i, tool)
  assert.equal(idle.creates(), 0, `${tool} does not boot without a public page`)
}

const live = installFake()
const turn = createAgentBrowserTurn(live.runtime)
const opened = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com/docs' }),
    { chatMode: 'agent', agentBrowser: turn },
  ),
) as { ok?: boolean; url?: string }
assert.equal(opened.ok, true)
assert.match(String(opened.url), /^https:\/\/example\.com/)

const snap = JSON.parse(
  await executeDeepseekChatTool('agent_browser_snapshot', '{}', {
    chatMode: 'agent',
    agentBrowser: turn,
  }),
) as { snapshot?: string }
assert.match(String(snap.snapshot), /@e1/)

const clicked = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_click',
    JSON.stringify({ ref: '@e1' }),
    { chatMode: 'agent', agentBrowser: turn },
  ),
) as { ok?: boolean }
assert.equal(clicked.ok, true)

const typed = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_type',
    JSON.stringify({ ref: '@e1', text: 'jyutping' }),
    { chatMode: 'agent', agentBrowser: turn },
  ),
) as { ok?: boolean }
assert.equal(typed.ok, true)
assert.ok(live.commands.some((c) => c[1] === 'type' && c[2] === '@e1' && c[3] === 'jyutping'))

const filled = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_fill',
    JSON.stringify({ ref: '@e1', text: 'hello' }),
    { chatMode: 'agent', agentBrowser: turn },
  ),
) as { ok?: boolean }
assert.equal(filled.ok, true)

const scrolled = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_scroll',
    JSON.stringify({ direction: 'down', pixels: 400 }),
    { chatMode: 'agent', agentBrowser: turn },
  ),
) as { ok?: boolean; pixels?: number }
assert.equal(scrolled.ok, true)
assert.equal(scrolled.pixels, 400)

const images: Array<{ url: string; id: string }> = []
const shot = JSON.parse(
  await executeDeepseekChatTool('agent_browser_screenshot', '{}', {
    chatMode: 'agent',
    agentBrowser: turn,
    onImage: (image) => images.push(image),
  }),
) as { ok?: boolean; url?: string; note?: string }
assert.equal(shot.ok, true)
assert.match(String(shot.url), /^\/api\/chat\/generated-images\/[0-9a-f-]{36}$/i)
assert.match(String(shot.note), /thread/)
assert.equal(images.length, 1)
assert.equal(images[0]?.url, shot.url)
assert.ok(getGeneratedChatImage(images[0]!.id)?.bytes?.length)
assert.doesNotMatch(JSON.stringify(shot), /iVBORw0KGgo|89504e47/i, 'Tool result omits image bytes')
assert.equal(live.creates(), 1, 'One sandbox for the whole turn')
await turn.close()
assert.equal(live.stops(), 1, 'Turn close stops the VM')
assert.ok(
  live.commands.some((c) => c[0] === 'agent-browser' && c[1] === 'close'),
  'Browser session is closed before the VM stops',
)
const after = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: turn },
  ),
) as { error?: string }
assert.match(String(after.error), /closed/i)
assert.equal(live.creates(), 1, 'A closed turn does not boot another VM')

const redirect = installFake({ redirectTo: 'http://127.0.0.1/secret' })
const redirectTurn = createAgentBrowserTurn(redirect.runtime)
const redirectResult = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: redirectTurn },
  ),
) as { error?: string }
assert.match(String(redirectResult.error), /https|private|local/i)
assert.equal(redirect.creates(), 1)
assert.ok(redirect.commands.some((c) => c[1] === 'close'), 'Private landing closes the browser')
await redirectTurn.close()
assert.equal(redirect.stops(), 1)

const mappedLand = installFake({ redirectTo: 'https://[0:0:0:0:0:ffff:169.254.169.254]/' })
const mappedLandTurn = createAgentBrowserTurn(mappedLand.runtime)
const mappedLandResult = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: mappedLandTurn },
  ),
) as { ok?: boolean; error?: string }
assert.notEqual(mappedLandResult.ok, true)
assert.match(String(mappedLandResult.error), /private|local/i)
assert.equal(mappedLand.creates(), 1, 'Navigation still uses the sandbox opened for the public URL')
assert.ok(mappedLand.commands.some((c) => c[1] === 'close'), 'Mapped link-local landing closes the browser')
const mappedLandSnap = JSON.parse(
  await executeDeepseekChatTool('agent_browser_snapshot', '{}', {
    chatMode: 'agent',
    agentBrowser: mappedLandTurn,
  }),
) as { snapshot?: string; error?: string }
assert.equal(mappedLandSnap.snapshot, undefined)
assert.match(String(mappedLandSnap.error), /public page|agent_browser_open/i)
assert.equal(mappedLand.creates(), 1, 'Snapshot after a blocked landing does not boot another VM')
await mappedLandTurn.close()

const unsafe = installFake()
const unsafeRuntime = unsafe.runtime
const originalRun = unsafeRuntime.run
unsafeRuntime.run = async (sb, args, options) => {
  if (args[0] === 'screenshot') {
    return { stdout: '', stderr: '', json: { data: { path: '/tmp/../etc/passwd' } } }
  }
  return originalRun(sb, args, options)
}
const unsafeTurn = createAgentBrowserTurn(unsafeRuntime)
const unsafeOpened = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com/docs' }),
    { chatMode: 'agent', agentBrowser: unsafeTurn },
  ),
) as { ok?: boolean }
assert.equal(unsafeOpened.ok, true)
const unsafeShot = JSON.parse(
  await executeDeepseekChatTool('agent_browser_screenshot', '{}', {
    chatMode: 'agent',
    agentBrowser: unsafeTurn,
  }),
) as { error?: string }
assert.match(String(unsafeShot.error), /safe file path/)
assert.ok(!unsafe.commands.some((c) => c[0] === 'base64'))
await unsafeTurn.close()

const capped = installFake()
const cappedTurn = createAgentBrowserTurn(capped.runtime)
const cappedOpen = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: cappedTurn },
  ),
) as { ok?: boolean }
assert.equal(cappedOpen.ok, true)
for (let i = 0; i < AGENT_BROWSER_MAX_ACTIONS - 1; i += 1) {
  const step = JSON.parse(
    await executeDeepseekChatTool('agent_browser_snapshot', '{}', {
      chatMode: 'agent',
      agentBrowser: cappedTurn,
    }),
  ) as { ok?: boolean; error?: string }
  assert.equal(step.ok, true, `snapshot ${i}`)
}
const overflow = JSON.parse(
  await executeDeepseekChatTool('agent_browser_snapshot', '{}', {
    chatMode: 'agent',
    agentBrowser: cappedTurn,
  }),
) as { error?: string }
assert.match(String(overflow.error), /action cap/)
assert.equal(capped.creates(), 1)
await cappedTurn.close()

const unverified = installFake()
const unverifiedRun = unverified.runtime.run
unverified.runtime.run = async (sb, args, options) => {
  if (args[0] === 'get' && args[1] === 'url') {
    return { stdout: '', stderr: '', json: {} }
  }
  return unverifiedRun(sb, args, options)
}
const unverifiedTurn = createAgentBrowserTurn(unverified.runtime)
const unverifiedResult = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: unverifiedTurn },
  ),
) as { ok?: boolean; error?: string }
assert.notEqual(unverifiedResult.ok, true)
assert.match(String(unverifiedResult.error), /could not be verified/)
assert.ok(
  unverified.commands.some((c) => c[1] === 'close'),
  'Missing landed URL closes the page',
)
await unverifiedTurn.close()

const drifted = installFake()
let urlReads = 0
const driftedRun = drifted.runtime.run
drifted.runtime.run = async (sb, args, options) => {
  if (args[0] === 'get' && args[1] === 'url') {
    urlReads += 1
    if (urlReads > 1) {
      return {
        stdout: 'http://127.0.0.1/secret',
        stderr: '',
        json: { data: { url: 'http://127.0.0.1/secret' } },
      }
    }
  }
  return driftedRun(sb, args, options)
}
const driftedTurn = createAgentBrowserTurn(drifted.runtime)
const driftedOpen = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: driftedTurn },
  ),
) as { ok?: boolean }
assert.equal(driftedOpen.ok, true)
const driftedSnap = JSON.parse(
  await executeDeepseekChatTool('agent_browser_snapshot', '{}', {
    chatMode: 'agent',
    agentBrowser: driftedTurn,
  }),
) as { snapshot?: string; error?: string }
assert.equal(driftedSnap.snapshot, undefined)
assert.match(String(driftedSnap.error), /private|local|https/i)
assert.ok(
  !drifted.commands.some((c) => c[1] === 'snapshot'),
  'Snapshot does not run once the page has left the public web',
)
await driftedTurn.close()

const rebinding = installFake()
let lookups = 0
rebinding.runtime.lookup = async () => {
  lookups += 1
  return lookups > 2 ? ['10.1.1.1'] : ['93.184.216.34']
}
const rebindingTurn = createAgentBrowserTurn(rebinding.runtime)
const rebindingOpen = JSON.parse(
  await executeDeepseekChatTool(
    'agent_browser_open',
    JSON.stringify({ url: 'https://example.com' }),
    { chatMode: 'agent', agentBrowser: rebindingTurn },
  ),
) as { ok?: boolean }
assert.equal(rebindingOpen.ok, true)
const rebindingShot = JSON.parse(
  await executeDeepseekChatTool('agent_browser_screenshot', '{}', {
    chatMode: 'agent',
    agentBrowser: rebindingTurn,
  }),
) as { ok?: boolean; error?: string }
assert.notEqual(rebindingShot.ok, true)
assert.match(String(rebindingShot.error), /private|local/i)
assert.ok(!rebinding.commands.some((c) => c[1] === 'screenshot'))
assert.ok(!rebinding.commands.some((c) => c[0] === 'base64'))
await rebindingTurn.close()

const hanging = installFake()
const hangingRun = hanging.runtime.run
let markOpenStarted: () => void = () => undefined
const openStarted = new Promise<void>((resolve) => {
  markOpenStarted = resolve
})
hanging.runtime.run = async (sb, args, options) => {
  if (args[0] === 'open') {
    markOpenStarted()
    await new Promise<void>((_resolve, reject) => {
      const fail = () => {
        const err = new Error('Aborted')
        err.name = 'AbortError'
        reject(err)
      }
      if (options?.signal?.aborted) {
        fail()
        return
      }
      options?.signal?.addEventListener('abort', fail, { once: true })
    })
  }
  return hangingRun(sb, args, options)
}
const hangingTurn = createAgentBrowserTurn(hanging.runtime)
const hangOpen = executeDeepseekChatToolWithTimeout(
  'agent_browser_open',
  JSON.stringify({ url: 'https://example.com' }),
  { chatMode: 'agent', agentBrowser: hangingTurn },
  400,
)
const hangSnap = executeDeepseekChatTool('agent_browser_snapshot', '{}', {
  chatMode: 'agent',
  agentBrowser: hangingTurn,
})
const keepAlive = setInterval(() => undefined, 50)
let hangOpenRaw = ''
let hangSnapRaw = ''
try {
  const raced = await Promise.race([
    (async () => {
      await openStarted
      return Promise.all([hangOpen, hangSnap])
    })(),
    new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error('browser abort smoke hung')), 2000)
    }),
  ])
  hangOpenRaw = raced[0]
  hangSnapRaw = raced[1]
} finally {
  clearInterval(keepAlive)
}
const hangOpenResult = JSON.parse(hangOpenRaw) as { code?: string }
const hangSnapResult = JSON.parse(hangSnapRaw) as { code?: string; snapshot?: string }
assert.equal(hangOpenResult.code, 'tool_timeout')
assert.equal(hangSnapResult.code, 'aborted')
assert.equal(hangSnapResult.snapshot, undefined)
assert.ok(!hanging.commands.some((c) => c[1] === 'snapshot'))
assert.ok(!hanging.commands.some((c) => c[1] === 'open'), 'Aborted open does not finish navigating')
assert.equal(hanging.stops(), hanging.creates())
assert.equal(hanging.creates(), 1)
await hangingTurn.close()
assert.equal(hanging.stops(), 1)

const src = readFileSync(path.join(here, 'deepseekChatAgentBrowser.ts'), 'utf8')
assert.doesNotMatch(src, /--stealth|obscura|computer-use|computer_use|--cdp/i)
assert.match(src, /createAgentBrowserSandbox/)
assert.match(src, /buildAgentBrowserArgv/)
assert.match(src, /all:\s*true/)
assert.match(src, /this\.creating = null/)
assert.match(src, /@agent-browser\/sandbox\/vercel/)
assert.match(src, /AGENT_BROWSER_SNAPSHOT_ID/)
assert.match(src, /sandbox\.stop|sb\.stop/)

const harnessSrc = readFileSync(path.join(here, 'deepseekChatHarness.ts'), 'utf8')
assert.match(harnessSrc, /agentBrowser\?\.close\(\)/, 'Harness stops the browser VM when the turn ends')
assert.match(harnessSrc, /agentBrowserPluginRequested/)
assert.match(harnessSrc, /deepseek_web_search/)

const envExample = readFileSync(path.resolve(here, '../.env.example'), 'utf8')
assert.match(envExample, /AGENT_BROWSER_SNAPSHOT_ID/)
assert.match(envExample, /OIDC/)
assert.match(envExample, /billed/)

console.log('deepseekChatAgentBrowser.smoke: ok')

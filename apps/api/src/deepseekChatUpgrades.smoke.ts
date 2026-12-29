import assert from 'node:assert/strict'
import OpenAI from 'openai'
import { env } from './env.js'
import {
  DeepseekChatBodySchema,
  recentDeepseekChatMessages,
  shouldGenerateChatTitle,
  type DeepseekChatMessage,
} from './deepseekChat.js'
import { resolveServerChatFilePurpose } from './deepseekChatFiles.js'
import {
  formatLatestReminder,
  streamDeepseekChatHarness,
  type DeepseekChatHarnessEvent,
  type DeepseekChatHarnessOptions,
} from './deepseekChatHarness.js'
import {
  createImageSearchTurn,
  parseImageSearchResults,
  runImageSearch,
  type ImageSearchStep,
} from './deepseekChatImageSearch.js'
import { formatOcrPages, stripOcrLayoutMarkers } from './deepseekChatOcr.js'
import { buildDeepseekChatSystem } from './deepseekChatPrompt.js'
import { executeDeepseekChatTool } from './deepseekChatTools.js'
import { fixWavHeaderSizes } from './deepseekChatVoice.js'

// Offline: every upstream call below is mocked.
Object.assign(env, {
  openaiApiKey: 'smoke-key',
  openaiBaseUrl: 'https://api.deepseek.com',
  openaiModel: 'deepseek-flash',
  chatModel: 'deepseek-flash',
})

const wav = Buffer.alloc(144, 0xff)
wav.write('RIFF', 0, 'ascii')
wav.write('data', 36, 'ascii')
assert.equal(fixWavHeaderSizes(wav).readUInt32LE(40), 100)

const now = new Date('2026-12-28T20:30:00Z') // Monday
const remind = (o: { primaryLang?: string; locale?: string }) =>
  formatLatestReminder({ now, timeZone: 'UTC', ...o })?.content ?? null
assert.equal(remind({ primaryLang: 'es' }), '2026-12-28,Lunes,UTC,Web,español')
assert.equal(remind({ primaryLang: 'eses' }), remind({ primaryLang: 'es' }))
assert.match(remind({ primaryLang: 'cmn' })!, /,星期一,UTC,Web,中文$/)
assert.match(remind({ primaryLang: 'sichuan' })!, /,中文$/)
assert.match(remind({ locale: 'zh-TW' })!, /,中文繁體$/)
assert.match(remind({ locale: 'zh-Hant-HK' })!, /,中文香港$/)
assert.match(remind({ locale: 'fil-PH' })!, /,Filipino$/)
assert.match(remind({})!, /,Monday,UTC,Web,English$/)
assert.equal(remind({ primaryLang: 'cy', locale: 'en-US' }), null, 'unsupported primary omits marker')
assert.equal(remind({ primaryLang: 'constructor' }), null)
assert.equal(remind({ locale: '!!' }), null)

// Chunked trimming
const history = (n: number): DeepseekChatMessage[] =>
  Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }))
assert.equal(recentDeepseekChatMessages(history(24)).length, 24)
for (let n = 25; n <= 70; n += 1) {
  const kept = recentDeepseekChatMessages(history(n))
  assert.ok(kept.length <= 24 && kept.length >= 17)
  assert.equal(kept.at(-1)!.content, `m${n - 1}`)
  const offset = Math.max(0, n - 48)
  assert.deepEqual(recentDeepseekChatMessages(history(n).slice(offset), 24, offset), kept)
}
assert.equal(recentDeepseekChatMessages(history(27))[0]!.content, 'm8')
assert.equal(recentDeepseekChatMessages(history(31))[0]!.content, 'm8')

assert.ok(shouldGenerateChatTitle(history(1)))
assert.ok(!shouldGenerateChatTitle(history(3)))
assert.ok(!shouldGenerateChatTitle(history(1), { generateTitle: false }))
assert.ok(
  DeepseekChatBodySchema.safeParse({
    messages: [{ role: 'user', content: 'hi', createdAt: now.getTime() }],
    generateTitle: false,
    historyOffset: 4,
  }).success,
)

// Prompt
const at = (iso: string) =>
  buildDeepseekChatSystem({ now: new Date(iso), timeZone: 'UTC', clockOnLatestTurn: true })
assert.equal(at('2026-12-28T08:00:00Z'), at('2026-12-28T19:45:12Z'), 'system prompt stable within a day')
const proPrompt = buildDeepseekChatSystem({
  now,
  chatModelId: 'deepseek-v4-pro',
  searchEnabled: true,
  imageSearchEnabled: true,
})
assert.match(proPrompt, /unavailable on Pro/)
assert.doesNotMatch(proPrompt, /deepseek_web_search|search_images/)
assert.doesNotMatch(
  buildDeepseekChatSystem({ now, chatMode: 'ask', imageSearchEnabled: true }),
  /generate_image/,
)

// Harness request shape
type Body = {
  model: string
  title?: unknown
  safety_check?: unknown
  messages: Array<{ role: string; content: string }>
  tools: Array<{ type: string; function?: { name: string } }>
}
const requests: Body[] = []
let replies: unknown[][] = []
const proto = Object.getPrototypeOf(new OpenAI({ apiKey: 'x' }).chat.completions)
proto.create = async (body: Body) => {
  requests.push(structuredClone(body))
  const chunks = replies.shift() || [
    { choices: [{ delta: { content: 'Done.' } }] },
    { choices: [{ delta: body.title ? { title: 'A title' } : {}, finish_reason: 'stop' }] },
  ]
  return (async function* () {
    yield* chunks
  })()
}
const run = async (messages: DeepseekChatMessage[], o: Partial<DeepseekChatHarnessOptions> = {}) => {
  requests.length = 0
  const events: DeepseekChatHarnessEvent[] = []
  for await (const e of streamDeepseekChatHarness(messages, {
    prompt: { now, timeZone: 'UTC', primaryLang: 'yue' },
    plugins: [],
    thinkingEnabled: false,
    ...o,
  })) {
    events.push(e)
  }
  return { events, body: requests[0]!, all: [...requests] }
}
const hasTool = (b: Body, name: string) => b.tools.some((t) => t.type === name || t.function?.name === name)

// Continue: prefix completion cannot carry tools.
for (const chatMode of ['agent', 'ask', 'plan'] as const) {
  const normal = await run(
    [...history(2), { role: 'user', content: 'continue' }],
    { chatMode, harnessEnabled: true },
  )
  assert.ok(hasTool(normal.body, 'get_now'), `normal ${chatMode} turn keeps tools`)
  assert.doesNotMatch(normal.body.messages[0]!.content, /No tools are available/)
  const c = await run(history(2), {
    continueReply: true,
    chatMode,
    harnessEnabled: true,
    searchEnabled: true,
    sandboxSessionId: 'sb',
    projectId: 'p',
    userId: 'u',
    prompt: { now, inboxRole: 'overseer' },
  })
  assert.equal(c.body.tools, undefined)
  assert.doesNotMatch(c.body.messages[0]!.content, /get_chat_model|get_weather|workspace_|search tools/)
  assert.equal((c.body.messages.at(-1) as { prefix?: boolean }).prefix, true)
  assert.deepEqual(c.events, [{ kind: 'delta', text: 'Done.' }])
}
replies = [[{ choices: [{ delta: {}, finish_reason: 'stop' }] }]]
const doneContinue = await run(
  [{ role: 'user', content: 'Build a website so I can view it' }, { role: 'assistant', content: 'All set.' }],
  { continueReply: true, harnessEnabled: true },
)
assert.equal(doneContinue.all.length, 1)
assert.deepEqual(doneContinue.events, [])

const first = await run(history(1), { imageSearchEnabled: true })
assert.deepEqual(first.body.title, { enabled: true })
assert.equal(first.body.safety_check, undefined)
assert.ok(hasTool(first.body, 'search_images'))
assert.equal(first.body.messages[1]!.role, 'latest_reminder')
assert.match(first.body.messages[2]!.content, /<app-clock>20:30 local/)
assert.doesNotMatch(first.body.messages[0]!.content, /20:30/)
assert.ok(first.events.some((e) => e.kind === 'title'))

const earlier = history(3)
earlier[0]!.createdAt = Date.parse('2026-12-27T10:00:00Z')
const second = await run(earlier)
assert.equal(second.body.title, undefined)
assert.ok(!hasTool(second.body, 'search_images'))
assert.deepEqual(
  second.body.messages.map((m) => m.role),
  ['system', 'latest_reminder', 'user', 'assistant', 'latest_reminder', 'user'],
)
assert.match(second.body.messages[1]!.content, /^2026-12-27,星期日/)
assert.equal(second.body.messages[2]!.content, 'm0')
assert.equal((await run(history(1), { generateTitle: false })).body.title, undefined)
assert.equal(
  (await run(history(30), { historyOffset: 18 })).body.messages[1]!.content.startsWith('m'),
  true,
)

const pro = await run(history(1), { chatModelId: 'deepseek-v4-pro', searchEnabled: true, imageSearchEnabled: true })
assert.equal(pro.body.title, undefined)
assert.ok(!pro.body.messages.some((m) => m.role === 'latest_reminder'))
assert.ok(!hasTool(pro.body, 'deepseek_web_search') && !hasTool(pro.body, 'search_images'))
assert.ok(hasTool(pro.body, 'fetch_url'))

// Image search
const apiBody = {
  results: [
    {
      title: 'Bun',
      url: 'https://www.example.com/bun',
      site_name: null,
      image: { originurl: 'https://o.example/a.jpg', image_alt: '', url: 'https://t.example/full', thumbnail_url: 'https://t.example/thumb' },
    },
    { url: 'https://example.com/x', image: { originurl: 'https://o.example/b.jpg', url: 'https://t.example/f2', thumbnail_url: null } },
    { url: 'javascript:alert(1)', image: { thumbnail_url: 'https://t.example/c' } },
  ],
}
assert.deepEqual(parseImageSearchResults(apiBody), [
  { imageUrl: 'https://t.example/thumb', url: 'https://www.example.com/bun', siteName: 'example.com', title: 'Bun' },
])
const steps: ImageSearchStep[] = []
const sent: Array<Record<string, unknown>> = []
const turn = createImageSearchTurn((s) => steps.push(s))
const mock = (status: number, payload: unknown) =>
  (async (_u: unknown, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify(payload), { status })
  }) as typeof fetch
const ok = await runImageSearch('bun', turn, { fetchImpl: mock(200, apiBody), now: 0 })
assert.doesNotMatch(ok, /https?:/, 'model never receives image links')
assert.deepEqual(Object.keys(sent[0]!).sort(), ['count', 'query', 'type'])
assert.equal(steps[0]!.expiresAt, 7 * 86_400_000)
const refused = await runImageSearch('x', turn, {
  fetchImpl: mock(400, { error: { message: 'Content Exists Risk' } }),
  now: 0,
})
assert.match(refused, /No image results/)
assert.doesNotMatch(refused, /risk/i)
assert.equal(steps[1]!.images, undefined)
assert.match(await runImageSearch('again', turn, { fetchImpl: mock(200, apiBody) }), /limited to 2/)
assert.equal(sent.length, 2)
assert.match(await executeDeepseekChatTool('search_images', '{"query":"bun"}', {}), /not available/)

globalThis.fetch = mock(200, apiBody)
const call = (i: number) => ({ index: i, id: `c${i}`, function: { name: 'search_images', arguments: '{"query":"bun"}' } })
replies = [[{ choices: [{ delta: { title: 'Early', tool_calls: [call(0), call(1), call(2)] }, finish_reason: 'tool_calls' }] }]]
const searched = await run(history(1), { imageSearchEnabled: true, chatMode: 'ask' })
assert.equal(searched.events.filter((e) => e.kind === 'search_step').length, 2)
assert.equal(searched.events.filter((e) => e.kind === 'title').length, 1)
assert.equal(searched.all[1]!.title, undefined, 'stop asking once titled')

// Files + OCR
for (const f of ['a.txt', 'a.MD', 'a.csv', 'a.json', 'a.ts', 'a.py', 'a.xlsx', 'a.xls', 'a.epub', 'a.mobi']) {
  assert.equal(resolveServerChatFilePurpose(f, undefined, 'rich_layout_recognition'), 'user_data', f)
}
assert.equal(resolveServerChatFilePurpose('blob', 'text/plain', 'text_recognition'), 'user_data')
assert.equal(resolveServerChatFilePurpose('a.pdf', 'application/pdf', 'rich_layout_recognition'), 'rich_layout_recognition')
assert.equal(resolveServerChatFilePurpose('a.docx', undefined, 'text_recognition'), 'text_recognition')
assert.equal(resolveServerChatFilePurpose('a.png', 'image/png', 'user_data'), 'user_data')

const ocr =
  '<｜ref｜>title<｜/ref｜><｜box｜>[[50,43,252,94]]<｜/box｜> 點心紙\n<｜ref｜>list<｜/ref｜><｜box｜>[[50,118,370,813]]<｜/box｜>\n<｜ref｜>text<｜/ref｜><｜box｜>[[50, 118, 310, 172]]<｜/box｜> □ 蝦餃'
assert.equal(stripOcrLayoutMarkers(ocr), '點心紙\n\n□ 蝦餃')
assert.equal(stripOcrLayoutMarkers(ocr + '\n<｜ref｜>text<｜/ref｜><｜box｜>[[1,2'), '點心紙\n\n□ 蝦餃')
assert.equal(stripOcrLayoutMarkers('a [[1,2]]\n  b'), 'a [[1,2]]\n  b')
assert.equal(formatOcrPages([{ index: 0, text: '<｜ref｜>image<｜/ref｜><｜box｜>[[0,0,9,9]]<｜/box｜>' }]), '')

console.log('deepseekChatUpgrades.smoke: ok')
process.exit(0)

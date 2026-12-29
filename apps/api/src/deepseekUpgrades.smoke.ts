/** Offline checks for translation output budgets, vision thinking, and the admin DeepSeek balance. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type OpenAI from 'openai'
import type { Response as ExpressResponse } from 'express'
import { env } from './env.js'
import type { AuthedRequest } from './auth.js'
import {
  MAX_BREAKDOWN_TOKENS,
  MAX_TRANSLATE_RETRY_TOKENS,
  MAX_TRANSLATE_TOKENS,
  alternativeCap,
  createRewriteCompletion,
  createTranslateCompletion,
  limitAlternativesPrompt,
  looksLikeJsonPayload,
  recoverTranslatePayload,
  scaledBreakdownMaxTokens,
  scaledTranslateMaxTokens,
  sourceUnits,
} from './translateBudget.js'
import { visionChatExtras } from './visionLlmOcr.js'
import { fetchDeepSeekBalance, parseDeepSeekBalance } from './deepseekBalance.js'

type Reply = { content: string; finish?: 'stop' | 'length' }
type Sent = { max_tokens: number; messages: { role: string; content: string }[]; thinking?: unknown }

const completion = (r: Reply) => ({
  id: 'smoke',
  object: 'chat.completion',
  created: 0,
  model: 'smoke',
  choices: [{ index: 0, finish_reason: r.finish || 'stop', message: { role: 'assistant', content: r.content } }],
})

function fakeClient(replies: (Reply | Error)[]) {
  const sent: Sent[] = []
  const client = {
    chat: {
      completions: {
        create: async (p: Sent) => {
          sent.push(p)
          const r = replies[Math.min(sent.length - 1, replies.length - 1)]!
          if (r instanceof Error) throw r
          return completion(r)
        },
      },
    },
  } as unknown as OpenAI
  return { client, sent }
}

const SHORT = 'where is the nearest bakery'
const MEDIUM = 'We walk along the harbour every evening after dinner. '.repeat(12).trim()
const LONG = 'We walk along the harbour every evening after dinner. '.repeat(37).trim()
const ALT_SYSTEM = [
  'You are an interpreter. ' + 'Boilerplate instructions. '.repeat(100),
  '{"primary":"<best>","alternatives":["<other>", "..."],"definition":"<gloss>"}',
  'Prefer 2–3 natural English variants. No markdown. Never echo the Arabic.',
].join('\n')

const params = (source: string, system = ALT_SYSTEM) => ({
  model: 'smoke',
  max_tokens: 400,
  messages: [
    { role: 'system' as const, content: system },
    { role: 'user' as const, content: source },
  ],
  ...({ thinking: { type: 'disabled' } } as Record<string, unknown>),
})

async function run(source: string, replies: (Reply | Error)[], system = ALT_SYSTEM) {
  const { client, sent } = fakeClient(replies)
  const out = await createTranslateCompletion(client, source, params(source, system))
  return { sent, content: out.choices[0]?.message?.content || '' }
}

const good = JSON.stringify({ primary: 'one', alternatives: ['two', 'three', 'four'], definition: 'd' })

// --- Budget ---
assert.equal(sourceUnits('abc'), 3)
assert.equal(sourceUnits('你好'), 6)
assert.equal(scaledTranslateMaxTokens(400, SHORT), 400)
assert.equal(scaledTranslateMaxTokens(240, '我哋去街市', { alternatives: false }), 240)
assert.ok(scaledTranslateMaxTokens(400, MEDIUM) > 400)
assert.ok(scaledTranslateMaxTokens(400, LONG) > scaledTranslateMaxTokens(400, MEDIUM))
assert.equal(scaledTranslateMaxTokens(400, '字'.repeat(2000)), MAX_TRANSLATE_TOKENS)
assert.equal(alternativeCap(sourceUnits(SHORT)), null)
assert.equal(alternativeCap(500), null)
assert.ok(scaledTranslateMaxTokens(400, 'a'.repeat(480)) >= 2000, 'full alternatives get room')
assert.equal(alternativeCap(sourceUnits(MEDIUM)), 1)
assert.equal(alternativeCap(sourceUnits(LONG)), 0)
assert.equal(scaledBreakdownMaxTokens(600, '你好嗎'), 600)
assert.ok(scaledBreakdownMaxTokens(600, '字'.repeat(60)) > 600)
assert.equal(scaledBreakdownMaxTokens(600, '字'.repeat(500)), MAX_BREAKDOWN_TOKENS)

const limited = limitAlternativesPrompt(ALT_SYSTEM, 0)
assert.ok(limited.includes('"alternatives":[]') && !limited.includes('2–3'))
assert.ok(limited.includes('Never echo the Arabic.'))

{
  const r = await run(SHORT, [{ content: good }])
  assert.deepEqual(r.sent, [params(SHORT)], 'short input is sent unchanged despite a long prompt')
  assert.equal(r.content, good)
}
{
  const r = await run(MEDIUM, [{ content: good }])
  assert.ok(r.sent[0]!.max_tokens > 400)
  assert.deepEqual(JSON.parse(r.content).alternatives, ['two'])
  assert.equal(r.sent[0]!.messages[1]!.content, MEDIUM)
}
{
  const r = await run(LONG, [{ content: good }])
  assert.deepEqual(JSON.parse(r.content).alternatives, [])
}

// --- Retry ---
{
  const r = await run(SHORT, [{ content: '' }, { content: good }])
  assert.equal(r.sent.length, 2)
  assert.equal(r.content, good)
  assert.deepEqual(r.sent[1]!.thinking, { type: 'disabled' })
}
{
  const r = await run(SHORT, [{ content: '  ' }])
  assert.equal(r.sent.length, 2, 'retries only once')
  assert.equal(r.content, '')
}
{
  const r = await run(MEDIUM, [{ content: '{"primary":"cut o', finish: 'length' }, { content: good }])
  assert.equal(r.sent.length, 2)
  assert.ok(r.sent[1]!.max_tokens > r.sent[0]!.max_tokens)
  assert.deepEqual(JSON.parse(r.content).alternatives, [])
}
{
  const { client, sent } = fakeClient([{ content: '{"primary":"cut o', finish: 'length' }])
  await assert.rejects(createTranslateCompletion(client, '字'.repeat(2000), params('x')), /cut off/)
  assert.equal(sent.length, 2)
  assert.equal(sent[1]!.max_tokens, MAX_TRANSLATE_RETRY_TOKENS)
}
{
  const cut: Reply = { content: '{"primary":"whole \\"line\\".","alternatives":["half', finish: 'length' }
  for (const second of [cut, new Error('boom')]) {
    const r = await run(LONG, [cut, second])
    assert.equal(JSON.parse(r.content).primary, 'whole "line".')
  }
}
{
  const { client, sent } = fakeClient([{ content: '我哋', finish: 'length' }])
  const out = await createRewriteCompletion(client, '字'.repeat(100), params('', 'Rewrite.'))
  assert.equal(sent.length, 2)
  assert.equal(out.choices[0]!.message.content, '', 'a cut-off rewrite never replaces the draft')
}

// --- Salvage ---
assert.ok(looksLikeJsonPayload('{"prim'))
assert.ok(looksLikeJsonPayload('Here you go: {"translation":"x"'))
assert.ok(!looksLikeJsonPayload('Hello there'))
assert.equal(recoverTranslatePayload('{"primary":"abc'), null)
assert.equal(recoverTranslatePayload('{"primary":"he said "hi" twice"}'), null)
assert.equal((await run(SHORT, [{ content: '{"translation":"a\nb"}' }])).content, '{"translation":"a\\nb"}')
assert.equal((await run(SHORT, [{ content: '```json\n' + good + '\n```' }])).content, good)
assert.equal((await run(SHORT, [{ content: 'plain prose' }])).content, 'plain prose')
assert.equal((await run(SHORT, [{ content: '{"primary": oops' }])).content, '')

// --- Every language goes through the wrapper ---
const srcDir = path.dirname(fileURLToPath(import.meta.url))
let wrapped = 0
for (const file of [...fs.readdirSync(srcDir), 'canto/postProcess.ts']) {
  if (!file.endsWith('.ts') || file.includes('.smoke.') || file === 'translateBudget.ts') continue
  const src = fs.readFileSync(path.join(srcDir, file), 'utf8')
  const uses = /from '\.\.?\/translateBudget\.js'/.test(src)
  const inScope = (/^translate/.test(file) && file !== 'translateCamera.ts') || file === 'canto/postProcess.ts'
  if (inScope) {
    assert.ok(!src.includes('chat.completions.create'), `${file} bypasses the budget wrapper`)
    wrapped += src.match(/create(?:Translate|Rewrite)Completion\(client/g)?.length || 0
  } else {
    assert.equal(uses, file === 'breakdown.ts', `${file}: unexpected budget usage`)
  }
}
assert.ok(wrapped >= 100)

let reply: Reply = { content: good }
let seen: Sent[] = []
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    seen.push(JSON.parse(body) as Sent)
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(completion(reply)))
  })
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
env.supabaseUrl = ''
env.openaiApiKey = 'smoke-key'
env.openaiBaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
env.openaiModel = 'deepseek-flash'

const { translate } = await import('./translate.js')
const { breakdown } = await import('./breakdown.js')
const translateSrc = fs.readFileSync(path.join(srcDir, 'translate.ts'), 'utf8')
const langs = [...(translateSrc.match(/const LangZ = z\.enum\(\[(.*)\]\)/)?.[1] || '').matchAll(/'([^']+)'/g)]
  .map((m) => m[1]!)
  .filter((l) => l !== 'en')
assert.ok(langs.length > 80)

const CJK = new Set(['yue', 'cmn', 'wuu', 'sichuan', 'hak', 'teo', 'nan'])
for (const lang of langs) {
  const cjk = CJK.has(lang)
  const mediumIn = cjk ? '我哋今晚一齊去海邊散步。'.repeat(18) : MEDIUM
  for (const [from, to, text] of [['en', lang, MEDIUM], [lang, 'en', mediumIn]] as const) {
    seen = []
    await translate({ from, to, text, includeAlternatives: true })
    assert.ok(seen.length > 0, `${from}->${to} made no call`)
    const first = seen[0]!
    assert.ok(first.max_tokens > 450, `${from}->${to} limit was not scaled`)
    assert.deepEqual(first.thinking, { type: 'disabled' })
    assert.match(first.messages[0]!.content, /at most ONE alternative/, `${from}->${to}`)
    assert.doesNotMatch(first.messages[0]!.content, /[Pp]refer 2–3/, `${from}->${to}`)
  }
}

for (const [from, to] of [['en', 'yue'], ['yue', 'en'], ['en', 'es'], ['en', 'ceb']]) {
  for (const includeAlternatives of [true, false]) {
    reply = { content: '{"primary": nope' }
    const bad = await translate({ from, to, text: MEDIUM, includeAlternatives })
    assert.ok(!bad.text.includes('primary'), `${from}->${to} leaked JSON`)
  }
}
seen = []
reply = { content: '{}' }
await breakdown({ text: '我今日去咗街市買餸'.repeat(6), lang: 'yue' })
assert.ok(seen[0]!.max_tokens > 600)
server.closeAllConnections()
server.close()

// --- Vision ---
assert.deepEqual(visionChatExtras('https://api.deepseek.com/v1'), { thinking: { type: 'disabled' } })
for (const url of ['', 'https://api.openai.com/v1', 'https://openrouter.ai/api/v1', 'https://api.deepseek.com.evil.test']) {
  assert.deepEqual(visionChatExtras(url), {})
}

// --- Balance ---
const info = (currency: string, total: string) => ({
  currency,
  total_balance: total,
  granted_balance: '0.00',
  topped_up_balance: total,
})
const isLow = (available: boolean, ...infos: ReturnType<typeof info>[]) => {
  const b = parseDeepSeekBalance({ is_available: available, balance_infos: infos }, 5)
  assert.equal(b.status, 'ok')
  return b.status === 'ok' && b.low
}
assert.equal(isLow(true, info('USD', '20.00')), false)
assert.equal(isLow(true, info('USD', '4.99')), true)
assert.equal(isLow(true, info('CNY', '20.00')), true)
assert.equal(isLow(true, info('USD', '0.00'), info('CNY', '100')), false)
assert.equal(isLow(false, info('USD', '20')), true)
assert.equal(parseDeepSeekBalance({}).status, 'error')

const KEY = 'sk-secret-smoke'
const cfg = { apiKey: KEY, baseUrl: 'https://api.deepseek.com/v1' }
const never: typeof fetch = async () => assert.fail('must not call out')
assert.equal((await fetchDeepSeekBalance({ ...cfg, apiKey: '', fetchImpl: never })).status, 'unconfigured')
assert.equal((await fetchDeepSeekBalance({ ...cfg, baseUrl: '', fetchImpl: never })).status, 'unsupported')
const okBal = await fetchDeepSeekBalance({
  ...cfg,
  fetchImpl: async (url, init) => {
    assert.equal(url, 'https://api.deepseek.com/user/balance')
    assert.equal((init?.headers as Record<string, string>).Authorization, `Bearer ${KEY}`)
    return Response.json({ is_available: true, balance_infos: [info('USD', '9.50')] })
  },
})
assert.equal(okBal.status, 'ok')
for (const fetchImpl of [
  (async () => new Response(`bad key ${KEY}`, { status: 401 })) as typeof fetch,
  (async () => new Response('nope', { status: 503 })) as typeof fetch,
  (async () => new Response('<html>', { status: 200 })) as typeof fetch,
  (async () => {
    throw new Error(KEY)
  }) as typeof fetch,
]) {
  const b = await fetchDeepSeekBalance({ ...cfg, fetchImpl })
  assert.equal(b.status, 'error')
  assert.ok(!JSON.stringify(b).includes(KEY))
}

const { adminGetDeepSeekBalance } = await import('./admin.js')
async function hit(auth?: AuthedRequest['auth']) {
  let status = 200
  let body: unknown
  const res = {
    status(s: number) {
      status = s
      return res
    },
    setHeader() {},
    json(b: unknown) {
      body = b
    },
  }
  await adminGetDeepSeekBalance({ auth } as AuthedRequest, res as unknown as ExpressResponse)
  return { status, body }
}
env.adminEmails = ['admin@example.com']
assert.equal((await hit()).status, 401)
assert.equal((await hit({ userId: 'u1', email: 'user@example.com' })).status, 403)
const adminRes = await hit({ userId: 'u2', email: 'admin@example.com' })
assert.equal((adminRes.body as { status: string }).status, 'unsupported')

console.log('deepseekUpgrades smoke: ok')
process.exit(0)

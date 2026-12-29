import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const store = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
}

const h = await import('./chatHistory.js')
const prefs = await import('./chatUiPrefs.js')
const { GALLERY_LOAD_ATTEMPTS, galleryRetryDelayMs, buildImageGalleries, buildToolCards } = await import('./chatToolCards.js')
const { matchesSearch } = await import('./chatInbox.js')
const { CHAT_ATTACH_ACCEPT, isChatUserDataFile } = await import('./chatFileTypes.js')

// Titles
const { thread: t1 } = h.appendChatMessage(h.emptyThread(), 'user', 'Tell me about ferries')
const { thread: t2, message } = h.appendChatMessage(t1, 'assistant', '')
assert.ok(h.canAutoTitleChatThread(t2))
const t3 = h.patchAssistantContent(t2, message.id, 'The Star Ferry crosses the harbour.')
assert.ok(!h.canAutoTitleChatThread(h.appendChatMessage(t3, 'user', 'More').thread))
assert.ok(!h.canAutoTitleChatThread(h.renameChatThread(t2, 'Mine')))
h.renameChatThreadByUser(t2, 'Mine')
assert.ok(!h.canAutoTitleChatThread(t1))
assert.equal(h.keepManualChatTitle(t3).title, 'Mine')
assert.equal(h.keepManualChatTitle(h.renameChatThreadByUser(t3, 'Later', false)).title, 'Later')
assert.equal(h.keepManualChatTitle(t3).title, t3.title)

// Wire extras
const wire = h.apiMessagesFromThread(t3, { withTimestamps: true })
assert.equal(wire[0]!.createdAt, t1.messages[0]!.createdAt)
assert.equal(wire[1]!.createdAt, undefined)
const long = { ...t3, messages: Array.from({ length: 50 }, (_, i) => ({ ...message, id: `m${i}`, content: 'x' })) }
assert.equal(h.apiHistoryOffsetFromThread(long), 2)
assert.equal(h.apiHistoryOffsetFromThread(t3), 0)

// Gallery
const step = {
  kind: h.CHAT_IMAGE_SEARCH_KIND,
  queries: ['ferry'],
  expiresAt: 1_000,
  images: [
    { imageUrl: 'https://t.example/1', url: 'https://www.example.com/a', title: 'Ferry' },
    { imageUrl: 'https://t.example/2', url: 'javascript:alert(1)' },
  ],
}
const [live] = buildImageGalleries([step], undefined, 500)
assert.equal(live!.items.length, 1)
assert.equal(live!.items[0]!.siteName, 'example.com')
assert.equal(live!.items[0]!.expired, false)
assert.equal(buildImageGalleries([step], undefined, 1_000)[0]!.items[0]!.expired, true)
// At a 30% success rate per try, over 98% of tiles should still load.
assert.ok(0.7 ** GALLERY_LOAD_ATTEMPTS < 0.02)
assert.ok(galleryRetryDelayMs(0, 0) >= 200, 'retries are spaced out')
assert.ok(galleryRetryDelayMs(5, 0.5) > galleryRetryDelayMs(1, 0.5))
assert.ok(galleryRetryDelayMs(20, 1) <= 1200)
assert.equal(
  buildImageGalleries([{ ...step, expiresAt: undefined }], 1, 8 * 86_400_000)[0]!.items[0]!.expired,
  true,
)
assert.deepEqual(buildImageGalleries([{ kind: step.kind, queries: ['q'] }])[0]!.items, [])
assert.equal(buildToolCards({ searchSteps: [step, { kind: 'search' }] }).length, 1)
h.writeChatThreads([h.patchAssistantContent(t3, message.id, 'Here', { searchSteps: [step] })])
assert.equal(h.readChatThreads()[0]!.messages[1]!.searchSteps![0]!.expiresAt, 1_000)

// Sidebar search
const hits = new Set(h.searchChatThreads([t3], 'harbour').map((t) => t.id))
assert.ok(matchesSearch(t3.title, 'harbour', t3.id, hits))
assert.ok(!matchesSearch('Other', 'harbour', 'nope', hits))

// Voice
const { deepseekVoiceSupports, splitReadAloudChunks } = await import('./chatReadAloud.js')
assert.equal(prefs.readChatReadAloudVoice(), 'standard')
assert.equal(prefs.readChatAutoSpeakVoice(), 'stella')
prefs.writeChatReadAloudVoice('tide')
assert.equal(prefs.readChatReadAloudVoice(), 'tide')
assert.equal(prefs.readChatAutoSpeakVoice(), 'tide')
store.set(prefs.CHAT_READ_ALOUD_VOICE_KEY, 'bogus')
assert.equal(prefs.readChatReadAloudVoice(), 'standard')
assert.ok(deepseekVoiceSupports('The ferry leaves at noon.', 'en'))
assert.ok(deepseekVoiceSupports('今日天氣好好，我哋去坐船啦。', 'cmn'))
assert.ok(!deepseekVoiceSupports('Привет, как дела у тебя сегодня?', 'en'))
assert.ok(!deepseekVoiceSupports('Hola', 'es'))
const reply = 'The ferry crosses the harbour every ten minutes. '.repeat(60)
const chunks = splitReadAloudChunks(reply)
assert.ok(chunks[0]!.length <= 240 && chunks.every((c) => c.length <= 600))
assert.equal(chunks.join(' ').replace(/\s+/g, ' '), reply.trim())
assert.deepEqual(splitReadAloudChunks('See [docs](https://x.y).\n```js\nrun()\n```\n---'), ['See docs.'])
assert.equal(splitReadAloudChunks('字'.repeat(1000)).join('').replace(/\s/g, '').length, 1000)
assert.equal(splitReadAloudChunks('1.5 kg. Done').length, 1)

// Files
assert.ok(isChatUserDataFile('data.csv', 'application/vnd.ms-excel'))
assert.ok(isChatUserDataFile('book.epub'))
assert.ok(!isChatUserDataFile('doc.pdf', 'application/pdf'))
assert.ok(CHAT_ATTACH_ACCEPT.includes('.xlsx'))
const exts = (src: string) => src.match(/CHAT_USER_DATA_EXTS = \[([^\]]*)\]/)![1]
assert.equal(
  exts(readFileSync(new URL('./chatFileTypes.ts', import.meta.url), 'utf8')),
  exts(readFileSync(new URL('../../../api/src/deepseekChatFiles.ts', import.meta.url), 'utf8')),
)

for (const f of ['../pages/ChatPage.tsx', '../pages/chat/aui/ChatAuiThread.tsx']) {
  assert.match(readFileSync(new URL(f, import.meta.url), 'utf8'), /Search is unavailable on Pro/)
}

const limit = (f: string, name: string) =>
  readFileSync(new URL(f, import.meta.url), 'utf8').match(new RegExp(`const ${name} = (\\d+)`))?.[1]
const apiAltLimit = limit('../../../api/src/translateBudget.ts', 'MEDIUM_SOURCE_UNITS')
assert.ok(apiAltLimit)
assert.equal(limit('./storeTranslate.ts', 'MAX_ALTERNATIVES_SOURCE_CHARS'), apiAltLimit)

console.log('chatUpgrades.smoke: ok')

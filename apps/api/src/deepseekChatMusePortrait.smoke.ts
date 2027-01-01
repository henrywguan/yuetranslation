/**
 * Offline smoke: Muse portrait route uses the chat image generator and chat caller gate.
 * Run: npx tsx apps/api/src/deepseekChatMusePortrait.smoke.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { musePortraitPrompt } from './deepseekChatMusePortrait.js'

const prompt = musePortraitPrompt('  a teal harbor guide  ')
assert.match(prompt, /circular avatar/)
assert.match(prompt, /Character: a teal harbor guide/)
assert.ok(prompt.length < 500)

const here = dirname(fileURLToPath(import.meta.url))
const route = readFileSync(join(here, 'deepseekChatMusePortrait.ts'), 'utf8')
assert.match(route, /resolveChatCaller/, 'portrait route uses the chat caller gate')
assert.match(route, /generateChatImage/, 'portrait route uses chat image generation')
assert.match(route, /ensureHostedChatImage/, 'portrait is hosted before the client saves it')
assert.match(route, /allowChatCallerRate/, 'portrait route is rate limited')
assert.match(route, /Image generation is unavailable/, 'upstream image failures stay readable')

const app = readFileSync(join(here, 'app.ts'), 'utf8')
assert.match(app, /\/api\/chat\/muse-portrait/, 'muse portrait route registered')

console.log('deepseekChatMusePortrait.smoke: ok')

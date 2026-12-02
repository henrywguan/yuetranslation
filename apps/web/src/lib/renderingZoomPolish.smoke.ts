/**
 * Below-the-fold rendering (`content-visibility: auto`) + pinch-zoom / iOS >=16px input guard.
 * Run: npx tsx apps/web/src/lib/renderingZoomPolish.smoke.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const webRoot = join(here, '../..')
const srcRoot = join(webRoot, 'src')

const readWeb = (rel: string) => readFileSync(join(webRoot, rel), 'utf8')
const readSrc = (rel: string) => readFileSync(join(srcRoot, rel), 'utf8')

// 1. Viewport allows pinch-zoom while keeping viewport-fit=cover.
const indexHtml = readWeb('index.html')
assert.match(
  indexHtml,
  /<meta\s+name="viewport"\s+content="width=device-width,\s*initial-scale=1\.0,\s*viewport-fit=cover"\s*\/>/,
  'index.html viewport keeps viewport-fit=cover without maximum-scale=1',
)
assert.doesNotMatch(indexHtml, /maximum-scale\s*=/i, 'index.html must not block pinch-zoom')
assert.doesNotMatch(indexHtml, /user-scalable\s*=\s*no/i, 'index.html must not set user-scalable=no')

// 2. Preserve yue-app-lock and dual-PWA untouched.
const indexCss = readSrc('index.css')
assert.match(indexCss, /html\.yue-app-lock\s+body\s*\{[\s\S]*?position:\s*fixed;/, 'yue-app-lock stays intact')

// 3. Safe static list items pair content-visibility: auto with contain-intrinsic-size: auto <px>.
const appCss = readSrc('App.css')
assert.match(
  appCss,
  /\.history-card-list\s*>\s*\[role='listitem'\]:not\(:first-child\)\s*>\s*\.history-card\s*\{[\s\S]*?content-visibility:\s*auto;[\s\S]*?contain-intrinsic-size:\s*auto\s+\d+px;/,
  'History/Phrasebook below-the-fold cards use content-visibility: auto + contain-intrinsic-size',
)

const adminPageCss = readSrc('pages/AdminPage.css')
assert.match(
  adminPageCss,
  /\.admin-usage-list\s+li\s*\{[\s\S]*?content-visibility:\s*auto;[\s\S]*?contain-intrinsic-size:\s*auto\s+\d+px;/,
  'Admin monthly usage list uses content-visibility: auto + contain-intrinsic-size',
)
assert.doesNotMatch(
  adminPageCss,
  /\.admin-table[^{]*\btr\b[^{]*\{[^}]*content-visibility:/,
  'Admin table rows must not use content-visibility',
)

const emailHubCss = readSrc('components/AdminEmailHub.css')
assert.match(
  emailHubCss,
  /\.email-hub-contact-list\s+li\s*\{[\s\S]*?content-visibility:\s*auto;[\s\S]*?contain-intrinsic-size:\s*auto\s+\d+px;/,
  'Admin email contact list uses content-visibility: auto + contain-intrinsic-size',
)
assert.match(
  emailHubCss,
  /\.email-hub-list-row\s*\{[\s\S]*?content-visibility:\s*auto;[\s\S]*?contain-intrinsic-size:\s*auto\s+\d+px;/,
  'Admin email template rows use content-visibility: auto + contain-intrinsic-size',
)
assert.match(
  emailHubCss,
  /\.email-hub-notice-errors\s+li\s*\{[\s\S]*?content-visibility:\s*auto;[\s\S]*?contain-intrinsic-size:\s*auto\s+\d+px;/,
  'Admin email error rows use content-visibility: auto + contain-intrinsic-size',
)

const pushHubCss = readSrc('components/AdminPushHub.css')
assert.match(
  pushHubCss,
  /\.push-hub-history\s+li\s*\{[\s\S]*?content-visibility:\s*auto;[\s\S]*?contain-intrinsic-size:\s*auto\s+\d+px;/,
  'Admin push history list uses content-visibility: auto + contain-intrinsic-size',
)

// 4. Skipped animated / Framer Motion / bottom-anchored scrubber / inline-menu lists stay free of content-visibility.
const chatPageCss = readSrc('pages/ChatPage.css')
const chatAuiCss = readSrc('pages/chat/aui/ChatAui.css')
const inboxCss = readSrc('pages/chat/inbox/Inbox.css')
const brdCss = readSrc('components/AdminBugReportsDashboard.css')
assert.doesNotMatch(chatAuiCss, /content-visibility:/, 'AUI chat list stays skipped (animated + scrubber offsetTop)')
assert.doesNotMatch(chatPageCss, /content-visibility:/, 'Classic chat feed/sidebar stays skipped (scroll-jump + inline menu)')
assert.doesNotMatch(inboxCss, /content-visibility:/, 'Inbox list stays skipped (inline menu + ticker)')
assert.doesNotMatch(brdCss, /content-visibility:/, 'Bug reports list stays skipped (Framer Motion)')

// 5. Key inputs are >= 16px (1rem) to prevent iOS Safari focus auto-zoom, while Solo display sizes remain intact.
assert.match(appCss, /\.solo-input--en\s*\{[\s\S]*?font-size:\s*clamp\(1\.15rem/, 'Solo EN keeps large display font')
assert.match(appCss, /\.solo-input--yue\s*\{[\s\S]*?font-size:\s*clamp\(1\.2rem/, 'Solo YUE keeps large display font')
assert.match(appCss, /\.auth-float\s+input\s*\{[\s\S]*?font-size:\s*1rem;/, 'Auth inputs are 1rem')
assert.match(appCss, /\.account-hub-invite-input\s*\{[\s\S]*?font-size:\s*1rem;/, 'Invite input is 1rem')
assert.match(chatPageCss, /\.ds-chat-input\s*\{[\s\S]*?font-size:\s*1rem;/, 'Classic chat composer is 1rem')
assert.match(chatAuiCss, /\.aui-composer-input\s*\{[\s\S]*?font-size:\s*1rem;/, 'AUI chat composer is 1rem')
assert.match(chatAuiCss, /\.aui-edit-input\s*\{[\s\S]*?font-size:\s*1rem;/, 'AUI edit input is 1rem')
assert.doesNotMatch(
  chatAuiCss,
  /\.aui-plan-artifact-input\s*\{[^}]*font-size:\s*0\.74rem;/,
  'Mobile AUI plan artifact input no longer shrinks below 16px',
)
assert.match(readSrc('components/BugReportModal.css'), /\.bug-report-textarea\s*\{[\s\S]*?font-size:\s*1rem;/, 'Bug report textarea is 1rem')
assert.match(readSrc('bi.css'), /\.detail-handwriting-input\s*\{[\s\S]*?font-size:\s*1rem;/, 'Handwriting input is 1rem')
assert.match(readSrc('components/camera.css'), /\.cam-docs-dir\s+select\s*\{[\s\S]*?font-size:\s*1rem;/, 'Docs select is 1rem')
assert.match(readSrc('landing/landing.css'), /\.demo-input\s*\{[\s\S]*?font-size:\s*1rem;/, 'Landing demo input is 1rem')
assert.match(readSrc('components/AdminPracticePartnerLab.css'), /\.partner-lab-fs-type\s+input\s*\{[\s\S]*?font-size:\s*1rem;/, 'Practice partner input is 1rem')
assert.match(inboxCss, /@media\s*\(max-width:\s*899px\),\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*\{[\s\S]*?font-size:\s*1rem;/, 'Inbox touch/mobile inputs are 1rem')
assert.match(readSrc('landing/learn/learn.css'), /\.hq-chat-input\s*\{[\s\S]*?font-size:\s*1rem;/, 'Harbor touch/mobile chat input is 1rem')

console.log('renderingZoomPolish.smoke: OK')

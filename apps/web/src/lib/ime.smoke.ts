/**
 * Offline smoke for IME-safe Enter-to-submit guards (including Safari WebKit 165004 keyCode 229).
 * Run: npx tsx apps/web/src/lib/ime.smoke.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IME_PROCESS_KEY_CODE, isImeComposingKeyEvent, isImeSafeEnter } from './ime'

const here = dirname(fileURLToPath(import.meta.url))
const srcRoot = join(here, '..')

assert.equal(IME_PROCESS_KEY_CODE, 229, 'Safari WebKit 165004 process keyCode is 229')

// Plain Enter submits on multiline (default) and single-line (allowShift: true).
assert.equal(
  isImeSafeEnter({ key: 'Enter', shiftKey: false, keyCode: 13, nativeEvent: { isComposing: false, keyCode: 13 } }),
  true,
  'plain Enter submits',
)
assert.equal(
  isImeSafeEnter(
    { key: 'Enter', shiftKey: false, keyCode: 13, nativeEvent: { isComposing: false, keyCode: 13 } },
    { allowShift: true },
  ),
  true,
  'plain Enter submits with allowShift',
)

// Shift+Enter inserts newline on multiline composers; still submits when allowShift: true.
assert.equal(
  isImeSafeEnter({ key: 'Enter', shiftKey: true, keyCode: 13, nativeEvent: { isComposing: false, keyCode: 13 } }),
  false,
  'Shift+Enter does not submit multiline composers',
)
assert.equal(
  isImeSafeEnter(
    { key: 'Enter', shiftKey: true, keyCode: 13, nativeEvent: { isComposing: false, keyCode: 13 } },
    { allowShift: true },
  ),
  true,
  'Shift+Enter submits single-line inputs when allowShift is true',
)

// Non-Enter keys never submit.
assert.equal(
  isImeSafeEnter({ key: 'a', shiftKey: false, keyCode: 65, nativeEvent: { isComposing: false, keyCode: 65 } }),
  false,
  'non-Enter key ignored',
)
assert.equal(
  isImeSafeEnter({ key: 'Escape', shiftKey: false, keyCode: 27, nativeEvent: { isComposing: false, keyCode: 27 } }),
  false,
  'Escape key ignored',
)

// Standard IME active (isComposing: true on nativeEvent or event).
assert.equal(
  isImeSafeEnter({ key: 'Enter', shiftKey: false, keyCode: 13, nativeEvent: { isComposing: true, keyCode: 13 } }),
  false,
  'nativeEvent.isComposing blocks Enter',
)
assert.equal(
  isImeSafeEnter({ key: 'Enter', shiftKey: false, keyCode: 13, isComposing: true }),
  false,
  'DOM KeyboardEvent.isComposing blocks Enter',
)

// Safari WebKit bug 165004: compositionend fires before confirming Enter keydown,
// so isComposing is false and composition tracker is false, while keyCode === 229.
assert.equal(
  isImeSafeEnter(
    { key: 'Enter', shiftKey: false, keyCode: 229, nativeEvent: { isComposing: false, keyCode: 229 } },
    { composing: false },
  ),
  false,
  'Safari WebKit 165004 keyCode 229 blocks confirming Enter',
)
assert.equal(
  isImeSafeEnter(
    { key: 'Enter', shiftKey: false, keyCode: 13, nativeEvent: { isComposing: false, keyCode: 229 } },
    { composing: false },
  ),
  false,
  'nativeEvent.keyCode 229 alone blocks confirming Enter',
)
assert.equal(
  isImeSafeEnter(
    { key: 'Enter', shiftKey: false, which: 229, nativeEvent: { isComposing: false, which: 229 } },
    { composing: false },
  ),
  false,
  'which === 229 blocks confirming Enter',
)
assert.equal(
  isImeComposingKeyEvent({ key: 'Process', keyCode: 229, nativeEvent: { isComposing: false, keyCode: 229 } }),
  true,
  'Process key treated as composing',
)

// compositionstart/compositionend ref fallback when browser omits isComposing and keyCode 229.
assert.equal(
  isImeSafeEnter(
    { key: 'Enter', shiftKey: false, keyCode: 13, nativeEvent: { isComposing: false, keyCode: 13 } },
    { composing: true },
  ),
  false,
  'composition tracker fallback blocks Enter while composing',
)
assert.equal(
  isImeComposingKeyEvent({ key: 'Escape', keyCode: 27, nativeEvent: { isComposing: false, keyCode: 27 } }, true),
  true,
  'composition tracker fallback protects Escape during IME',
)
assert.equal(
  isImeComposingKeyEvent({ key: 'Escape', keyCode: 27, nativeEvent: { isComposing: false, keyCode: 27 } }, false),
  false,
  'Escape outside IME is not blocked',
)

// Static wiring checks across all custom text-input Enter-to-submit handlers.
const guardedFiles = [
  'components/SoloView.tsx',
  'pages/ChatPage.tsx',
  'pages/chat/aui/ChatAuiThread.tsx',
  'landing/LiveDemo.tsx',
  'pages/chat/inbox/ProjectCreateWizard.tsx',
  'pages/chat/inbox/ProjectPanel.tsx',
  'pages/chat/inbox/InboxSettingsMenu.tsx',
  'components/PlanChip.tsx',
  'components/AdminPracticePartnerLab.tsx',
]

for (const rel of guardedFiles) {
  const src = readFileSync(join(srcRoot, rel), 'utf8')
  assert.match(src, /\bisImeSafeEnter\(/, `${rel} uses isImeSafeEnter`)
  assert.match(src, /\buseImeComposition\(/, `${rel} tracks compositionstart/compositionend`)
  assert.match(src, /onCompositionStart=/, `${rel} binds onCompositionStart`)
  assert.match(src, /onCompositionEnd=/, `${rel} binds onCompositionEnd`)
}

console.log('ime.smoke: ok')

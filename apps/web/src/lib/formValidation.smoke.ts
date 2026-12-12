import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  createFieldValidity,
  markFieldBlur,
  markFieldChange,
  markFieldInvalid,
  toAriaInvalid,
} from './formValidation'

// 1. State machine: mirrors :user-invalid without premature errors
{
  let s = createFieldValidity()
  assert.equal(toAriaInvalid(s), undefined, 'initial untouched field is not aria-invalid')

  // Focus + blur without editing must not trigger error
  s = markFieldBlur(s, false)
  assert.equal(toAriaInvalid(s), undefined, 'blur without edit stays valid')

  // Typing invalid text before blur must not trigger premature error
  s = markFieldChange(s, false)
  assert.equal(toAriaInvalid(s), undefined, 'editing before blur stays valid')

  // Blurring after editing invalid text activates aria-invalid
  s = markFieldBlur(s, false)
  assert.equal(toAriaInvalid(s), true, 'blur after invalid edit sets aria-invalid')

  // Fixing value clears aria-invalid immediately
  s = markFieldChange(s, true)
  assert.equal(toAriaInvalid(s), undefined, 'fixing touched field clears aria-invalid')

  // Breaking value again while touched re-activates aria-invalid
  s = markFieldChange(s, false)
  assert.equal(toAriaInvalid(s), true, 're-breaking touched field sets aria-invalid')
}

// 2. Submit-triggered invalidation on untouched field
{
  let s = createFieldValidity()
  s = markFieldInvalid(s)
  assert.equal(toAriaInvalid(s), true, 'failed submit sets aria-invalid on untouched field')
  s = markFieldChange(s, true)
  assert.equal(toAriaInvalid(s), undefined, 'valid input clears submit-triggered aria-invalid')
}

// 3. Static contract assertions across AGENTS.md, AuthPanel, BugReportModal, CSS, and Chao safety
const repoRoot = resolve(import.meta.dirname, '../../../..')
const agentsMd = readFileSync(resolve(repoRoot, 'AGENTS.md'), 'utf8')
const authTsx = readFileSync(resolve(repoRoot, 'apps/web/src/components/AuthPanel.tsx'), 'utf8')
const appCss = readFileSync(resolve(repoRoot, 'apps/web/src/App.css'), 'utf8')
const bugTsx = readFileSync(resolve(repoRoot, 'apps/web/src/components/BugReportModal.tsx'), 'utf8')
const bugCss = readFileSync(resolve(repoRoot, 'apps/web/src/components/BugReportModal.css'), 'utf8')
const indexCss = readFileSync(resolve(repoRoot, 'apps/web/src/index.css'), 'utf8')

assert.match(agentsMd, /Baseline Widely available/i, 'AGENTS.md documents Baseline Widely available')
assert.match(agentsMd, /iOS Safari 17\+/, 'AGENTS.md documents iOS Safari 17+ floor')
assert.match(agentsMd, /Newly available/, 'AGENTS.md documents Newly available progressive enhancement policy')
assert.match(agentsMd, /no heavy polyfills/i, 'AGENTS.md prohibits heavy polyfills')

assert.match(authTsx, /auth-flip\$\{mode === 'register' \? ' is-flipped' : ''\}/, 'AuthPanel keeps auth-flip intact')
assert.match(authTsx, /key=\{`signin-\$\{faceKey\.signin\}`\}/, 'AuthPanel remounts signin form on face flip to clear :user-invalid')
assert.match(authTsx, /key=\{`register-\$\{faceKey\.register\}`\}/, 'AuthPanel remounts register form on face flip to clear :user-invalid')
assert.doesNotMatch(authTsx, /signUp\([\s\S]*?setMode\('signin'\)/, 'AuthPanel post-signup uses switchMode rather than setMode')
assert.equal((authTsx.match(/aria-invalid=/g) ?? []).length, 4, 'AuthPanel syncs aria-invalid on all 4 inputs (signin + register)')
assert.equal((authTsx.match(/onInvalid=/g) ?? []).length, 4, 'AuthPanel wires onInvalid on all 4 inputs')
assert.match(appCss, /\.auth-float input:user-invalid,[\s\S]*?\.auth-float input\[aria-invalid='true'\]/, 'App.css styles :user-invalid + aria-invalid on auth inputs')
assert.match(appCss, /\.auth-flip\.is-flipped/, 'App.css keeps auth-flip transition intact')

assert.match(bugTsx, /<form className="bug-report-form"/, 'BugReportModal wraps fields in a form')
assert.match(bugTsx, /type="radio"[\s\S]*?required/, 'BugReportModal uses native required radio inputs')
assert.match(bugTsx, /if \(idx === 0\)[\s\S]*?firstRadioRef\.current\?\.focus\(\)/, 'BugReportModal handles radio onInvalid once and moves focus to first radio')
assert.match(bugTsx, /aria-invalid=\{issueTypeInvalid \? true : undefined\}/, 'BugReportModal syncs aria-invalid for issue type')
assert.match(bugTsx, /aria-invalid=\{toAriaInvalid\(noteValidity\)\}/, 'BugReportModal syncs aria-invalid for note textarea')
assert.match(bugCss, /:user-invalid/, 'BugReportModal.css styles :user-invalid')
assert.match(bugCss, /\[aria-invalid='true'\]/, 'BugReportModal.css styles aria-invalid')

assert.doesNotMatch(indexCss, /font-size-adjust/, 'index.css does not apply font-size-adjust')
assert.match(indexCss, /\.chao-face\s*\{[^}]*Noto Sans Chao/, '.chao-face remains untouched')

console.log('formValidation.smoke.ts: all assertions passed')

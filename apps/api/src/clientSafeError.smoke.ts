import assert from 'node:assert/strict'
import { clientSafeErrorMessage, sanitizeClientErrorText } from './clientSafeError.js'

assert.equal(clientSafeErrorMessage(new Error('Only https URLs are allowed.')), 'Only https URLs are allowed.')
assert.equal(
  sanitizeClientErrorText('upstream sk-abcdefghijklmnopqrstuvwxyz012345 failed'),
  'upstream [redacted] failed',
)
assert.equal(
  sanitizeClientErrorText('Authorization Bearer abcdefghijklmnop failed'),
  'Authorization [redacted] failed',
)
assert.equal(
  sanitizeClientErrorText('<!DOCTYPE html><html>Vercel Security Checkpoint</html>', 'Chat failed.'),
  'Chat failed.',
)
assert.ok(sanitizeClientErrorText('x'.repeat(400)).endsWith('…'))
assert.ok(sanitizeClientErrorText('x'.repeat(400)).length < 230)

console.log('clientSafeError.smoke: ok')

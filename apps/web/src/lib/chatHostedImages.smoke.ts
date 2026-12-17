import assert from 'node:assert/strict'
import { retainHostedChatImages } from './chatHostedImages.js'

const shot = '![Browser screenshot](/api/chat/generated-images/11111111-1111-1111-1111-111111111111)'
const kept = retainHostedChatImages(`${shot}\n\nnotes`, 'The page title is Example.')
assert.match(kept, /The page title is Example/)
assert.match(kept, /generated-images\/11111111-1111-1111-1111-111111111111/)

const already = retainHostedChatImages(shot, `Done\n\n${shot}`)
assert.equal(already.split('generated-images').length - 1, 1, 'does not duplicate a hosted image')

assert.equal(retainHostedChatImages('plain', ''), '')
assert.equal(retainHostedChatImages(shot, ''), shot)

console.log('chatHostedImages.smoke: ok')

// extensions/auto-mode/detector.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createJiti } from '../../npm/node_modules/jiti/lib/jiti.mjs'

const jiti = createJiti(import.meta.url, { fsCache: false })
const { detect, isAskOrOffer } = await jiti.import('./detector.ts')

test('detects a trailing permission question', () => {
  const d = detect('Everything is ready. May I launch the replay?')
  assert.equal(d.verdict, 'ask')
  assert.equal(isAskOrOffer(d), true)
})

test('detects a trailing question addressed to the user', () => {
  assert.equal(detect('The files are in place. What would you like to do next?').verdict, 'ask')
})

test('detects an offer to act', () => {
  assert.equal(isAskOrOffer(detect('The review is done. Say go and I will run the tests.')), true)
})

test('finished report is not an ask', () => {
  const d = detect('Done — all 12 tests pass. The files are in ~/result and nothing is pending.')
  assert.equal(d.verdict, 'non-ask')
  assert.equal(isAskOrOffer(d), false)
})

test('ignores ask-like text inside fenced code', () => {
  const d = detect('Example output:\n\n```sh\n# Should I retry? May I continue?\n```\n\nThe run completed with exit 0.')
  assert.equal(d.verdict, 'non-ask')
})

test('ignores quoted blockquote lines', () => {
  const d = detect('> May I proceed?\n\nThe quoted text above is from the old transcript. The task is finished.')
  assert.equal(d.verdict, 'non-ask')
})

test('a question buried in an earlier paragraph does not fire', () => {
  const d = detect('Earlier I wondered: should I use the cache? I decided to use it.\n\nThis reports the finished result and lists the files.')
  assert.equal(d.verdict, 'non-ask')
})

test('next_step none override wins over an earlier offer', () => {
  const d = detect('You can say the word if you want the cover removed.\n\n>> Next_Step: none needed — stack is healthy.')
  assert.equal(d.verdict, 'non-ask')
})

test('catches a commit/apply/restart/push offer', () => {
  for (const text of [
    'Do you approve committing exactly this staged diff?',
    'Shall I apply both changes?',
    'Should I restart the router now?',
    'Say go and I will push the release.',
  ]) {
    assert.equal(isAskOrOffer(detect(text)), true, text)
  }
})

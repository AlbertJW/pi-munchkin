import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createJiti } from '../npm/node_modules/jiti/lib/jiti.mjs'

const jiti = createJiti(import.meta.url, { fsCache: false })
const { default: load, asFileDump } = await jiti.import('./bash-read-nudge.ts')

test('plain single-file dumps map to read', () => {
  assert.deepEqual(asFileDump('cat src/a.py'), { path: 'src/a.py' })
  assert.deepEqual(asFileDump('cd /x && cat "my file.md"'), { path: 'my file.md' })
  assert.deepEqual(asFileDump("sed -n '40,90p' a.ts"), { path: 'a.ts', offset: 40, limit: 51 })
  assert.deepEqual(asFileDump('sed -n 7p a.ts'), { path: 'a.ts', offset: 7, limit: 1 })
  assert.deepEqual(asFileDump('head -n 30 README.md'), { path: 'README.md', offset: 1, limit: 30 })
  assert.deepEqual(asFileDump('head -50 x.json'), { path: 'x.json', offset: 1, limit: 50 })
  assert.deepEqual(asFileDump('head x.json'), { path: 'x.json', offset: 1, limit: 10 })
})

test('everything else passes', () => {
  for (const c of [
    'tail -n 50 app.log', 'tail -f app.log', 'cat a b', 'cat a | grep x', 'cat > f <<EOF\nx\nEOF', 'cat *.md',
    'cat -n a.py', 'sed -i s/a/b/ f', "sed -n '/x/p' f", "sed -n '1,5p' a b", 'head -c 100 f', 'head -n 5 a b',
    'cat a && ls', 'cat $HOME/x', 'READ_OK=1 cat a.py', 'grep -n x f', 'cat', 'cd /x; cat a', 'cat "unterminated',
  ]) assert.equal(asFileDump(c), null, c)
})

test('hook blocks only bash dumps', async () => {
  let h
  load({ on: (ev, fn) => { if (ev === 'tool_call') h = fn } })
  const r = await h({ toolName: 'bash', input: { command: "sed -n '1,20p' a.py" } })
  assert.equal(r.block, true)
  assert.match(r.reason, /read\(\{ path: "a.py", offset: 1, limit: 20 \}\)/)
  assert.equal(await h({ toolName: 'bash', input: { command: 'ls' } }), undefined)
  assert.equal(await h({ toolName: 'read', input: { path: 'a' } }), undefined)
})

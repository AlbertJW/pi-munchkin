import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createJiti } from '../npm/node_modules/jiti/lib/jiti.mjs'

const jiti = createJiti(import.meta.url, { fsCache: false })
const { default: load, blockedInput } = await jiti.import('./desktop-input-guard.ts')

test('real-desktop input is blocked', () => {
  for (const c of [
    // commands from the 2026-12-10 incident
    'export YDOTOOL_SOCKET=/run/user/1000/.ydotool_socket\n# hold alt\nydotool key 56:1 23:1 23:0 23:1 23:0 &\nsleep 0.6',
    'wtype -k alt+Tab 2>&1; echo "wtype exit=$?"',
    'for i in 1 2; do ydotool key 56:1 56:0; sleep 0.6; done',
    'export DISPLAY=:1\nxdotool mousemove 400 695 click 1; sleep 0.5',
    'DISPLAY=:1 xdotool windowactivate --sync 0x200020',
    // other forms
    'xdotool key a', 'sudo ydotool click 0xC0', '/usr/bin/ydotool type x', 'timeout 5 ydotool type x',
    'YDOTOOL_SOCKET=/x ydotool type x', 'bash -c "ydotool type x"', 'true && wtype hi', 'echo $(xdotool key a)',
    "python3 -c 'import subprocess; subprocess.run([\"ydotool\", \"key\"])'", 'echo x > /dev/uinput',
    'echo hi | wtype -', 'DISPLAY=:99 ydotool key 1:1', 'DISPLAY=:99 xdotool key a; DISPLAY=:1 xdotool key a',
    'PI_DESKTOP_INPUT=1 ydotool key 1:1',
  ]) assert.equal(blockedInput(c), true, c)
})

test('lookups, other commands and private displays pass', () => {
  for (const c of [
    'which ydotool wtype xdotool', 'grep -rn "ydotool" ~/x', 'ls /usr/bin | grep -iE "ydotool|wtype"', 'man xdotool',
    'systemctl --user restart ydotoold', 'cargo test', 'git log --oneline', 'ptr --help', 'DISPLAY=:99 xdotool key a',
    'export DISPLAY=:42; xdotool key a', 'xvfb-run -a xdotool key a', 'echo "xdotool is blocked"',
  ]) assert.equal(blockedInput(c), false, c)
})

test('hook covers every tool with a command, and user opt-in works', async () => {
  let h
  load({ on: (ev, fn) => { if (ev === 'tool_call') h = fn } })
  for (const toolName of ['bash', 'bg_run']) {
    const r = await h({ toolName, input: { command: 'ydotool key 56:1' } })
    assert.equal(r.block, true)
    assert.match(r.reason, /agent-workspace-linux/)
  }
  assert.equal(await h({ toolName: 'bash', input: { command: 'ls' } }), undefined)
  assert.equal(await h({ toolName: 'read', input: { path: 'ydotool' } }), undefined)
  process.env.PI_DESKTOP_INPUT = '1'
  try { assert.equal(await h({ toolName: 'bash', input: { command: 'ydotool key 56:1' } }), undefined) }
  finally { delete process.env.PI_DESKTOP_INPUT }
})

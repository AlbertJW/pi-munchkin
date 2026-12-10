// desktop-input-guard (2026-12-10).
//
// A worker drove the user's real desktop with ydotool during a GUI check. One command pressed Alt and never released
// it; ydotoold keeps keys down after the command ends, so the keyboard stayed unusable until a reboot.
//
// This hook refuses shell commands that send keyboard or mouse input to the user's desktop. It guards against
// mistakes; it is not a sandbox.
//
// Permitted: xdotool/xte on a private X display (DISPLAY=:10 or higher, or xvfb-run). ydotool, wtype, dotool and
// uinput always reach the real desktop, so no display makes them safe.
// User approval: start Pi with PI_DESKTOP_INPUT=1. A prefix inside the command has no effect.

const REAL_ONLY = 'ydotool|wtype|dotool|dotoolc|evemu-event|evemu-play'
const X_ONLY = 'xdotool|xte'

// A tool counts only in command position, so `which ydotool` and `grep xdotool` pass.
function runs(tools: string): RegExp {
  const start = String.raw`(?:^|[;&({\n\`]|\|\s|\$\(|-c\s+['"]|\[\s*['"]|\b(?:do|then|else)\s)\s*`
  const wrapper = String.raw`(?:(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s;&|]*)|sudo|env|exec|nohup|command|time|setsid|xargs|xvfb-run|-\S+|(?:timeout|nice)(?:\s+-\S+)*(?:\s+\d\S*)?)\s+)*`
  return new RegExp(`${start}${wrapper}(?:[^\\s;&|'"]*/)?(?:${tools})(?=$|[\\s;&|)'"])`, 'm')
}

const RE_REAL = runs(REAL_ONLY)
const RE_X = runs(X_ONLY)

export function blockedInput(command: string): boolean {
  if (RE_REAL.test(command) || /\/dev\/uinput\b/.test(command)) return true
  if (!RE_X.test(command)) return false
  const displays = [...command.matchAll(/\bDISPLAY=["']?:(\d+)/g)].map((m) => Number(m[1]))
  if (displays.some((n) => n < 10)) return true
  return displays.length === 0 && !/\bxvfb-run\b/.test(command)
}

export default function (pi: any) {
  pi.on('tool_call', async (event: any) => {
    const command = event.input?.command
    if (typeof command !== 'string' || process.env.PI_DESKTOP_INPUT === '1') return undefined
    if (!blockedInput(command)) return undefined
    return {
      block: true,
      reason:
        'Blocked by desktop-input-guard: command sends keys/mouse to the user\'s real desktop → can leave a key stuck and lock the keyboard. ' +
        'Do not retry or work around. GUI check → `agent-workspace-linux` skill (hidden display); no workspace tools → stop, report the check as not done, ask the user to do it.',
    }
  })
}

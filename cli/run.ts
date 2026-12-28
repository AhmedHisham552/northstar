import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

type Env = Record<string, string | undefined>
// split: open the watch beside this terminal. wrap: run all of it again inside a new tmux. note: tell the user.
export type Plan = { split: string[] } | { wrap: string[] } | { note: string }

// Windows Terminal focuses a new pane; hand the keyboard back to the agent on the left.
const WT_BACK = [';', 'move-focus', 'left']
const NOTE = 'Northstar: open a second pane and run "northstar watch"'
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

// How this terminal opens a pane on the right running `watch`; one case per terminal, first match wins.
export function splitCommand(env: Env, cwd: string, watch: string[], self: string[], hasTmux: boolean, platform = process.platform): Plan {
  if (env.TMUX) return { split: ['tmux', 'split-window', '-h', '-d', '-l', '40%', '-c', cwd, ...watch] }
  if (env.ZELLIJ) return { split: ['zellij', 'action', 'new-pane', '--direction', 'right', '--cwd', cwd, '--', ...watch] }
  if (env.WEZTERM_PANE) return { split: ['wezterm', 'cli', 'split-pane', '--right', '--percent', '40', '--cwd', cwd, '--', ...watch] }
  // VS Code's terminal inherits WT_SESSION, so it is checked first.
  if (env.TERM_PROGRAM === 'vscode') return { note: NOTE.replace('a second pane', 'a split terminal (Ctrl+Shift+5)') }
  if (env.KITTY_WINDOW_ID) return { split: ['kitten', '@', 'launch', '--location=vsplit', '--keep-focus', '--cwd', cwd, ...watch] }
  if (env.TERM_PROGRAM === 'iTerm.app') {
    const cmd = `cd ${q(cwd)} && ${watch.map(q).join(' ')}`
    const script = `tell application "iTerm2" to tell current session of current window to split vertically with default profile command ${JSON.stringify(`sh -c ${q(cmd)}`)}`
    return { split: ['osascript', '-e', script] }
  }
  if (env.WT_SESSION)
    return platform === 'win32'
      ? { split: ['wt.exe', '-w', '0', 'split-pane', '-V', '-s', '0.4', '-d', cwd, ...watch, ...WT_BACK] }
      : { split: ['wt.exe', '-w', '0', 'split-pane', '-V', '-s', '0.4', 'wsl.exe', ...(env.WSL_DISTRO_NAME ? ['-d', env.WSL_DISTRO_NAME] : []), '--cd', cwd, '--', ...watch, ...WT_BACK] }
  if (hasTmux) return { wrap: ['tmux', 'new-session', '-c', cwd, ...self] }
  return { note: NOTE }
}

// Calls that print and exit, or read no keyboard, get no pane.
export function direct(agent: string, args: string[], env: Env, tty: boolean): boolean {
  if (!tty || env.NORTHSTAR_WATCH) return true
  if (args.includes('--help') || args.includes('-h') || args.includes('--version') || args.includes('-V')) return true
  const first = args[0] ?? ''
  if (agent === 'codex') return CODEX_SUBS.includes(first)
  if (agent === 'gemini') return args.some(a => a === '-p' || a === '--prompt' || a.startsWith('--prompt=')) || ['mcp', 'extensions'].includes(first)
  return false
}

// Codex 0.171's subcommands but resume and fork, which open the TUI; any other first word is a prompt.
const CODEX_SUBS = ['agents', 'exec', 'e', 'review', 'login', 'logout', 'mcp', 'plugin', 'app-server', 'remote-control', 'completion', 'update', 'doctor', 'sandbox', 'debug', 'apply', 'a', 'queue', 'archive', 'delete', 'migrate-rollouts', 'migrate-nfs-db', 'unarchive', 'cloud', 'exec-server', 'features', 'help']

// The NORTHSTAR_* settings ride along explicitly: a new tmux or Windows Terminal pane does not inherit this shell's env.
const envArgs = (env: Env) => Object.entries(env).filter(([k, v]) => k.startsWith('NORTHSTAR_') && k !== 'NORTHSTAR_WATCH' && v).map(([k, v]) => `${k}=${v}`)

export async function runAgent(agent: string, args: string[], script: string): Promise<number> {
  const env: Env = { ...process.env }
  const start = (e: Env) => spawn(agent, args, { stdio: 'inherit', env: e as NodeJS.ProcessEnv })
  const done = (c: ReturnType<typeof spawn>) => new Promise<number>(resolve => c.on('exit', code => resolve(code ?? 1)).on('error', err => (console.error(`northstar: ${err.message}`), resolve(127))))
  if (direct(agent, args, env, !!process.stdin.isTTY)) return done(start(env))
  const session = env.NORTHSTAR_SESSION || `${agent}-${randomUUID().slice(0, 8)}`
  const runEnv = { ...env, NORTHSTAR_WATCH: '1', NORTHSTAR_SESSION: session }
  const self = [...(process.platform === 'win32' ? [] : ['env', ...envArgs(env)]), process.execPath, script, 'run', agent, ...args]
  const hasTmux = spawnSync('tmux', ['-V']).status === 0
  const watchFor = (pid: number) => (process.platform === 'win32' ? [process.execPath, script, 'watch'] : ['env', ...envArgs(runEnv), process.execPath, script, 'watch', '--until-pid', String(pid)])
  const plan = (pid: number) => splitCommand(env, process.cwd(), watchFor(pid), self, hasTmux)
  const first = plan(0)
  if ('wrap' in first) return new Promise(resolve => spawn(first.wrap[0]!, first.wrap.slice(1), { stdio: 'inherit' }).on('exit', c => resolve(c ?? 0)))
  if ('note' in first) console.error(first.note)
  // The agent starts first, so the watch can close when its pid ends.
  const child = start(runEnv)
  const p = plan(child.pid ?? 0)
  if ('split' in p) spawn(p.split[0]!, p.split.slice(1), { stdio: 'ignore', detached: true }).on('error', () => console.error(NOTE)).unref()
  return done(child)
}

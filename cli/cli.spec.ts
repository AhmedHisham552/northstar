import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply, edits, plan, remove } from './init'
import type { Setup } from './init'
import { direct, splitCommand } from './run'
import { writeAtomic } from './io'

const MAIN = join(import.meta.dir, 'main.ts')
const temp = () => mkdtempSync(join(tmpdir(), 'ns-cli-'))
// A temp data folder and a temp work folder (no git, so its label is its name).
function world() {
  const root = temp()
  const work = join(root, 'shop')
  mkdirSync(work)
  return { root, work, dir: join(root, 'ns'), env: { ...process.env, NORTHSTAR_DIR: join(root, 'ns'), HOME: root, NORTHSTAR_SESSION: '' } }
}
const cli = (w: ReturnType<typeof world>, args: string[], input = '', env: Record<string, string> = {}) =>
  spawnSync('bun', [MAIN, ...args], { cwd: w.work, input, env: { ...w.env, ...env }, encoding: 'utf8', timeout: 20_000 })

const rpc = (id: number | undefined, method: string, params: object = {}) => JSON.stringify({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), method, params })

test('mcp: handshake, one tool, update_goals writes goals.json and the log, errors come back as text', () => {
  const w = world()
  const r = cli(w, ['mcp'], [
    rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } }),
    rpc(undefined, 'notifications/initialized'),
    rpc(2, 'tools/list'),
    rpc(3, 'tools/call', { name: 'update_goals', arguments: { command: 'add @here Card research' } }),
    rpc(4, 'tools/call', { name: 'update_goals', arguments: { command: 'tick 9.9' } }),
    rpc(5, 'nope/nope'),
  ].join('\n') + '\n')
  const out = r.stdout.trim().split('\n').map(l => JSON.parse(l))
  expect(out.map(o => o.id)).toEqual([1, 2, 3, 4, 5])
  expect(out[0].result.protocolVersion).toBe('2025-06-18')
  expect(out[0].result.instructions.length).toBeLessThan(250)
  expect(out[1].result.tools.map((t: { name: string }) => t.name)).toEqual(['update_goals'])
  expect(out[2].result.content[0].text).toBe('goal add: a Card research')
  expect(JSON.parse(readFileSync(join(w.dir, 'goals.json'), 'utf8')).goals[0]).toMatchObject({ text: 'Card research', label: 'shop' })
  expect(readdirSync(join(w.dir, 'log'))).toHaveLength(1)
  expect(out[3].result.content[0].text).toBe('no goal #9')
  expect(out[4].error.code).toBe(-32601)
})

test('hook: codex and gemini get the goals as additionalContext; auto-update off gives {}; bad stdin prints nothing', () => {
  const w = world()
  cli(w, ['mcp'], rpc(1, 'tools/call', { name: 'update_goals', arguments: { command: 'add @here Card research' } }) + '\n')
  const stdin = JSON.stringify({ session_id: 'x', cwd: w.work, prompt: 'hi' })
  for (const [agent, event] of [['codex', 'UserPromptSubmit'], ['gemini', 'BeforeAgent']]) {
    const r = cli(w, ['hook', agent!], stdin)
    const o = JSON.parse(r.stdout).hookSpecificOutput
    expect(o.hookEventName).toBe(event!)
    expect(o.additionalContext).toContain('a Card research [shop]')
  }
  expect(cli(w, ['hook', 'codex'], stdin, { NORTHSTAR_AUTO_UPDATE: '0' }).stdout.trim()).toBe('{}')
  const bad = cli(w, ['hook', 'gemini'], '{not json')
  expect([bad.status, bad.stdout]).toEqual([0, ''])
})

test('watch --once draws the goals and the count', () => {
  const w = world()
  cli(w, ['mcp'], ['add @here Card research; Demo prep', 'done 2'].map((c, i) => rpc(i + 1, 'tools/call', { name: 'update_goals', arguments: { command: c } })).join('\n') + '\n')
  const r = cli(w, ['watch', '--once'], '', { COLUMNS: '40' })
  expect(r.stdout).toContain('✦ Northstar')
  expect(r.stdout).toContain('▸ a Card research')
  expect(r.stdout).toContain('1 goal')
  expect(r.stdout).toMatch(/▸ Done today +1/)
  expect(r.stdout).not.toContain('t today') // no keys to press
})

test('watch: card borders line up with the rows and both buttons fit', () => {
  const w = world()
  cli(w, ['mcp'], ['add @here Mine', 'did x1', 'did x2', 'did x3', 'group Alpha work: t1, t2, t3'].map((c, i) => rpc(i + 1, 'tools/call', { name: 'update_goals', arguments: { command: c } })).join('\n') + '\n')
  for (const n of [24, 44]) {
    const { stdout } = cli(w, ['watch', '--once'], '', { COLUMNS: String(n) })
    const at = (re: RegExp) => stdout.split('\n').find(l => re.test(l))!.length
    expect([at(/Done today/), at(/╭/)]).toEqual([n - 1, n - 1])
    expect(stdout).toMatch(/\[ Group \] +\[ Dismiss \]/)
  }
})

test.if(!!Bun.which('tmux'))('watch: t, p and a open and close parts at once, q quits', async () => {
  const w = world()
  cli(w, ['mcp'], ['add @here Card research; Demo prep; Blocked', 'sub 1 Read docs; Call', 'wait 3 legal', 'done 2'].map((c, i) => rpc(i + 1, 'tools/call', { name: 'update_goals', arguments: { command: c } })).join('\n') + '\n')
  // Its own tmux server, so no other session is touched.
  const tmux = (...a: string[]) => spawnSync('tmux', ['-S', join(w.root, 'tmux'), ...a], { cwd: w.work, env: { ...w.env, TMUX: '' }, encoding: 'utf8' })
  tmux('new-session', '-d', '-x', '44', '-y', '40', 'bun', MAIN, 'watch')
  const screen = async (want: (s: string) => boolean) => {
    let s = ''
    for (let i = 0; i < 100 && !want((s = tmux('capture-pane', '-p').stdout)); i++) await Bun.sleep(50)
    expect(want(s) || s).toBe(true)
  }
  const press = (k: string) => tmux('send-keys', k)
  try {
    await screen(s => s.includes('t today · p parked · a all') && s.includes('▸ Done today') && !s.includes('work on this'))
    press('t')
    await screen(s => /✓ t1 Demo prep/.test(s))
    press('p')
    await screen(s => /▸ c Blocked/.test(s))
    press('a')
    await screen(s => s.includes('○ a2 Call') && s.includes('waiting on legal'))
    press('apt') // arrives as one chunk
    await screen(s => s.includes('next: Read docs') && !s.includes('c Blocked') && !s.includes('t1 Demo prep'))
    press('q')
    await screen(s => !s.includes('Northstar'))
  } finally {
    tmux('kill-server')
  }
}, 30_000)

test('the shell variables reach the terminal pane, and the parked reminder both hooks', () => {
  const w = world()
  cli(w, ['mcp'], ['add @here Card research', 'sub 1 Read docs', 'add Write post', 'add @here Blocked', 'wait 3 legal', 'did Fixed it'].map((c, i) => rpc(i + 1, 'tools/call', { name: 'update_goals', arguments: { command: c } })).join('\n') + '\n')
  const pane = (env: Record<string, string> = {}) => cli(w, ['watch', '--once'], '', { COLUMNS: '40', ...env }).stdout
  expect(pane()).not.toMatch(/a1 Read docs|Fixed it|outside/)
  expect(pane({ NORTHSTAR_OPEN_GOALS: 'all' })).toContain('a1 Read docs')
  expect(pane({ NORTHSTAR_DONE_TODAY: 'open' })).toContain('Fixed it')
  expect(pane({ NORTHSTAR_DONE_TODAY: 'hidden' })).not.toContain('Done today')
  const repo = pane({ NORTHSTAR_GOALS_SHOWN: 'repo' })
  expect(repo).toContain('▸ 1 goal outside this repo')
  expect(repo).not.toContain('Write post')
  const stdin = JSON.stringify({ cwd: w.work })
  for (const agent of ['codex', 'gemini'])
    for (const off of ['0', 'false']) {
      const { stdout } = cli(w, ['hook', agent], stdin, { NORTHSTAR_PARKED_REMINDER: off })
      expect(stdout).toContain('Parked goals')
      expect(stdout).not.toContain('end this reply')
    }
  expect(cli(w, ['hook', 'codex'], stdin).stdout).toContain('end this reply')
})

test.if(!!Bun.which('tmux') && !!Bun.which('script'))('run: settings reach a pane opened through a tmux server that was already running', async () => {
  const w = world()
  cli(w, ['mcp'], rpc(1, 'tools/call', { name: 'update_goals', arguments: { command: 'add Write post' } }) + '\n')
  const bin = join(w.root, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nsleep 20\n', { mode: 0o755 })
  // Its own tmux folder, so no other session is touched; no terminal's variables, so run wraps itself in tmux.
  const env = { NODE_ENV: 'test', PATH: `${bin}:${process.env.PATH}`, HOME: w.root, TERM: 'xterm-256color', TMUX_TMPDIR: w.root }
  const tmux = (...a: string[]) => spawnSync('tmux', a, { cwd: w.work, env, encoding: 'utf8' })
  tmux('new-session', '-d', '-s', 'before', 'sleep', '30')
  const p = Bun.spawn(['script', '-qec', `stty cols 100 rows 30; bun ${MAIN} run codex`, '/dev/null'], { cwd: w.work, env: { ...env, NORTHSTAR_DIR: w.dir, NORTHSTAR_GOALS_SHOWN: 'repo' }, stdin: 'pipe', stdout: 'ignore', stderr: 'ignore' })
  try {
    let s = ''
    for (let i = 0; i < 150 && !s.includes('1 goal outside this repo'); i++) {
      await Bun.sleep(50)
      s = tmux('list-panes', '-a', '-F', '#{pane_id}').stdout.trim().split('\n').map(id => tmux('capture-pane', '-p', '-t', id).stdout).join('')
    }
    expect(s).toContain('1 goal outside this repo')
  } finally {
    p.kill()
    tmux('kill-server')
  }
}, 30_000)

test('the command, the package and the plugin state the same version', () => {
  const at = (p: string) => JSON.parse(readFileSync(join(import.meta.dir, '..', p), 'utf8')).version
  expect(cli(world(), ['--version']).stdout.trim()).toBe(at('.claude-plugin/plugin.json'))
  expect(at('package.json')).toBe(at('.claude-plugin/plugin.json'))
  expect(at('package-lock.json')).toBe(at('.claude-plugin/plugin.json'))
})

const WATCH = ['northstar', 'watch']
const SELF = ['node', 'ns.js', 'run', 'codex']
test('run: one split per terminal, VS Code before Windows Terminal, else tmux or a note', () => {
  const split = (env: Record<string, string>, tmux = false, platform: NodeJS.Platform = 'linux') => splitCommand(env, '/w', WATCH, SELF, tmux, platform)
  expect(split({ TMUX: '1' })).toEqual({ split: ['tmux', 'split-window', '-h', '-d', '-l', '40%', '-c', '/w', ...WATCH] })
  expect(split({ ZELLIJ: '0' })).toEqual({ split: ['zellij', 'action', 'new-pane', '--direction', 'right', '--cwd', '/w', '--', ...WATCH] })
  expect(split({ WEZTERM_PANE: '3' })).toEqual({ split: ['wezterm', 'cli', 'split-pane', '--right', '--percent', '40', '--cwd', '/w', '--', ...WATCH] })
  expect(split({ TERM_PROGRAM: 'vscode', WT_SESSION: 'x' })).toHaveProperty('note')
  expect(split({ KITTY_WINDOW_ID: '1' })).toEqual({ split: ['kitten', '@', 'launch', '--location=vsplit', '--keep-focus', '--cwd', '/w', ...WATCH] })
  expect((split({ TERM_PROGRAM: 'iTerm.app' }) as { split: string[] }).split[0]).toBe('osascript')
  expect(split({ WT_SESSION: 'x', WSL_DISTRO_NAME: 'Ubuntu' })).toEqual({ split: ['wt.exe', '-w', '0', 'split-pane', '-V', '-s', '0.4', 'wsl.exe', '-d', 'Ubuntu', '--cd', '/w', '--', ...WATCH, ';', 'move-focus', 'left'] })
  expect(split({ WT_SESSION: 'x' }, false, 'win32')).toEqual({ split: ['wt.exe', '-w', '0', 'split-pane', '-V', '-s', '0.4', '-d', '/w', ...WATCH, ';', 'move-focus', 'left'] })
  expect(split({}, true)).toEqual({ wrap: ['tmux', 'new-session', '-c', '/w', ...SELF] })
  expect(split({})).toEqual({ note: 'Northstar: open a second pane and run "northstar watch"' })
})

test('run: no pane for piped input, codex exec, gemini -p, --version or inside a wrapped run', () => {
  expect(direct('codex', [], {}, false)).toBe(true)
  expect(direct('codex', ['exec', 'hi'], {}, true)).toBe(true)
  expect(direct('codex', ['resume', '--last'], {}, true)).toBe(false)
  expect(direct('codex', ['fix the build'], {}, true)).toBe(false)
  expect(direct('gemini', ['-p', 'hi'], {}, true)).toBe(true)
  expect(direct('gemini', ['mcp', 'list'], {}, true)).toBe(true)
  expect(direct('gemini', ['--version'], {}, true)).toBe(true)
  expect(direct('gemini', [], {}, true)).toBe(false)
  expect(direct('codex', [], { NORTHSTAR_WATCH: '1' }, true)).toBe(true)
})

// Existing agent configs with entries of their own, to check init keeps them and --remove restores them exactly.
function homeWithConfigs() {
  const home = temp()
  mkdirSync(join(home, '.codex'))
  mkdirSync(join(home, '.gemini'))
  const files: Record<string, string> = {
    '.codex/config.toml': 'model = "gpt-5"\n\n[mcp_servers.other]\ncommand = "other"\n',
    '.codex/hooks.json': JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'other' }] }] } }, null, 4),
    '.gemini/settings.json': JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } }),
  }
  for (const [p, t] of Object.entries(files)) writeFileSync(join(home, p), t)
  const setup: Setup = { home, codexHome: join(home, '.codex'), node: '/n/node', script: '/n/northstar.js', agents: ['codex', 'gemini'], aliases: true, shell: '/bin/bash' }
  return { home, files, setup, dataDir: join(home, 'ns') }
}
const snapshot = (home: string) => {
  const out: Record<string, string> = {}
  const walk = (d: string) => readdirSync(d, { withFileTypes: true }).forEach(e => (e.isDirectory() ? e.name !== 'ns' && walk(join(d, e.name)) : (out[join(d, e.name).slice(home.length)] = readFileSync(join(d, e.name), 'utf8'))))
  walk(home)
  return out
}

test('init: writes the blocks, keeps existing entries, a second run changes nothing, --remove restores every byte', async () => {
  const { home, setup, dataDir } = homeWithConfigs()
  const before = snapshot(home)
  const first = await plan(edits(setup))
  expect(snapshot(home)).toEqual(before) // planning (the dry run) writes nothing
  expect(first.changes.map(c => c.edit.kind)).toEqual(['codex-toml', 'codex-hooks', 'codex-md', 'codex-skill', 'gemini-settings', 'gemini-md', 'gemini-command', 'rc'])
  await apply(first.changes, dataDir)
  const toml = readFileSync(join(home, '.codex/config.toml'), 'utf8')
  expect(toml).toStartWith('model = "gpt-5"\n\n[mcp_servers.other]')
  expect(toml).toContain('# >>> northstar >>>\n[mcp_servers.northstar]\ncommand = "/n/node"\nargs = ["/n/northstar.js", "mcp"]\nenv_vars = ["NORTHSTAR_SESSION", "NORTHSTAR_DIR", "NORTHSTAR_WORK_WEEK", "NORTHSTAR_PARK_DAYS"]\n[mcp_servers.northstar.tools.update_goals]\napproval_mode = "approve"\n# <<< northstar <<<\n')
  const hooks = JSON.parse(readFileSync(join(home, '.codex/hooks.json'), 'utf8')).hooks.UserPromptSubmit
  expect(hooks).toEqual([{ hooks: [{ type: 'command', command: 'other' }] }, { hooks: [{ type: 'command', command: "'/n/node' '/n/northstar.js' hook codex" }] }])
  const gem = JSON.parse(readFileSync(join(home, '.gemini/settings.json'), 'utf8'))
  expect(gem.theme).toBe('dark')
  expect(Object.keys(gem.mcpServers)).toEqual(['other', 'northstar'])
  expect(gem.mcpServers.northstar).toEqual({ command: '/n/node', args: ['/n/northstar.js', 'mcp'], trust: true })
  expect(gem.hooks.BeforeAgent[0].hooks[0]).toEqual({ name: 'northstar', type: 'command', command: "'/n/node' '/n/northstar.js' hook gemini", timeout: 5000 })
  expect(readFileSync(join(home, '.bashrc'), 'utf8')).toContain(`codex() { '/n/node' '/n/northstar.js' run codex "$@"; }`)
  expect((await plan(edits(setup))).changes).toEqual([])
  // A re-run after a node upgrade swaps the path in place.
  const moved = await plan(edits({ ...setup, node: '/new/node' }))
  expect(moved.changes.map(c => c.edit.kind)).toEqual(['codex-toml', 'codex-hooks', 'gemini-settings', 'rc'])
  await apply(moved.changes, dataDir)
  expect(readFileSync(join(home, '.codex/config.toml'), 'utf8').match(/northstar >>>/g)).toHaveLength(1)
  await remove(dataDir)
  expect(snapshot(home)).toEqual(before)
  expect(existsSync(join(home, '.codex/AGENTS.md'))).toBe(false)
})

test('init: a file edited after init loses only the Northstar part; folders init made go away again', async () => {
  const home = temp()
  const setup: Setup = { home, codexHome: join(home, '.codex'), node: '/n/node', script: '/n/northstar.js', agents: ['codex'], aliases: false }
  await apply((await plan(edits(setup))).changes, join(home, 'ns'))
  const toml = join(home, '.codex/config.toml')
  writeFileSync(toml, readFileSync(toml, 'utf8') + '\n[mcp_servers.later]\ncommand = "later"\n')
  await remove(join(home, 'ns'))
  expect(readFileSync(toml, 'utf8')).toBe('\n[mcp_servers.later]\ncommand = "later"\n')
  expect(existsSync(join(home, '.codex/hooks.json'))).toBe(false)
})

test('init: edits made between two inits survive --remove, in files that existed and files init made', async () => {
  const home = temp()
  mkdirSync(join(home, '.codex'))
  const toml = join(home, '.codex/config.toml')
  const hooks = join(home, '.codex/hooks.json')
  writeFileSync(toml, 'model = "gpt-5"\n')
  const setup: Setup = { home, codexHome: join(home, '.codex'), node: '/n/node', script: '/n/northstar.js', agents: ['codex'], aliases: false }
  const dataDir = join(home, 'ns')
  await apply((await plan(edits(setup))).changes, dataDir)
  writeFileSync(toml, readFileSync(toml, 'utf8') + '\n[mcp_servers.github]\ncommand = "gh"\n')
  const h = JSON.parse(readFileSync(hooks, 'utf8'))
  h.hooks.Stop = [{ hooks: [{ type: 'command', command: 'mine' }] }]
  writeFileSync(hooks, JSON.stringify(h))
  await apply((await plan(edits({ ...setup, node: '/new/node' }))).changes, dataDir)
  await remove(dataDir)
  expect(readFileSync(toml, 'utf8')).toBe('model = "gpt-5"\n\n[mcp_servers.github]\ncommand = "gh"\n')
  expect(JSON.parse(readFileSync(hooks, 'utf8')).hooks.Stop).toEqual([{ hooks: [{ type: 'command', command: 'mine' }] }])
  expect(readFileSync(hooks, 'utf8')).not.toContain('northstar')
})

test('init: an unparsable settings.json is skipped with the snippet to add by hand; --dry-run from the cli writes nothing', async () => {
  const { home, setup } = homeWithConfigs()
  writeFileSync(join(home, '.gemini/settings.json'), '{ // comment\n "theme": "dark" }')
  const r = await plan(edits(setup))
  expect(r.skipped[0]).toContain('settings.json could not be read as JSON')
  expect(r.changes.map(c => c.edit.kind)).not.toContain('gemini-settings')
  const before = snapshot(home)
  const w = { ...world(), work: home }
  const out = cli({ ...w, env: { ...w.env, HOME: home, CODEX_HOME: join(home, '.codex') } }, ['init', '--dry-run', '--agents', 'codex,gemini'])
  expect(out.stdout).toContain('[mcp_servers.northstar]')
  expect(snapshot(home)).toEqual(before)
})

test('io: a write goes through a temp file and a rename, leaving no partial file behind', async () => {
  const d = temp()
  const p = join(d, 'deep', 'goals.json')
  await writeAtomic(p, '{"a":1}\n')
  await writeAtomic(p, '{"a":2}\n')
  expect(readFileSync(p, 'utf8')).toBe('{"a":2}\n')
  expect(readdirSync(join(d, 'deep'))).toEqual(['goals.json'])
  symlinkSync(p, join(d, 'link.json'))
  await writeAtomic(join(d, 'link.json'), '{"a":3}\n')
  expect(readFileSync(p, 'utf8')).toBe('{"a":3}\n')
})

// What Codex leaves after its own TOML rewrite: no comments, its new table after ours.
const stripComments = (t: string) => t.split('\n').filter(l => !l.startsWith('#')).join('\n')
test('init: config.toml is matched by its tables, so a Codex rewrite that drops the markers neither duplicates nor survives --remove', async () => {
  const { home, setup, dataDir } = homeWithConfigs()
  const codex = { ...setup, agents: ['codex'] as Setup['agents'], aliases: false }
  const toml = join(home, '.codex/config.toml')
  await apply((await plan(edits(codex))).changes, dataDir)
  writeFileSync(toml, stripComments(readFileSync(toml, 'utf8')) + '\n[mcp_servers.zzz]\ncommand = "echo"\n')
  await apply((await plan(edits({ ...codex, node: '/new/node' }))).changes, dataDir)
  const twice = readFileSync(toml, 'utf8')
  expect(twice.match(/^\[mcp_servers\.northstar\]$/gm)).toHaveLength(1)
  expect(twice.match(/^\[mcp_servers\.northstar\.tools\.update_goals\]$/gm)).toHaveLength(1)
  expect(twice).toContain('command = "/new/node"')
  expect(twice).toStartWith('model = "gpt-5"\n\n[mcp_servers.other]\ncommand = "other"\n\n[mcp_servers.zzz]\ncommand = "echo"\n')
  expect((await plan(edits({ ...codex, node: '/new/node' }))).changes).toEqual([])
  writeFileSync(toml, stripComments(readFileSync(toml, 'utf8')))
  await remove(dataDir)
  expect(readFileSync(toml, 'utf8')).toBe('model = "gpt-5"\n\n[mcp_servers.other]\ncommand = "other"\n\n[mcp_servers.zzz]\ncommand = "echo"\n')
  expect(JSON.parse(readFileSync(join(home, '.codex/hooks.json'), 'utf8')).hooks.UserPromptSubmit).toEqual([{ hooks: [{ type: 'command', command: 'other' }] }])
})

test('init: tables Codex appends after ours with paths in their keys survive a re-run and --remove', async () => {
  const home = temp()
  mkdirSync(join(home, '.codex'))
  const toml = join(home, '.codex/config.toml')
  writeFileSync(toml, 'model = "gpt-5"\n')
  const setup: Setup = { home, codexHome: join(home, '.codex'), node: '/n/node', script: '/n/northstar.js', agents: ['codex'], aliases: false }
  await apply((await plan(edits(setup))).changes, join(home, 'ns'))
  const trusted = `[projects."/home/u/repo"]\ntrust_level = "trusted"\n\n[projects.'C:\\Users\\u\\x']\ntrust_level = "trusted"\n`
  writeFileSync(toml, readFileSync(toml, 'utf8') + '\n' + trusted)
  await apply((await plan(edits({ ...setup, node: '/new/node' }))).changes, join(home, 'ns'))
  expect(readFileSync(toml, 'utf8')).toContain(trusted)
  await remove(join(home, 'ns'))
  expect(readFileSync(toml, 'utf8')).toBe(`model = "gpt-5"\n\n${trusted}`)
})

test('init: a hand-added northstar server is replaced, not duplicated; tables around it stay', async () => {
  const home = temp()
  mkdirSync(join(home, '.codex'))
  const toml = join(home, '.codex/config.toml')
  writeFileSync(toml, '[mcp_servers.a]\ncommand = "a"\n\n[mcp_servers."northstar"]\ncommand = "old"\nargs = [\n  "x",\n]\n\n# about b\n[mcp_servers.b]\ncommand = "b"\n')
  await apply((await plan(edits({ home, codexHome: join(home, '.codex'), node: '/n/node', script: '/n/northstar.js', agents: ['codex'], aliases: false }))).changes, join(home, 'ns'))
  const t = readFileSync(toml, 'utf8')
  expect(t).toStartWith('[mcp_servers.a]\ncommand = "a"\n\n# about b\n[mcp_servers.b]\ncommand = "b"\n\n# >>> northstar >>>\n[mcp_servers.northstar]\ncommand = "/n/node"')
  expect(t).not.toContain('"old"')
})

test('init --dir: run and watch read the folder init recorded; --remove takes the record away', () => {
  const w = world()
  const custom = join(w.root, 'custom')
  const env = { ...w.env, NORTHSTAR_DIR: '', CODEX_HOME: join(w.root, '.codex') }
  const go = (args: string[]) => spawnSync('bun', [MAIN, ...args], { cwd: w.work, env, encoding: 'utf8' })
  expect(go(['init', '--yes', '--agents', 'codex', '--dir', custom]).status).toBe(0)
  expect(readFileSync(join(w.root, '.northstar/data-dir'), 'utf8')).toBe(`${custom}\n`)
  expect(readFileSync(join(w.root, '.codex/config.toml'), 'utf8')).toContain(`NORTHSTAR_DIR = ${JSON.stringify(custom)}`)
  writeFileSync(join(w.root, 'rpc'), rpc(1, 'tools/call', { name: 'update_goals', arguments: { command: 'add @here Custom goal' } }) + '\n')
  spawnSync('bun', [MAIN, 'mcp'], { cwd: w.work, env: { ...env, NORTHSTAR_DIR: custom }, input: readFileSync(join(w.root, 'rpc'), 'utf8'), encoding: 'utf8' })
  expect(go(['watch', '--once']).stdout).toContain('Custom goal')
  expect(go(['init', '--yes', '--agents', 'codex']).stdout).toContain('already set up')
  go(['init', '--remove'])
  expect(existsSync(join(w.root, '.northstar/data-dir'))).toBe(false)
  expect(existsSync(join(w.root, '.codex/config.toml'))).toBe(false)
})

test('mcp: an empty command returns the current goals', () => {
  const w = world()
  const r = cli(w, ['mcp'], ['', 'add Card research', 'sub 1 Outline', ' '].map((c, i) => rpc(i, 'tools/call', { name: 'update_goals', arguments: { command: c } })).join('\n') + '\n')
  const text = r.stdout.trim().split('\n').map(l => JSON.parse(l).result.content[0].text)
  expect(text[0]).toBe('(no open goals)')
  expect(text[3]).toBe('a Card research [general] 0/1\n  a1 [ ] Outline')
})

const SKILL = '.codex/skills/ns/SKILL.md'
const COMMAND = '.gemini/commands/ns.toml'
test('init: $ns and /ns are installed for the chosen agents only, and --remove takes their folders away', async () => {
  for (const [agent, mine, other] of [['codex', SKILL, COMMAND], ['gemini', COMMAND, SKILL]] as const) {
    const home = temp()
    const setup: Setup = { home, codexHome: join(home, '.codex'), node: '/n/node', script: '/n/northstar.js', agents: [agent], aliases: false }
    await apply((await plan(edits(setup))).changes, join(home, 'ns'))
    expect([existsSync(join(home, mine)), existsSync(join(home, other))]).toEqual([true, false])
    expect((await plan(edits(setup))).changes).toEqual([])
    await remove(join(home, 'ns'))
    expect(existsSync(join(home, `.${agent}`))).toBe(false)
  }
})

test('init: the $ns skill has the frontmatter Codex needs; the /ns command is TOML whose prompt takes {{args}}', async () => {
  const { home, setup, dataDir } = homeWithConfigs()
  await apply((await plan(edits(setup))).changes, dataDir)
  expect(readFileSync(join(home, SKILL), 'utf8')).toMatch(/^---\nname: ns\ndescription: .+\n---\n/)
  const toml = Bun.TOML.parse(readFileSync(join(home, COMMAND), 'utf8')) as { prompt: string; description: string }
  expect(toml.prompt).toContain('<command>{{args}}</command>')
  expect(toml.description).toContain('/ns')
})

test('init: someone\'s own "ns" is never written over, and --remove leaves it', async () => {
  const { home, setup, dataDir } = homeWithConfigs()
  for (const p of [SKILL, COMMAND]) {
    mkdirSync(join(home, p, '..'), { recursive: true })
    writeFileSync(join(home, p), 'mine')
  }
  const before = snapshot(home)
  const r = await plan(edits(setup))
  expect(r.skipped).toHaveLength(2)
  expect(r.skipped[0]).toContain('you already have an "ns"')
  await apply(r.changes, dataDir)
  expect(readFileSync(join(home, SKILL), 'utf8')).toBe('mine')
  await remove(dataDir)
  expect(snapshot(home)).toEqual(before)
  // The shared folder both agents read counts as taken too.
  for (const p of [SKILL, COMMAND]) rmSync(join(home, p))
  mkdirSync(join(home, '.agents/skills/ns'), { recursive: true })
  expect((await plan(edits(setup))).skipped).toHaveLength(2)
})

test('init: an older ns file from init is backed up, replaced and restored; one the user took over stays', async () => {
  const { home, setup, dataDir } = homeWithConfigs()
  await apply((await plan(edits(setup))).changes, join(home, 'ns-other'))
  const skill = join(home, SKILL)
  const old = readFileSync(skill, 'utf8') + 'older\n'
  writeFileSync(skill, old)
  await apply((await plan(edits(setup))).changes, dataDir)
  expect(readFileSync(skill, 'utf8')).not.toContain('older')
  await remove(dataDir)
  expect(readFileSync(skill, 'utf8')).toBe(old)
  await apply((await plan(edits(setup))).changes, dataDir)
  writeFileSync(skill, 'mine now')
  expect((await plan(edits(setup))).skipped).toHaveLength(1)
  await remove(dataDir)
  expect(readFileSync(skill, 'utf8')).toBe('mine now')
})

test('init: over a setup made before $ns and /ns existed, a re-run adds only those and --remove restores every byte', async () => {
  const { home, setup, dataDir } = homeWithConfigs()
  const before = snapshot(home)
  const all = edits(setup)
  await apply((await plan(all.filter(e => e.kind !== 'codex-skill' && e.kind !== 'gemini-command'))).changes, dataDir)
  const second = await plan(all)
  expect(second.changes.map(c => c.edit.kind)).toEqual(['codex-skill', 'gemini-command'])
  await apply(second.changes, dataDir)
  await remove(dataDir)
  expect(snapshot(home)).toEqual(before)
  expect([existsSync(join(home, '.codex/skills')), existsSync(join(home, '.gemini/commands'))]).toEqual([false, false])
})

const call = (id: number, command: string) => rpc(id, 'tools/call', { name: 'update_goals', arguments: { command } })
// Its own process, started without waiting, so several write at the same moment.
const spawnMcp = async (w: ReturnType<typeof world>, commands: string[]) => {
  const p = Bun.spawn(['bun', MAIN, 'mcp'], { cwd: w.work, env: w.env, stdin: new Blob([commands.map((c, i) => call(i, c)).join('\n') + '\n']), stdout: 'pipe', stderr: 'pipe' })
  const text = await new Response(p.stdout).text()
  await p.exited
  return text.trim().split('\n').map(l => JSON.parse(l).result.content[0].text as string)
}

test('lock: eight processes writing at once lose no goal, tick, log line or logged item', async () => {
  const w = world()
  const N = 8
  const EACH = 10
  const ids = (n: number) => Array.from({ length: n }, (_, i) => i)
  await spawnMcp(w, ['add Shared', `sub 1 ${ids(N * EACH).map(i => `S${i + 1}`).join('; ')}`])
  const said = await Promise.all(ids(N).map(p => spawnMcp(w, ids(EACH).flatMap(i => [`add P${p}-${i}`, `tick 1.${p * EACH + i + 1}`, `did D${p}-${i}`]))))
  expect(said.flat().filter(t => !/^(goal add|sub done|logged today)/.test(t))).toEqual([])
  const s = JSON.parse(readFileSync(join(w.dir, 'goals.json'), 'utf8'))
  const names = (prefix: string) => ids(N).flatMap(p => ids(EACH).map(i => `${prefix}${p}-${i}`)).sort()
  expect(s.goals.slice(1).map((g: { text: string }) => g.text).sort()).toEqual(names('P'))
  expect(new Set(s.goals.map((g: { id: number }) => g.id)).size).toBe(N * EACH + 1)
  expect(s.goals[0].subs.filter((x: { done: boolean }) => !x.done)).toEqual([])
  const log = readdirSync(join(w.dir, 'log')).flatMap(f => readFileSync(join(w.dir, 'log', f), 'utf8').trim().split('\n').map(l => JSON.parse(l)))
  const logged = (type: string) => log.filter(e => e.type === type).map(e => e.text as string).sort()
  expect(logged('goal.add')).toEqual([...names('P'), 'Shared'].sort())
  expect(logged('sub.done')).toHaveLength(N * EACH)
  expect(logged('adhoc.done')).toEqual(names('D'))
}, 60_000)

test('lock: one left by a crashed process holds the others up for a few seconds only, and they still take turns', async () => {
  const w = world()
  mkdirSync(join(w.dir, 'lock'), { recursive: true })
  writeFileSync(join(w.dir, 'lock', '7'), 'held')
  const started = performance.now() // the wall clock can step back
  const said = await Promise.all([0, 1, 2, 3, 4, 5].map(p => spawnMcp(w, [`add P${p}`])))
  const took = performance.now() - started
  expect(said.flat().every(t => t.startsWith('goal add'))).toBe(true)
  expect(JSON.parse(readFileSync(join(w.dir, 'goals.json'), 'utf8')).goals).toHaveLength(6)
  expect(took).toBeGreaterThan(2500)
  expect(took).toBeLessThan(6000)
}, 60_000)

test('--help after any subcommand prints the usage and does nothing else', () => {
  const w = world()
  for (const args of [['init', '--yes', '--agents', 'codex,gemini', '--help'], ['init', '--remove', '-h'], ['watch', '--help'], ['run', '--help']]) {
    const r = cli(w, args)
    expect(r.status).toBe(0)
    expect(r.stdout).toStartWith('northstar: the goals pane')
  }
  expect(readdirSync(w.root)).toEqual(['shop'])
})

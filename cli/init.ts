import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { copyFile, mkdir, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline/promises'

import { dataDir } from '../hooks/store'
import { nodeIo, pointed, pointerOf, writeAtomic } from './io'

type Kind = 'dir' | 'codex-toml' | 'codex-hooks' | 'codex-md' | 'codex-skill' | 'gemini-settings' | 'gemini-md' | 'gemini-command' | 'rc'
// apply turns a file's text (null = no file) into the new text; undo takes Northstar's part out again.
type Edit = { kind: Kind; path: string; shows: string; apply: (before: string | null) => string | null }
type Record = { kind: Kind; path: string; existed: boolean; backup: string | null; hashAfter: string }
type Saved = { edits: Record[]; dirs: string[] }

export type Setup = { home: string; codexHome: string; pointer?: string; node: string; script: string; dir?: string; agents: ('codex' | 'gemini')[]; aliases: boolean; shell?: string }

const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const hash = (t: string | null) => createHash('sha256').update(t ?? '\0none').digest('hex')
const BRIEF = 'Northstar goals: call the update_goals tool when your work finishes a listed sub-task or moves a goal, and to log other finished work ("did ..."). Use it for standups ("yesterday", "today", "week").'

// A marked block at the end of a text file; a re-run swaps in the new body (a new node path, say).
const MARKS: Record<'hash' | 'md', [string, string]> = { hash: ['# >>> northstar >>>', '# <<< northstar <<<'], md: ['<!-- >>> northstar >>> -->', '<!-- <<< northstar <<< -->'] }
const addBlock = (style: 'hash' | 'md', body: string) => (before: string | null) => {
  const [b, e] = MARKS[style]
  const block = `${b}\n${body}\n${e}`
  if (before?.includes(b)) return before.replace(new RegExp(`${esc(b)}[\\s\\S]*?${esc(e)}`), () => block)
  const head = before ? `${before}${before.endsWith('\n') ? '' : '\n'}\n` : ''
  return `${head}${block}\n`
}
const dropBlock = (style: 'hash' | 'md', text: string) => {
  const [b, e] = MARKS[style]
  return text.replace(new RegExp(`\\n?${esc(b)}[\\s\\S]*?${esc(e)}\\n?`), '')
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// config.toml is found by its keys, not the markers: Codex rewrites the file and drops comments.
// ponytail: line scan, not a TOML parser; a line inside our own table that looks like `[a.b]` ends it early.
// A key is bare or quoted with anything inside, so Codex's [projects."/home/u/repo"] still ends our table.
const KEY = String.raw`(?:[\w-]+|"(?:[^"\\]|\\.)*"|'[^']*')`
const HEADER = new RegExp(String.raw`^\s*\[\[?\s*${KEY}(?:\s*\.\s*${KEY})*\s*\]\]?\s*(#.*)?$`)
const OUR_TABLE = /^\s*\[\s*mcp_servers\s*\.\s*("northstar"|'northstar'|northstar)\s*[.\]]/
const dropToml = (text: string) => {
  const out: string[] = []
  let ours = false
  let held: string[] = [] // comments after our table belong to the next one
  for (const l of text.split('\n')) {
    if (MARKS.hash.includes(l.trim())) continue
    if (HEADER.test(l)) ours = OUR_TABLE.test(l)
    if (!ours) out.push(...held.splice(0), l)
    else if (/^\s*(#|$)/.test(l)) held.push(l)
    else held = []
  }
  return [...out, ...held].join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n+$/, '\n').replace(/^\n$/, '')
}
const tomlBlock = (body: string) => (before: string | null) => {
  const rest = dropToml(before ?? '').replace(/\s+$/, '')
  return `${rest ? `${rest}\n\n` : ''}${MARKS.hash[0]}\n${body}\n${MARKS.hash[1]}\n`
}

// JSON settings: parse, change, write back; left byte for byte when Northstar's entries are already as wanted.
// Our hook by what it runs, wherever the script lives (an npm bin, a checkout); a Gemini hook also by its name.
const ours = (g: any) => (g?.hooks ?? []).some((h: any) => h?.name === 'northstar' || /northstar.*\shook (codex|gemini)$/.test(h?.command ?? ''))
const jsonEdit = (fn: (o: any) => void) => (before: string | null) => {
  const o = before?.trim() ? JSON.parse(before) : {}
  const was = JSON.stringify(o)
  fn(o)
  return JSON.stringify(o) === was ? before : JSON.stringify(o, null, 2) + '\n'
}
const addHook = (o: any, event: string, hook: object) => {
  o.hooks ??= {}
  o.hooks[event] = [...(o.hooks[event] ?? []).filter((g: any) => !ours(g)), { hooks: [hook] }]
}
const dropHook = (o: any, event: string) => {
  if (!o.hooks?.[event]) return
  o.hooks[event] = o.hooks[event].filter((g: any) => !ours(g))
  if (!o.hooks[event].length) delete o.hooks[event]
  if (!Object.keys(o.hooks).length) delete o.hooks
}

// A file that is all ours, known by OURS; someone's own "ns" there, or a rival that answers to the same name, is left alone.
const OURS = 'Written by northstar init. Delete this line to keep your own version.'
class Taken extends Error {}
const ownFile = (path: string, body: string, rivals: string[]) => (before: string | null) => {
  const taken = before !== null && !before.includes(OURS) ? path : rivals.find(r => existsSync(r))
  if (taken) throw new Taken(`you already have an "ns" at ${taken}, so ${path} was left alone`)
  return body
}
const NS_RULES = `Pass that text exactly as typed: do not reword it, split it or act on it yourself. If there is no text, pass an empty command, which returns the current goals.
Then show the result as it is. If part of it is instructions for you (the text after POST, or the result of "work" or "pull"), follow them instead of showing them.`
const SKILL = `---
name: ns
description: Run a Northstar goals command. Use only when the user types $ns, as in "$ns add Write docs", "$ns tick 3.1" or "$ns yesterday".
---

<!-- ${OURS} -->
Call the update_goals tool of the northstar server once, with everything the user typed after $ns as its command.
${NS_RULES}
`
const COMMAND = `# ${OURS}
description = "Northstar goals: /ns add Write docs, /ns tick 3.1, /ns yesterday"
prompt = '''
Call the update_goals tool of the northstar server once, with the text between the command tags as its command.
<command>{{args}}</command>
${NS_RULES}
'''
`

export function edits(s: Setup): Edit[] {
  const env = s.dir ? `NORTHSTAR_DIR=${sh(s.dir)} ` : ''
  const cmd = (agent: string) => `${env}${sh(s.node)} ${sh(s.script)} hook ${agent}`
  // Codex and Gemini both read this folder, so an "ns" there answers in either.
  const shared = `${s.home}/.agents/skills/ns`
  const out: Edit[] = []
  if (s.dir && s.pointer) out.push({ kind: 'dir', path: s.pointer, shows: s.dir, apply: () => `${s.dir}\n` })
  if (s.agents.includes('codex')) {
    const toml = [
      '[mcp_servers.northstar]',
      `command = ${JSON.stringify(s.node)}`,
      `args = [${JSON.stringify(s.script)}, "mcp"]`,
      // Codex passes the server only the variables named here.
      'env_vars = ["NORTHSTAR_SESSION", "NORTHSTAR_DIR", "NORTHSTAR_WORK_WEEK", "NORTHSTAR_PARK_DAYS"]',
      ...(s.dir ? [`env = { NORTHSTAR_DIR = ${JSON.stringify(s.dir)} }`] : []),
      // Without this Codex asks before every goals update, and `codex exec` refuses them.
      '[mcp_servers.northstar.tools.update_goals]',
      'approval_mode = "approve"',
    ].join('\n')
    const hook = { type: 'command', command: cmd('codex') }
    // Codex's older skills folder (0.171 still reads it), not ~/.agents/skills: Gemini lists those as slash commands too, and renames both when /ns is there twice.
    const skill = `${s.codexHome}/skills/ns/SKILL.md`
    out.push(
      { kind: 'codex-toml', path: `${s.codexHome}/config.toml`, shows: toml, apply: tomlBlock(toml) },
      { kind: 'codex-hooks', path: `${s.codexHome}/hooks.json`, shows: JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [hook] }] } }), apply: jsonEdit(o => addHook(o, 'UserPromptSubmit', hook)) },
      { kind: 'codex-md', path: `${s.codexHome}/AGENTS.md`, shows: BRIEF, apply: addBlock('md', BRIEF) },
      { kind: 'codex-skill', path: skill, shows: SKILL, apply: ownFile(skill, SKILL, [shared]) },
    )
  }
  if (s.agents.includes('gemini')) {
    // trust: no confirmation on each goals update; the server has that one tool and writes only the goals folder.
    const server = { command: s.node, args: [s.script, 'mcp'], trust: true, ...(s.dir ? { env: { NORTHSTAR_DIR: s.dir } } : {}) }
    const hook = { name: 'northstar', type: 'command', command: cmd('gemini'), timeout: 5000 }
    const settings = (o: any) => {
      ;(o.mcpServers ??= {}).northstar = server
      addHook(o, 'BeforeAgent', hook)
    }
    const command = `${s.home}/.gemini/commands/ns.toml`
    out.push(
      { kind: 'gemini-settings', path: `${s.home}/.gemini/settings.json`, shows: JSON.stringify({ mcpServers: { northstar: server }, hooks: { BeforeAgent: [{ hooks: [hook] }] } }), apply: jsonEdit(settings) },
      { kind: 'gemini-md', path: `${s.home}/.gemini/GEMINI.md`, shows: BRIEF, apply: addBlock('md', BRIEF) },
      { kind: 'gemini-command', path: command, shows: COMMAND, apply: ownFile(command, COMMAND, [shared, `${s.home}/.gemini/skills/ns`]) },
    )
  }
  if (s.aliases && s.agents.length) {
    const fns = s.agents.map(a => `${a}() { ${sh(s.node)} ${sh(s.script)} run ${a} "$@"; }`).join('\n')
    out.push({ kind: 'rc', path: `${s.home}/${s.shell?.endsWith('zsh') ? '.zshrc' : '.bashrc'}`, shows: fns, apply: addBlock('hash', fns) })
  }
  return out
}

// Takes Northstar's part out of a file someone changed after init.
function undo(kind: Kind, text: string): string | null {
  if (kind === 'dir') return null
  if (kind === 'codex-skill' || kind === 'gemini-command') return text.includes(OURS) ? null : text
  if (kind === 'codex-toml') return dropToml(text)
  if (kind === 'rc') return dropBlock('hash', text)
  if (kind === 'codex-md' || kind === 'gemini-md') return dropBlock('md', text)
  const o = JSON.parse(text)
  if (kind === 'codex-hooks') dropHook(o, 'UserPromptSubmit')
  else {
    dropHook(o, 'BeforeAgent')
    if (o.mcpServers) delete o.mcpServers.northstar
    if (o.mcpServers && !Object.keys(o.mcpServers).length) delete o.mcpServers
  }
  return JSON.stringify(o, null, 2) + '\n'
}

const readOr = async (p: string) => (existsSync(p) ? readFile(p, 'utf8') : null)

export type Change = { edit: Edit; before: string | null; after: string }
// What would change; a file that fails to parse is skipped with the snippet to add by hand, and someone's own "ns" is skipped.
export async function plan(list: Edit[]): Promise<{ changes: Change[]; skipped: string[] }> {
  const changes: Change[] = []
  const skipped: string[] = []
  for (const edit of list) {
    const before = await readOr(edit.path)
    try {
      const after = edit.apply(before)
      if (after !== null && after !== before) changes.push({ edit, before, after })
    } catch (e) {
      skipped.push(e instanceof Taken ? e.message : `${edit.path} could not be read as JSON (comments?). Add this by hand:\n${edit.shows}`)
    }
  }
  return { changes, skipped }
}

// Back up, write, and record each file so --remove can put it back byte for byte.
export async function apply(changes: Change[], dataDir: string, stamp = new Date().toISOString().replace(/[:.]/g, '-')): Promise<void> {
  const savedPath = `${dataDir}/init.json`
  const saved: Saved = existsSync(savedPath) ? JSON.parse(await readFile(savedPath, 'utf8')) : { edits: [], dirs: [] }
  const backups = `${dataDir}/init-backup/${stamp}`
  for (const { edit, before, after } of changes) {
    const old = saved.edits.find(r => r.path === edit.path)
    let backup: string | null = null
    if (before !== null && !old) {
      await mkdir(backups, { recursive: true })
      backup = `${backups}/${edit.kind}`
      await copyFile(edit.path, backup)
    }
    // Folders Northstar makes are noted so --remove can take them away again.
    for (let d = dirname(edit.path); !existsSync(d); d = dirname(d)) saved.dirs.push(d)
    await mkdir(dirname(edit.path), { recursive: true })
    await writeFile(edit.path, after)
    // Edited since the last init: the old backup would wipe those edits, so --remove falls back to undo.
    if (old && hash(before) !== old.hashAfter) Object.assign(old, { existed: before !== null, backup: null })
    if (old) old.hashAfter = hash(after)
    else saved.edits.push({ kind: edit.kind, path: edit.path, existed: before !== null, backup, hashAfter: hash(after) })
  }
  await writeAtomic(savedPath, JSON.stringify(saved, null, 2) + '\n')
}

export async function remove(dataDir: string): Promise<string[]> {
  const savedPath = `${dataDir}/init.json`
  if (!existsSync(savedPath)) return ['Nothing to remove: Northstar has not set anything up here.']
  const saved: Saved = JSON.parse(await readFile(savedPath, 'utf8'))
  const notes: string[] = []
  for (const r of [...saved.edits].reverse()) {
    const now = await readOr(r.path)
    if (hash(now) === r.hashAfter && (!r.existed || r.backup)) {
      if (r.backup) await copyFile(r.backup, r.path)
      else await unlink(r.path)
      notes.push(`restored ${r.path}`)
    } else if (now !== null) {
      try {
        const left = undo(r.kind, now)
        await (left === null ? unlink(r.path) : writeFile(r.path, left))
        notes.push(`${r.path} changed since init: took out only Northstar's part`)
      } catch {
        notes.push(`${r.path} changed since init and could not be read: take Northstar's part out by hand`)
      }
    }
  }
  // Deepest first, so a folder is empty by the time its turn comes.
  for (const d of saved.dirs.sort((a, b) => b.length - a.length)) if (existsSync(d) && !readdirSync(d).length) await rmdir(d)
  await unlink(savedPath)
  return notes
}

const has = (bin: string) => spawnSync(bin, ['--version'], { stdio: 'ignore' }).status === 0

async function ask(q: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const a = await rl.question(`${q} [y/N] `)
  rl.close()
  return /^y(es)?$/i.test(a.trim())
}

export async function init(args: string[], script: string): Promise<number> {
  const flag = (f: string) => args.includes(f)
  const value = (f: string) => (args.indexOf(f) >= 0 ? args[args.indexOf(f) + 1] : undefined)
  const io = nodeIo()
  // The undo record stays where --remove looks for it, not in the --dir folder.
  const recordDir = await dataDir(io, process.env.NORTHSTAR_DIR)
  if (flag('--remove')) return (await remove(recordDir)).forEach(n => console.log(n)), 0
  const home = process.env.HOME || homedir()
  const codexHome = process.env.CODEX_HOME || `${home}/.codex`
  const picked = value('--agents')?.split(',')
  const agents = (['codex', 'gemini'] as const).filter(a => (picked ? picked.includes(a) : has(a) || existsSync(a === 'codex' ? codexHome : `${home}/.gemini`)))
  if (!agents.length) return console.log('Found neither codex nor gemini. Install one, or pass --agents codex,gemini.'), 1
  // A re-run without --dir keeps the folder an earlier init chose.
  const dir = value('--dir') ?? (process.env.NORTHSTAR_DIR ? undefined : await pointed(io))
  const setup: Setup = { home, codexHome, pointer: await pointerOf(io), node: process.execPath, script, agents: [...agents], aliases: false, ...(dir ? { dir } : {}), ...(process.env.SHELL ? { shell: process.env.SHELL } : {}) }
  const { changes, skipped } = await plan(edits(setup))
  skipped.forEach(s => console.log(`skipped: ${s}\n`))
  for (const c of changes) console.log(`${c.before === null ? 'create' : 'edit'} ${c.edit.path}\n${c.edit.shows.replace(/^/gm, '  + ')}\n`)
  if (!changes.length) console.log(`Northstar is already set up for ${agents.join(' and ')}.`)
  const dry = flag('--dry-run')
  if (!dry && changes.length && (flag('--yes') || (await ask('Write these changes?')))) {
    await apply(changes, recordDir)
    console.log(`Done. Backups and the undo record are in ${recordDir}. Undo with: northstar init --remove`)
    if (agents.includes('codex')) console.log('Next: in Codex, run /hooks once and trust northstar. Commands: $ns add ..., $ns yesterday')
    if (agents.includes('gemini')) console.log('Next: Gemini starts the tool only in folders you trust (it asks on first open). Commands: /ns add ..., /ns yesterday')
  }
  if (flag('--aliases')) {
    const rc = await plan(edits({ ...setup, aliases: true }).filter(e => e.kind === 'rc'))
    for (const c of rc.changes) console.log(`${c.before === null ? 'create' : 'edit'} ${c.edit.path}\n${c.edit.shows.replace(/^/gm, '  + ')}\n`)
    if (!dry && rc.changes.length && (flag('--yes') || (await ask(`Make "${agents.join('" and "')}" open the goals pane each time?`)))) {
      await apply(rc.changes, recordDir)
      console.log('Open a new shell for the aliases to take effect.')
    }
  }
  return 0
}

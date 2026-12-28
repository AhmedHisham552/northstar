import { TITLE_MAX } from './model'
import type { Op, State } from './model'

export type Cmd =
  | { kind: 'op'; op: Op }
  | { kind: 'ops'; ops: Op[] }
  | { kind: 'summary'; period: 'yesterday' | 'today' | 'week' }
  | { kind: 'range'; from: string; to: string }
  | { kind: 'show'; label: string }
  | { kind: 'doneList' }
  | { kind: 'work'; items: WorkItem[]; mode?: Dispatch }
  | { kind: 'pullHow' }
  | { kind: 'help' }
  | { kind: 'error'; text: string }

export type Dispatch = 'agents' | 'workflow'
export type WorkItem = { goal: number; subs?: number[] }

const HELP: Cmd = { kind: 'help' }
const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d))
// '@general' → null (General); '@here' kept for register to resolve to the session's repo label.
const toLabel = (t: string) => (t.slice(1).toLowerCase() === 'general' ? null : t === '@here' ? '@here' : t.slice(1))
const split = (t: string) => t.split(';').map(x => x.trim()).filter(Boolean)
// A goal or step: '53', '#53' and '53.2' by number, 'a' and 'a2' by letter.
type Ref = { goal: number; sub?: number }
const REF = /^#?(?:(\d+)(?:\.(\d+))?|([a-z]{1,2})\.?(\d+)?)$/i

// s: the goals the letters belong to.
export function parse(args: string, s?: State): Cmd {
  let missing = ''
  const cmd = read(args, (t, probe) => {
    const m = t.match(REF)
    if (!m) return undefined
    const id = m[3] ? s?.letters?.[m[3].toLowerCase()] : Number(m[1])
    if (m[3] && !s?.goals.some(g => g.id === id)) return void (probe || (missing ||= m[3].toLowerCase()))
    const sub = m[2] ?? m[4]
    return id ? { goal: id, ...(sub === undefined ? {} : { sub: Number(sub) }) } : undefined
  })
  return missing ? { kind: 'error', text: `no goal ${missing}` } : cmd
}

// ref: what a word points at; with probe, an unknown letter is plain text rather than an error.
function read(args: string, ref: (t: string, probe?: boolean) => Ref | undefined): Cmd {
  const m = args.match(/["“](.*?)["”]/)
  const note = m?.[1]?.trim() || undefined
  const words = (m ? args.replace(m[0], '') : args).trim().split(/\s+/).filter(Boolean)
  const [cmd = '', a = '', b = ''] = words
  const withNote = <T extends object>(o: T) => (note ? { ...o, note } : o)
  const op = (o: Op): Cmd => ({ kind: 'op', op: o })

  if (!cmd) return HELP
  if (cmd === 'yesterday' || cmd === 'today' || cmd === 'week') return { kind: 'summary', period: cmd }
  if (cmd === 'done-list') return { kind: 'doneList' }
  if (['clear', 'history', 'list', 'help'].includes(cmd) || (words.length === 1 && (/^[a-z]$/i.test(cmd) || ref(cmd, true)))) return HELP // command words and bare goals, not goal names
  if (cmd === 'from') return isDate(a) && b === 'to' && isDate(words[3] ?? '') ? { kind: 'range', from: a, to: words[3]! } : HELP
  if (cmd.startsWith('@') && words.length === 1) return { kind: 'show', label: cmd.slice(1).toLowerCase() }

  // The command's goal or step, looked up only by commands that take one, so 'add a new page' stays text.
  const at = (f: (r: Ref) => Op | false): Cmd => {
    const r = ref(a)
    const o = r && f(r)
    return o ? op(o) : HELP
  }
  const refs = (ws: string[]) => {
    const all = ws.join(' ').split(/[\s,[\]]+/).filter(Boolean).map(t => ref(t))
    return all.length && all.every(r => !!r) ? (all as Ref[]) : undefined
  }
  // 'done a big refactor' is text that starts like a command: a letter there stands alone.
  const loose = /^#?[a-z]/i.test(a) && words.length > 2
  switch (cmd) {
    case 'work': {
      // Goals and/or sub-tasks: `work 1 3`, `work [1,3]`, `work 2.4 2.5 workflow`.
      const items: WorkItem[] = []
      let mode: Dispatch | undefined
      for (const t of words.slice(1).join(' ').split(/[\s,[\]]+/).filter(Boolean)) {
        if (t === 'workflow' || t === 'workflows') mode = 'workflow'
        else if (t === 'agents' || t === 'agent') mode = 'agents'
        else {
          const r = ref(t)
          if (!r) return HELP
          let item = items.find(i => i.goal === r.goal)
          if (!item) items.push((item = { goal: r.goal }))
          if (r.sub !== undefined) item.subs = [...(item.subs ?? []), r.sub]
        }
      }
      return items.length ? { kind: 'work', items, ...(mode ? { mode } : {}) } : HELP
    }
    case 'sub': {
      const texts = split(words.slice(2).join(' '))
      return at(r => r.sub === undefined && texts.length > 0 && { kind: 'sub', goal: r.goal, texts })
    }
    case 'tick':
      return at(r => r.sub !== undefined && withNote({ kind: 'tick' as const, goal: r.goal, sub: r.sub }))
    case 'done':
      return loose ? HELP : at(r => r.sub === undefined && withNote({ kind: 'done' as const, goal: r.goal }))
    case 'start':
    case 'stop': {
      if (cmd === 'stop' && words.length === 1) return { kind: 'ops', ops: [{ kind: 'stop' }] }
      const all = refs(words.slice(1))
      return all ? { kind: 'ops', ops: all.map(r => ({ kind: cmd, ...r })) } : HELP
    }
    case 'rm': {
      // One or many: `rm a`, `rm a, b`, `rm [a,b]`, `rm a b2`.
      const ops = refs(words.slice(1))?.map((r): Op => ({ kind: 'rm', ...r }))
      return !ops ? HELP : ops.length === 1 ? op(ops[0]!) : { kind: 'ops', ops }
    }
    case 'focus':
      return a === 'off' ? op({ kind: 'focus', goal: null, label: '@here' }) : loose ? HELP : at(r => r.sub === undefined && { kind: 'focus', goal: r.goal, label: '@here' })
    case 'yes':
      return words.length === 1 ? op({ kind: 'accept' }) : HELP
    case 'no':
      return words.length === 1 ? op({ kind: 'dismiss' }) : HELP
    case 'did': {
      // `did [@label] Rewrote the status sync`: ad-hoc work for Today, raw so quotes stay.
      const rest = args.trim().slice(3).trim().split(/\s+/).filter(Boolean)
      const label = rest[0]?.startsWith('@') ? toLabel(rest.shift()!) : '@here'
      return rest.length ? op({ kind: 'did', text: rest.join(' '), label }) : HELP
    }
    case 'offer': {
      // `offer [@label] Title`: Claude's goal card for new work; the user adds it from the pane.
      const rest = args.trim().slice(5).trim().split(/\s+/).filter(Boolean)
      const label = rest[0]?.startsWith('@') ? toLabel(rest.shift()!) : '@here'
      return rest.length ? op({ kind: 'offer', title: rest.join(' '), label }) : HELP
    }
    case 'wait': {
      // `wait a2 events from product`: blocked on someone else.
      const on = words.slice(2).join(' ')
      return on ? at(r => ({ kind: 'wait', ...r, on })) : HELP
    }
    case 'unwait':
      return words.length !== 2 ? HELP : at(r => ({ kind: 'unwait', ...r }))
    case 'up':
    case 'down':
    case 'top':
      return words.length !== 2 ? HELP : at(r => ({ kind: 'order', ...r, dir: cmd }))
    case 'pick':
      return words.length === 2 ? op({ kind: 'pick', key: a }) : HELP
    case 'pull': {
      // Bare `pull` asks how; Claude answers `pull Jira: PROJ-1 Title => a; PROJ-2 Title => new; PROJ-3 Epic => link a`.
      const raw = args.trim().slice(4).trim()
      if (!raw) return { kind: 'pullHow' }
      const m = raw.match(/^([^:]+):\s*(.+)$/s)
      if (!m) return HELP
      const items: { key: string; text: string; goal: number | null; link?: boolean }[] = []
      for (const part of split(m[2]!)) {
        const x = part.match(/^(\S+)\s+(.+?)\s*=>\s*(link\s+)?(#?(?:\d+|[a-z]{1,2})|new)$/i)
        const isNew = /^new$/i.test(x?.[4] ?? '')
        if (!x || (x[3] && isNew)) return HELP
        items.push({ key: x[1]!, text: x[2]!, goal: isNew ? null : ref(x[4]!)?.goal ?? null, ...(x[3] ? { link: true } : {}) })
      }
      return items.length ? op({ kind: 'pull', source: m[1]!.trim(), label: '@here', items }) : HELP
    }
    case 'undo':
      return words.length === 1 ? op({ kind: 'undo' }) : words.length === 2 && /^t?\d+$/i.test(a) ? op({ kind: 'undo', n: Number(a.replace(/t/i, '')) }) : HELP
    case 'group': {
      // `group Northstar improvements: t3, t4, t5`
      const m = args.trim().slice(5).match(/^(.+):\s*([t\d,\s[\]]+)$/i)
      const ids = (m?.[2] ?? '').split(/[\s,[\]]+/).filter(Boolean)
      return m && m[1]!.trim() && ids.length && ids.every(t => /^t?\d+$/i.test(t)) ? op({ kind: 'group', title: m[1]!.trim(), ids: ids.map(t => Number(t.replace(/t/i, ''))) }) : HELP
    }
    case 'rename': {
      // The new name is read from the raw line, so quotes in it are kept.
      const text = args.trim().split(/\s+/).slice(2).join(' ')
      return text ? at(r => ({ kind: 'rename', ...r, text })) : HELP
    }
    case 'tag':
    case 'move': {
      // `move a @work`, `move a, b @work`, `move [a,b] @general`.
      const to = words.at(-1) ?? ''
      const all = to.startsWith('@') ? refs(words.slice(1, -1)) : undefined
      if (!all || all.some(r => r.sub !== undefined)) return HELP
      const ops: Op[] = all.map(({ goal }) => ({ kind: 'tag', goal, label: toLabel(to) }))
      return ops.length === 1 ? op(ops[0]!) : { kind: 'ops', ops }
    }
  }
  if (words.length === 2 && /^\d+$/.test(a)) {
    const r = ref(cmd, !/^[a-z]$/i.test(cmd))
    if (r && r.sub === undefined) return op(withNote({ kind: 'progress', goal: r.goal, value: Number(a) }))
  }
  // Goals keep their quotes; `;` splits only a list of short names, so a pasted paragraph stays one goal.
  const rest = (cmd === 'add' ? args.trim().slice(3) : args).trim().split(/\s+/).filter(Boolean)
  const label = rest[0]?.startsWith('@') ? toLabel(rest.shift()!) : null
  const body = rest.join(' ')
  const parts = split(body)
  const texts = parts.every(t => t.length <= TITLE_MAX) ? parts : [body]
  return parts.length ? op({ kind: 'add', texts, label }) : HELP
}

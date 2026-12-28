import type { DoneItem, Goal, Pull, PullItem, State, Sub, Today } from '../types'

export type { DoneItem, Goal, Pull, PullItem, State, Sub, Today }
export type Event = {
  at: string
  type: string
  goal: number
  sub?: number
  label: string | null
  text: string
  from?: number
  to?: number
  note?: string
  open?: string[]
  key?: string
}
export type Op =
  | { kind: 'add'; texts: string[]; label: string | null; details?: (string | undefined)[] }
  | { kind: 'sub'; goal: number; texts: string[] }
  | { kind: 'tick'; goal: number; sub: number; note?: string; done?: boolean }
  | { kind: 'progress'; goal: number; value: number; note?: string }
  | { kind: 'done'; goal: number; note?: string }
  | { kind: 'rm'; goal: number; sub?: number }
  // session: the Claude session whose NOW this is; without one, only the label's default changes.
  | { kind: 'focus'; goal: number | null; label: string | null; session?: string }
  | { kind: 'alive'; session: string; label: string }
  | { kind: 'leave'; session: string }
  | { kind: 'tag'; goal: number; label: string | null }
  | { kind: 'rename'; goal: number; sub?: number; text: string; detail?: string }
  | { kind: 'did'; text: string; label: string | null }
  // n and ids: the numbers shown under Done today (t3 is 3).
  | { kind: 'undo'; n?: number }
  | { kind: 'group'; title: string; ids: number[] }
  | { kind: 'offer'; title: string; label: string | null }
  | { kind: 'accept'; card?: Card; session?: string }
  | { kind: 'dismiss'; card?: Card }
  | { kind: 'wait'; goal: number; sub?: number; on: string }
  | { kind: 'unwait'; goal: number; sub?: number }
  // among: the goal (or sub-task) ids shown next to it in the pane, so a move skips the ones not shown there.
  | { kind: 'order'; goal: number; sub?: number; dir: 'up' | 'down' | 'top'; among?: number[] }
  | { kind: 'pull'; source: string; label: string | null; items: { key: string; text: string; goal: number | null; link?: boolean }[] }
  | { kind: 'pick'; key: string }
  | { kind: 'mark'; what: 'nudged' | 'pulled' }
  | { kind: 'start'; goal: number; sub?: number }
  | { kind: 'stop'; goal?: number; sub?: number }

export type Card = 'group' | 'offer' | 'pull'
type Result = { state: State; events: Event[] } | { error: string }

// Longer goal names get a short title, with the full text kept as the goal's detail.
export const TITLE_MAX = 60

export const emptyState = (): State => ({ version: 2, nextId: 1, focus: {}, goals: [] })

// No i, l, o (they look like digits) and no t (used for Done today).
const ONE = [...'abcdefghjkmnpqrsuvwxyz']
const TWO = ONE.flatMap(a => ONE.map(b => a + b)).filter(c => !['rm', 'up'].includes(c)) // command words

// What people see and type for a goal ('a') or a step ('a2'); '#53' and '53.2' where the goal has no letter.
export function nameOf(s: State, goal: number, sub?: number): string {
  const letter = Object.entries(s.letters ?? {}).find(([, id]) => id === goal)?.[0]
  return letter ? `${letter}${sub ?? ''}` : sub === undefined ? `#${goal}` : `${goal}.${sub}`
}

// Gives every open goal a letter and every Done today item a number, where they have none (new ones, or a file an older version wrote).
// Worked out from the file alone and kept once given, so two panes never disagree.
export function named(s: State): State {
  const open = new Set(s.goals.filter(g => !g.doneAt).map(g => g.id))
  for (const id of open) {
    if (Object.values(s.letters ?? {}).includes(id)) continue
    // The next free one after the last handed out, so a freed letter rests before it is used again.
    const next = (codes: string[]) => {
      const i = codes.indexOf(s.lastLetter ?? '') + 1
      return [...codes.slice(i), ...codes.slice(0, i)].find(c => !open.has(s.letters?.[c] ?? 0))
    }
    const letter = next(ONE) ?? next(TWO)
    if (!letter) break // over 500 open goals: the rest keep their #number
    s.letters = { ...s.letters, [letter]: id }
    s.lastLetter = letter
  }
  let n = Math.max(0, ...(s.today?.items ?? []).map(i => i.n ?? 0))
  for (const i of s.today?.items ?? []) i.n ??= ++n
  return s
}

export const labelKey = (label: string | null) => label ?? 'general'
export const labelName = (s: State, label: string | null) => (label === null ? 'General' : s.names?.[label] ?? label)

export function progressOf(g: Goal): number {
  if (g.doneAt) return 100
  if (g.subs.length) return Math.round((g.subs.filter(s => s.done).length / g.subs.length) * 100)
  return g.progress ?? 0
}

export function glyph(p: number): string {
  if (p >= 100) return '✓'
  if (p >= 63) return '◕'
  if (p >= 38) return '◑'
  if (p >= 1) return '◔'
  return '○'
}

// Today's list, started fresh on a new day.
export function todayOf(s: State, at: string): Today {
  const day = at.slice(0, 10)
  if (s.today?.day !== day) s.today = { day, items: [] }
  return s.today
}

export const shownToday = (s: State, today: string) => (s.today?.day === today ? s.today : undefined)
const groupKey = (ids: number[]) => [...ids].sort((a, b) => a - b).join(',')
const offerKey = (title: string) => `offer:${title.trim().toLowerCase()}`

const STALE_MS = 8 * 60 * 60 * 1000

// In progress, unless the mark is older than 8 hours (work that was never closed).
export function isActive(s: State, key: string, nowMs: number): boolean {
  const since = s.active?.[key]
  return !!since && nowMs - Date.parse(since) < STALE_MS
}

// A session that hasn't prompted for 4 hours is a closed or forgotten tab; after a day it is dropped.
const LIVE_MS = 4 * 60 * 60 * 1000
const KEEP_MS = 24 * 60 * 60 * 1000

// Goals other live sessions are on, newest first, without the ones this session shows as NOW.
export function otherTabs(s: State, self: string | undefined, nowMs: number): number[] {
  const mine = self ? s.sessions?.[self]?.goal : undefined
  const ids = Object.entries(s.sessions ?? {})
    .filter(([id, x]) => id !== self && x.goal !== null && x.goal !== mine && nowMs - Date.parse(x.at) < LIVE_MS)
    .sort(([, a], [, b]) => b.at.localeCompare(a.at))
    .map(([, x]) => x.goal!)
  return [...new Set(ids)].filter(id => s.goals.some(g => g.id === id && !g.doneAt))
}

const setSession = (s: State, session: string | undefined, goal: number | null, at: string) => {
  if (!session) return
  const keep = Object.entries(s.sessions ?? {}).filter(([, x]) => Date.parse(at) - Date.parse(x.at) < KEEP_MS)
  s.sessions = { ...Object.fromEntries(keep), [session]: { goal, at } }
}

function unmark(s: State, key: string) {
  if (!s.active) return
  for (const k of Object.keys(s.active)) if (k === key || k.startsWith(`${key}.`)) delete s.active[k]
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)))

export type WorkWeek = 'sun-thu' | 'mon-fri'
export const workdays = (w: WorkWeek) => (w === 'mon-fri' ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4])
const dateOf = (day: string) => {
  const [y, m, d] = day.slice(0, 10).split('-').map(Number)
  return new Date(y!, m! - 1, d!)
}

// Working days after `from` up to and including `to`, so a weekend never makes a goal look stale.
export function workDaysBetween(from: string, to: string, w: WorkWeek): number {
  const days = workdays(w)
  let n = 0
  for (let d = dateOf(from), end = dateOf(to); d < end; ) {
    d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)
    if (days.includes(d.getDay())) n++
  }
  return n
}

export type Parked = { goal: Goal; why: 'waiting' | 'no next step' | 'idle'; days: number }

// Open goals with nothing to do next: waiting on someone, every sub-task done, or untouched for parkDays working days. A goal any live session has as NOW never parks.
export function parkedGoals(s: State, nowIds: number[], today: string, parkDays: number, w: WorkWeek): Parked[] {
  const out: Parked[] = []
  for (const g of s.goals) {
    if (g.doneAt || nowIds.includes(g.id)) continue
    const open = g.subs.filter(x => !x.done)
    const days = workDaysBetween(g.touchedAt ?? g.createdAt, today, w)
    const why = g.wait || (open.length && open.every(x => x.wait)) ? 'waiting' : g.subs.length && !open.length ? 'no next step' : days >= parkDays ? 'idle' : null
    if (why) out.push({ goal: g, why, days })
  }
  return out
}

// Every tracker key already in the goals, open or done, so a pull never adds a task twice.
export const trackedKeys = (s: State) => new Set(s.goals.flatMap(g => [g.key, ...g.subs.map(x => x.key)]).filter((k): k is string => !!k).map(k => k.toUpperCase()))

export function applyOp(input: State, op: Op, at: string): Result {
  const r = apply(named(structuredClone(input)), op, at)
  return 'error' in r ? r : { ...r, state: named(r.state) }
}

function apply(s: State, op: Op, at: string): Result {
  // Labels match case-insensitively; the first casing typed is kept for display.
  if ((op.kind === 'add' || op.kind === 'tag') && op.label) {
    const key = op.label.toLowerCase()
    if (op.label !== key && !s.names?.[key]) s.names = { ...s.names, [key]: op.label }
    op = { ...op, label: key }
  }
  const events: Event[] = []
  const log = (g: Goal, type: string, extra: Partial<Event> = {}) =>
    events.push({ at, type, goal: g.id, label: g.label, text: g.text, ...(g.key ? { key: g.key } : {}), ...extra })

  if (op.kind === 'add') {
    for (const [i, text] of op.texts.entries()) {
      const detail = op.details?.[i]
      const g: Goal = { id: s.nextId++, text, ...(detail ? { detail } : {}), label: op.label, progress: null, createdAt: at, doneAt: null, nextSub: 1, subs: [] }
      s.goals.push(g)
      log(g, 'goal.add')
    }
    return { state: s, events }
  }

  if (op.kind === 'did') {
    const id = s.nextLog ?? 1
    s.nextLog = id + 1
    todayOf(s, at).items.push({ id, text: op.text, label: op.label })
    events.push({ at, type: 'adhoc.done', goal: 0, sub: id, label: op.label, text: op.text })
    return { state: s, events }
  }

  // Removes a logged item (the newest when no id); the log keeps an adhoc.undo so summaries drop it too.
  if (op.kind === 'undo') {
    const t = todayOf(s, at)
    const item = op.n === undefined ? t.items.findLast(i => i.id !== undefined) : t.items.find(i => i.n === op.n)
    if (!item) return { error: op.n === undefined ? 'nothing logged today' : `no item t${op.n} today` }
    if (item.id === undefined) return { error: `t${op.n} is a finished goal or step, not logged work` }
    t.items = t.items.filter(i => i !== item)
    if (t.suggest?.ids.includes(item.id)) delete t.suggest
    events.push({ at, type: 'adhoc.undo', goal: 0, sub: item.id, label: item.label, text: item.text })
    return { state: s, events }
  }

  if (op.kind === 'group') {
    const t = todayOf(s, at)
    const bad = op.ids.find(n => !t.items.some(i => i.n === n && i.id !== undefined))
    if (bad !== undefined) return { error: `no logged item t${bad} today` }
    if (op.ids.length < 2) return { error: 'group needs at least 2 items' }
    const ids = op.ids.map(n => t.items.find(i => i.n === n)!.id!)
    if (t.dismissed?.includes(groupKey(ids))) return { error: 'that grouping was dismissed earlier' }
    t.suggest = { title: op.title, ids }
    return { state: s, events }
  }

  // A goal card Claude shows when new multi-step work matches no open goal; only the user's Add creates the goal.
  if (op.kind === 'offer') {
    const t = todayOf(s, at)
    const key = offerKey(op.title)
    if (t.dismissed?.includes(key)) return { error: 'that goal suggestion was dismissed earlier' }
    if (s.goals.some(g => !g.doneAt && offerKey(g.text) === key)) return { error: 'that goal is already open' }
    t.offer = { title: op.title, label: op.label }
    return { state: s, events }
  }

  if (op.kind === 'mark') {
    s[op.what] = at.slice(0, 10)
    return { state: s, events }
  }

  // Claude's pull: tasks from the tracker for a card; keys already tracked are left out.
  if (op.kind === 'pull') {
    const known = trackedKeys(s)
    const open = (id: number | null) => s.goals.find(g => g.id === id && !g.doneAt)
    // A link only fits an open goal with no key yet; a task whose goal is gone becomes a new goal.
    const items = op.items
      .filter(i => !known.has(i.key.toUpperCase()) && (!i.link || (open(i.goal) && !open(i.goal)!.key)))
      .map(i => ({ ...i, goal: open(i.goal) ? i.goal : null }))
    if (!items.length) return { error: `nothing new from ${op.source}: every task is already in your goals` }
    s.pull = { source: op.source, label: op.label, items }
    return { state: s, events }
  }

  if (op.kind === 'pick') {
    const item = s.pull?.items.find(i => i.key.toUpperCase() === op.key.toUpperCase())
    if (!item) return { error: `no ${op.key} on the pull card` }
    item.skip = !item.skip
    return { state: s, events }
  }

  // yes/no without a card act on the grouping card first, then the goal card, then the pull card.
  const card: Card | undefined =
    op.kind === 'accept' || op.kind === 'dismiss'
      ? op.card ?? (s.today?.suggest ? 'group' : s.today?.offer && shownToday(s, at.slice(0, 10)) ? 'offer' : s.pull ? 'pull' : 'group')
      : undefined
  if (card === 'pull') {
    const p = s.pull
    if (!p) return { error: op.kind === 'accept' ? 'nothing to accept' : 'nothing to dismiss' }
    delete s.pull
    if (op.kind === 'dismiss') return { state: s, events }
    for (const i of p.items.filter(x => !x.skip)) {
      const g = i.goal === null ? undefined : s.goals.find(x => x.id === i.goal && !x.doneAt)
      if (g && i.link) {
        g.key = i.key
        g.touchedAt = at
        log(g, 'goal.link')
      } else if (g) {
        const sub = { id: g.nextSub++, text: i.text, done: false, key: i.key }
        g.subs.push(sub)
        g.touchedAt = at
        log(g, 'sub.add', { sub: sub.id, text: sub.text })
      } else {
        const n: Goal = { id: s.nextId++, text: i.text, key: i.key, label: p.label, progress: null, createdAt: at, doneAt: null, nextSub: 1, subs: [] }
        s.goals.push(n)
        log(n, 'goal.add')
      }
    }
    return { state: s, events }
  }

  if (card === 'offer' && s.today?.offer && shownToday(s, at.slice(0, 10))) {
    const t = s.today
    const o = t.offer!
    delete t.offer
    if (op.kind === 'dismiss') {
      t.dismissed = [...(t.dismissed ?? []), offerKey(o.title)]
      return { state: s, events }
    }
    const g: Goal = { id: s.nextId++, text: o.title, label: o.label, progress: null, createdAt: at, doneAt: null, nextSub: 1, subs: [] }
    s.goals.push(g)
    s.focus[labelKey(o.label)] = g.id
    if (op.kind === 'accept') setSession(s, op.session, g.id, at)
    log(g, 'goal.add')
    return { state: s, events }
  }

  if (op.kind === 'dismiss') {
    const t = todayOf(s, at)
    if (!t.suggest) return { error: 'nothing to dismiss' }
    t.dismissed = [...(t.dismissed ?? []), groupKey(t.suggest.ids)]
    delete t.suggest
    return { state: s, events }
  }

  // Accepting a grouping files the ad-hoc items as a finished goal's ticked sub-tasks; adding a sub-task reopens it.
  if (op.kind === 'accept') {
    const t = todayOf(s, at)
    if (!t.suggest) return { error: 'nothing to accept' }
    const items = t.suggest.ids.map(id => t.items.find(i => i.id === id)).filter((i): i is DoneItem => !!i)
    const subs = items.map((i, n) => ({ id: n + 1, text: i.text, done: true }))
    const g: Goal = { id: s.nextId++, text: t.suggest.title, label: items[0]?.label ?? null, progress: null, createdAt: at, doneAt: at, nextSub: subs.length + 1, subs }
    s.goals.push(g)
    log(g, 'goal.add')
    for (const x of subs) log(g, 'sub.add', { sub: x.id, text: x.text })
    for (const x of subs) log(g, 'sub.done', { sub: x.id, text: x.text })
    log(g, 'adhoc.group', { open: t.suggest.ids.map(String) })
    log(g, 'goal.done')
    t.items = [...t.items.filter(i => !t.suggest!.ids.includes(i.id ?? -1)), { ref: `#${g.id}`, text: g.text, label: g.label }]
    delete t.suggest
    return { state: s, events }
  }

  if (op.kind === 'stop' && op.goal === undefined) {
    s.active = {}
    return { state: s, events }
  }

  // A new session starts with no NOW; Claude picks one from the conversation.
  if (op.kind === 'alive') {
    setSession(s, op.session, s.sessions?.[op.session]?.goal ?? null, at)
    return { state: s, events }
  }
  if (op.kind === 'leave') {
    if (s.sessions) delete s.sessions[op.session]
    return { state: s, events }
  }

  if (op.kind === 'focus' && op.goal === null) {
    delete s.focus[labelKey(op.label)]
    setSession(s, op.session, null, at)
    return { state: s, events }
  }

  const g = s.goals.find(x => x.id === op.goal)
  if (!g) return { error: `no goal ${nameOf(s, op.goal!)}` }

  // A sub-task's number is its place under the goal; the log keeps old:new so history replays.
  const renumber = (g: Goal) => {
    const moved = g.subs.map((x, i) => [x.id, i + 1] as const).filter(([a, b]) => a !== b)
    if (!moved.length) return
    const active = { ...s.active }
    for (const [a] of moved) for (const k of Object.keys(active)) if (k === `${g.id}.${a}`) delete s.active![k]
    for (const [a, b] of moved) if (active[`${g.id}.${a}`]) s.active = { ...s.active, [`${g.id}.${b}`]: active[`${g.id}.${a}`]! }
    // Done today points at steps by number too.
    const refs = new Map(moved.map(([a, b]) => [`${g.id}.${a}`, `${g.id}.${b}`]))
    for (const i of s.today?.items ?? []) if (i.ref) i.ref = refs.get(i.ref) ?? i.ref
    for (const [i, x] of g.subs.entries()) x.id = i + 1
    g.nextSub = g.subs.length + 1
    log(g, 'sub.renumber', { note: moved.map(([a, b]) => `${a}:${b}`).join(',') })
  }
  const done = (ref: string, text: string) => todayOf(s, at).items.push({ ref, text, label: g.label })
  const undone = (ref: string) => {
    if (s.today) s.today.items = s.today.items.filter(i => i.ref !== ref)
  }
  const finish = (note?: string) => {
    g.doneAt = at
    done(`#${g.id}`, g.text)
    unmark(s, String(g.id))
    const open = g.subs.filter(x => !x.done).map(x => x.text)
    log(g, 'goal.done', { ...(note ? { note } : {}), ...(open.length ? { open } : {}) })
  }
  const reopen = () => {
    g.doneAt = null
    undone(`#${g.id}`)
    log(g, 'goal.reopen')
  }

  switch (op.kind) {
    case 'sub':
      for (const text of op.texts) {
        const sub = { id: g.nextSub++, text, done: false }
        g.subs.push(sub)
        log(g, 'sub.add', { sub: sub.id, text })
      }
      if (g.doneAt) reopen()
      break
    case 'tick': {
      const sub = g.subs.find(x => x.id === op.sub)
      if (!sub) return { error: `no sub-task ${nameOf(s, g.id, op.sub)}` }
      // The pane sends the state it showed, so a stale pane can't undo another session's tick.
      if (op.done !== undefined && op.done === sub.done) return { state: s, events }
      sub.done = !sub.done
      if (sub.done) delete sub.wait
      if (sub.done) unmark(s, `${g.id}.${sub.id}`)
      if (sub.done) done(`${g.id}.${sub.id}`, sub.text)
      else undone(`${g.id}.${sub.id}`)
      log(g, sub.done ? 'sub.done' : 'sub.undone', { sub: sub.id, text: sub.text, ...(op.note ? { note: op.note } : {}) })
      if (sub.done && !g.doneAt && g.subs.every(x => x.done)) finish()
      if (!sub.done && g.doneAt) reopen()
      break
    }
    case 'progress': {
      if (g.subs.length) return { error: `goal ${nameOf(s, g.id)} has sub-tasks; tick them instead` }
      const from = progressOf(g)
      g.progress = clamp(op.value)
      if (g.progress < 100 && g.doneAt) reopen()
      log(g, 'goal.progress', { from, to: g.progress, ...(op.note ? { note: op.note } : {}) })
      if (g.progress === 100 && !g.doneAt) finish()
      break
    }
    case 'done':
      if (!g.doneAt) finish(op.note)
      break
    case 'rm':
      if (op.sub === undefined) {
        s.goals = s.goals.filter(x => x.id !== g.id)
        unmark(s, String(g.id))
        for (const k of Object.keys(s.focus)) if (s.focus[k] === g.id) delete s.focus[k]
        for (const x of Object.values(s.sessions ?? {})) if (x.goal === g.id) x.goal = null
        log(g, 'goal.remove')
      } else {
        const sub = g.subs.find(x => x.id === op.sub)
        if (!sub) return { error: `no sub-task ${nameOf(s, g.id, op.sub)}` }
        g.subs = g.subs.filter(x => x !== sub)
        unmark(s, `${g.id}.${sub.id}`)
        log(g, 'sub.remove', { sub: sub.id, text: sub.text })
      }
      break
    case 'focus': {
      // Now belongs to the session's label (passed in), so a goal from any label can be Now here.
      // The label keeps the last focus as the default for sessions that haven't picked one.
      const key = op.label ?? labelKey(g.label)
      const same = op.session ? s.sessions?.[op.session]?.goal === g.id : s.focus[key] === g.id
      s.focus[key] = g.id
      setSession(s, op.session, g.id, at)
      if (!same) log(g, 'goal.focus')
      break
    }
    case 'start':
    case 'stop': {
      if (op.sub !== undefined && !g.subs.some(x => x.id === op.sub)) return { error: `no sub-task ${nameOf(s, g.id, op.sub)}` }
      const key = op.sub === undefined ? String(g.id) : `${g.id}.${op.sub}`
      if (op.kind === 'stop') unmark(s, key)
      else if (!s.active?.[key]) s.active = { ...s.active, [key]: at }
      break
    }
    case 'rename': {
      if (op.sub === undefined) {
        g.text = op.text
        if (op.detail) g.detail = op.detail // a short new title keeps the old details
        log(g, 'goal.rename')
        break
      }
      const sub = g.subs.find(x => x.id === op.sub)
      if (!sub) return { error: `no sub-task ${nameOf(s, g.id, op.sub)}` }
      sub.text = op.text
      log(g, 'sub.rename', { sub: sub.id, text: sub.text })
      break
    }
    case 'wait':
    case 'unwait': {
      const sub = op.sub === undefined ? undefined : g.subs.find(x => x.id === op.sub)
      if (op.sub !== undefined && !sub) return { error: `no sub-task ${nameOf(s, g.id, op.sub)}` }
      const item: { wait?: { on: string; since: string } } = sub ?? g
      if (op.kind === 'wait') item.wait = { on: op.on, since: at }
      else if (!item.wait) return { error: `${nameOf(s, g.id, sub?.id)} is not waiting` }
      else delete item.wait
      log(g, `${sub ? 'sub' : 'goal'}.${op.kind}`, { ...(sub ? { sub: sub.id, text: sub.text } : {}), ...(op.kind === 'wait' ? { note: op.on } : {}) })
      break
    }
    case 'order': {
      // Sub-tasks move within their goal; goals within the open goals of their label (or the pane's list).
      const list: { id: number }[] = op.sub === undefined ? s.goals : g.subs
      const me = op.sub === undefined ? g : g.subs.find(x => x.id === op.sub)
      if (!me) return { error: `no sub-task ${nameOf(s, g.id, op.sub)}` }
      const near = op.sub !== undefined ? g.subs.filter(x => !op.among || op.among.includes(x.id)) : op.among ? op.among.flatMap(id => s.goals.filter(x => x.id === id)) : s.goals.filter(x => x.label === g.label && !x.doneAt)
      const at_ = near.indexOf(me as never)
      const to = op.dir === 'top' ? near[0] : near[at_ + (op.dir === 'up' ? -1 : 1)]
      const name = nameOf(s, g.id, op.sub)
      if (at_ < 0 || !to || to === me) return { error: `${name} can't move ${op.dir === 'top' ? 'higher' : op.dir}` }
      list.splice(list.indexOf(me), 1)
      list.splice(list.indexOf(to) + (op.dir === 'down' ? 1 : 0), 0, me)
      if (op.sub !== undefined) renumber(g)
      return { state: s, events }
    }
    case 'tag': {
      const old = labelKey(g.label)
      if (s.focus[old] === g.id) delete s.focus[old]
      g.label = op.label
      log(g, 'goal.label')
      break
    }
  }
  if (s.goals.includes(g)) g.touchedAt = at
  return { state: s, events }
}

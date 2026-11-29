import { glyph, labelKey, workDaysBetween, workdays } from './model'
import type { Event, WorkWeek } from './model'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number) => String(n).padStart(2, '0')

export const fmtDay = (d: Date) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

// Local time with its offset, so the date part is the user's own day.
export function localIso(d: Date): string {
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  return `${localDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
}

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

export type { WorkWeek }
export type Range = { from: Date; to: Date; title: string }



export function periodRange(kind: 'yesterday' | 'today' | 'week', now: Date, workWeek: WorkWeek): Range {
  const today = midnight(now)
  const end = new Date(now.getTime() + 1) // include what was logged this very millisecond
  if (kind === 'today') return { from: today, to: end, title: fmtDay(today) }
  if (kind === 'yesterday') {
    let day = addDays(today, -1)
    while (!workdays(workWeek).includes(day.getDay())) day = addDays(day, -1)
    return { from: day, to: addDays(day, 1), title: fmtDay(day) }
  }
  const first = workdays(workWeek)[0]!
  const start = addDays(today, -((today.getDay() - first + 7) % 7))
  return { from: start, to: end, title: `${fmtDay(start)} – ${fmtDay(today)}` }
}

export function dayRange(from: string, to: string): Range {
  const [a, b] = [from, to].map(s => {
    const [y, m, d] = s.split('-').map(Number)
    return new Date(y!, m! - 1, d!)
  })
  return { from: a!, to: addDays(b!, 1), title: `${fmtDay(a!)} – ${fmtDay(b!)}` }
}

type Wait = { on: string; since: string }
type Replayed = { text: string; label: string | null; manual: number; done: boolean; lastAt: string; wait?: Wait; subs: Map<number, { text: string; done: boolean; wait?: Wait }> }

function replay(events: Event[]) {
  const goals = new Map<number, Replayed>()
  const focus = new Map<string, number>()
  for (const e of events) {
    let g = goals.get(e.goal)
    if (e.type === 'goal.add' || (!g && e.goal > 0 && e.type !== 'goal.remove')) {
      g = { text: e.type === 'goal.add' ? e.text : `#${e.goal}`, label: e.label, manual: 0, done: false, lastAt: e.at, subs: new Map() }
      goals.set(e.goal, g)
    }
    if (!g) continue
    g.lastAt = e.at
    if (e.type.startsWith('goal.')) g.text = e.key ? `${e.text} (${e.key})` : e.text
    g.label = e.label
    switch (e.type) {
      case 'goal.progress': g.manual = e.to ?? g.manual; break
      case 'goal.done': g.done = true; break
      case 'goal.reopen': g.done = false; break
      case 'goal.remove': goals.delete(e.goal); break
      case 'goal.focus': focus.set(labelKey(e.label), e.goal); break
      case 'sub.add': g.subs.set(e.sub!, { text: e.text, done: false }); break
      case 'sub.done': case 'sub.undone': { const s = g.subs.get(e.sub!); if (s) { s.done = e.type === 'sub.done'; if (s.done) delete s.wait } break }
      case 'sub.wait': case 'sub.unwait': { const s = g.subs.get(e.sub!); if (s) s.wait = e.type === 'sub.wait' ? { on: e.note ?? '', since: e.at } : undefined; break }
      case 'goal.wait': g.wait = { on: e.note ?? '', since: e.at }; break
      case 'goal.unwait': g.wait = undefined; break
      case 'sub.remove': g.subs.delete(e.sub!); break
      case 'sub.renumber': {
        const to = new Map((e.note ?? '').split(',').map(p => p.split(':').map(Number) as [number, number]))
        g.subs = new Map([...g.subs].map(([k, v]) => [to.get(k) ?? k, v] as [number, typeof v]).sort((a, b) => a[0] - b[0]))
        break
      }
      case 'sub.rename': { const s = g.subs.get(e.sub!); if (s) s.text = e.text; break }
    }
  }
  return { goals, focus }
}

const pct = (g: Replayed) => (g.done ? 100 : g.subs.size ? Math.round(([...g.subs.values()].filter(s => s.done).length / g.subs.size) * 100) : g.manual)
const amount = (g: Replayed) => (g.subs.size ? `${[...g.subs.values()].filter(s => s.done).length}/${g.subs.size}` : `${pct(g)}%`)

type Line = { label: string | null; text: string; note?: string }

function render(sections: [string, Line[]][]): string[] {
  const out: string[] = []
  for (const [name, lines] of sections) {
    lines.forEach((l, i) => {
      out.push(`${(i === 0 ? name : '').padEnd(12)}${l.text}`)
      if (l.note) out.push(`${' '.repeat(16)}${l.note}`)
    })
  }
  return out
}

export type Park = { days: number; workWeek: WorkWeek }

export function summarize(events: Event[], from: Date, to: Date, title: string, byLabel: boolean, park: Park = { days: 3, workWeek: 'sun-thu' }): string {
  const t = (e: Event) => Date.parse(e.at)
  const inRange = events.filter(e => t(e) >= from.getTime() && t(e) < to.getTime())
  if (!inRange.length) return `Nothing logged for ${title}.`
  const start = replay(events.filter(e => t(e) < from.getTime()))
  const end = replay(events.filter(e => t(e) < to.getTime()))
  const touched = new Set(inRange.map(e => e.goal))

  const open = [...start.goals.values()].filter(g => !g.done)
  const focusText = [...start.focus.values()].map(id => start.goals.get(id)?.text).filter(Boolean).join(', ')
  const planned: Line[] = [{ label: null, text: `${open.length} goals open${focusText ? `, focus: ${focusText}` : ''}` }]

  // Each goal and sub-task counts by its last change in the period: ticked, unticked and ticked again is one tick.
  const last = new Map<string, Event>()
  for (const e of inRange) if (/^(sub\.(done|undone)|goal\.(done|reopen))$/.test(e.type)) last.set(e.type.startsWith('sub') ? `${e.goal}.${e.sub}` : `${e.goal}`, e)
  const finished = [...last.values()].filter(e => e.type === 'sub.done' || e.type === 'goal.done')
  // Done sub-tasks sit under their goal; the goal line shows a tick, or how far it got.
  const done: Line[] = []
  const grouped = new Set<number>()
  for (const id of [...new Set(finished.map(e => e.goal))]) {
    const g = end.goals.get(id)
    const own = finished.find(e => e.goal === id && e.type === 'goal.done')
    const subs = finished.filter(e => e.goal === id && e.type === 'sub.done')
    const text = g?.text ?? own?.text ?? `#${id}`
    const head = own ? `✓ ${text}` : g ? `${glyph(pct(g))} ${text}  ${amount(g)}` : text
    done.push({ label: g?.label ?? own?.label ?? null, text: head, ...(own?.note ? { note: own.note } : {}) })
    for (const e of subs) done.push({ label: e.label, text: `  ✓ ${e.text}`, ...(e.note ? { note: e.note } : {}) })
    grouped.add(id)
  }

  // Ad-hoc work, unless it was later grouped under a goal (then it shows as that goal's sub-tasks).
  const filed = new Set(events.filter(e => e.type === 'adhoc.group' && t(e) < to.getTime()).flatMap(e => e.open ?? []))
  for (const e of events) if (e.type === 'adhoc.undo') filed.add(String(e.sub))
  for (const e of inRange) if (e.type === 'adhoc.done' && !filed.has(String(e.sub))) done.push({ label: e.label, text: `· ${e.text}` })

  const moved: Line[] = []
  const still: Line[] = []
  const waiting: Line[] = []
  const parked: Line[] = []
  const lastDay = localDay(new Date(to.getTime() - 1))
  const days = (at: string) => workDaysBetween(at, lastDay, park.workWeek)
  for (const [id, g] of [...end.goals.entries()].sort((a, b) => a[0] - b[0])) {
    if (g.done) continue
    // Blockers show under WAITING; goals with nothing to do next under PARKED, both out of STILL OPEN.
    const open = [...g.subs.entries()].filter(([, s]) => !s.done)
    if (g.wait) waiting.push({ label: g.label, text: `• #${id} ${g.text}`, note: `on ${g.wait.on}, ${days(g.wait.since)}d` })
    for (const [n, s] of open) if (s.wait) waiting.push({ label: g.label, text: `• ${id}.${n} ${s.text}`, note: `on ${s.wait.on}, ${days(s.wait.since)}d` })
    const blocked = !!g.wait || (open.length > 0 && open.every(([, s]) => s.wait))
    if (blocked) continue
    const before = start.goals.get(id)
    const a = before ? pct(before) : 0
    const b = pct(g)
    if (grouped.has(id)) continue
    const idle = days(g.lastAt)
    if ((g.subs.size && !open.length) || idle >= park.days) {
      parked.push({ label: g.label, text: `• #${id} ${g.text}`, note: g.subs.size && !open.length ? `no next step, ${idle}d` : `untouched for ${idle}d` })
      continue
    }
    if (touched.has(id) && b > a) {
      const note = inRange.filter(e => e.goal === id && e.type === 'goal.progress' && e.note).map(e => e.note).join('; ')
      moved.push({ label: g.label, text: `${glyph(a)}→${glyph(b)} ${g.text}  ${before ? amount(before) : '0%'} → ${amount(g)}`, ...(note ? { note } : {}) })
    } else still.push({ label: g.label, text: g.text })
  }

  const sections = (keep: (l: Line) => boolean): [string, Line[]][] =>
    ([['DONE', done.filter(keep)], ['MOVED', moved.filter(keep)], ['STILL OPEN', still.filter(keep)], ['WAITING', waiting.filter(keep)], ['PARKED', parked.filter(keep)]] as [string, Line[]][]).filter(([, l]) => l.length)

  if (!byLabel) return [title, ...render([['PLANNED', planned], ...sections(() => true)])].join('\n')
  const labels = [...new Set([...done, ...moved, ...still].map(l => l.label))].sort((x, y) => (x === null ? 1 : y === null ? -1 : x.localeCompare(y)))
  const out = [title, ...render([['PLANNED', planned]])]
  for (const label of labels) out.push('', (label ?? 'general').toUpperCase(), ...render(sections(l => l.label === label)))
  return out.join('\n')
}

export const postPrompt = (log: string, kind: 'day' | 'span') =>
  (kind === 'day'
    ? 'Rewrite this goal log as a 2-4 sentence standup update in plain first person ("Yesterday I...", "Today..."). '
    : 'Rewrite this goal log as a short weekly review in plain first person: 3-5 sentences on what got done, what moved and what is still open, grouped by label where it helps. ') +
  'Use only facts in the log; do not invent work. No headings, no bullet points.\n\n' +
  log

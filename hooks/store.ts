import type { Hook } from 'claude-code'

import { emptyState, named } from './model'
import type { Event, Goal, State } from './model'

export type Engine = Parameters<Hook<'session.start'>>[0]

// The IO the store needs: register.tsx builds it from $, tests from a Map.
export type Io = {
  home: () => Promise<string | undefined>
  exists: (path: string) => Promise<boolean>
  read: (path: string) => Promise<string>
  write: (path: string, text: string) => Promise<void>
  // Makes the file only while it is missing, in one step; false when someone else has it.
  create: (path: string, text: string) => Promise<boolean>
  // Writes in place: quicker than write, for lock files only.
  mark: (path: string, text: string) => Promise<void>
  remove: (path: string) => Promise<void>
  sleep: (ms: number) => Promise<void>
  list: (path: string) => Promise<string[]>
  storeGet: (key: string) => Promise<unknown>
  storeSet: (key: string, value: unknown) => Promise<void>
}

export function engineIo($: Engine): Io {
  return {
    home: () => $.env.get('HOME'),
    exists: path => $.fs.exists(path),
    read: async path => (await $.fs.read(path)) as string,
    // A temp file and a rename, so no reader sees half a file; written in place where a rename is refused (goals.json is a link, or an older build).
    write: async (path, text) => {
      await $.fs.write(`${path}.tmp`, text)
      try {
        await $.fs.rename(`${path}.tmp`, path)
      } catch {
        await $.fs.write(path, text)
      }
    },
    create: async (path, text) => {
      try {
        // Builds before 2.1.333 ignore ifVersion and answer nothing.
        return ((await $.fs.write(path, text, { ifVersion: 0 })) as { isSet: boolean } | undefined)?.isSet ?? true
      } catch (e) {
        if (/ELOCKED|EBUSY/.test(String(e))) return false
        // A session that refuses the option saves as those older builds do, rather than never.
        if (!/takes no ifVersion/.test(String(e))) throw e
        return $.fs.write(path, text).then(() => true)
      }
    },
    mark: (path, text) => $.fs.write(path, text),
    remove: async path => void (await $.fs.remove(path)),
    sleep: ms => $.clock.sleep(ms),
    list: async path => (await $.fs.list(path)).map(f => f.name),
    storeGet: key => $.store.get(key),
    storeSet: (key, value) => $.store.set(key, value),
  }
}

const DEFAULT_DIR = '~/.northstar'
const OLD_DIRS = ['~/.waypoint', '~/.claude-goals'] // earlier defaults, newest first

export async function dataDir(io: Io, configured: string | undefined): Promise<string> {
  const raw = (configured?.trim() || DEFAULT_DIR).replace(/\/+$/, '')
  const home = (await io.home()) ?? ''
  const abs = (p: string) => (p.startsWith('~') ? `${home}${p.slice(1)}` : p)
  // An install from before a rename keeps its goals: read an old folder until the new one has a goals.json.
  if (raw === DEFAULT_DIR && !(await io.exists(`${abs(DEFAULT_DIR)}/goals.json`)))
    for (const old of OLD_DIRS) if (await io.exists(`${abs(old)}/goals.json`)) return abs(old)
  return abs(raw)
}

export async function loadState(io: Io, dir: string): Promise<State> {
  const path = `${dir}/goals.json`
  return (await io.exists(path)) ? named(JSON.parse(await io.read(path)) as State) : emptyState()
}

export async function saveState(io: Io, dir: string, s: State): Promise<void> {
  await io.write(`${dir}/goals.json`, JSON.stringify(s, null, 2) + '\n')
}

export const BUSY = 'Not saved: another session kept your goals busy. Nothing was changed, please try again.'
const STALE_MS = 3000 // the same holder for this long has crashed
const WAIT_MS = 6000 // one crashed holder, then a turn in the queue
const LOST = new Error('another session took over the lock')

// One load-modify-write at a time, for every session and agent on this folder. lock/ holds numbered files:
// making the next number takes the lock, "free" in the newest gives it back. A crashed holder is passed by making
// the number after it, which only one waiter can. Call mine() before the first write, and never locked() inside work. undefined: never got a turn.
export async function locked<T>(io: Io, dir: string, work: (mine: () => Promise<void>) => Promise<T>): Promise<T | undefined> {
  const folder = `${dir}/lock`
  const turns = async () => {
    // Made by someone else since the first look: look again, which also reports a folder that can't be read.
    const names = await io.list(folder).catch(async () => ((await io.exists(folder)) ? io.list(folder) : []))
    return names.map(Number).filter(Number.isInteger)
  }
  const newest = async () => Math.max(0, ...(await turns()))
  let seen = -1
  let still = 0
  for (let waited = 0; waited < WAIT_MS; ) {
    const all = await turns()
    const last = Math.max(0, ...all)
    if (last !== seen) (seen = last), (still = 0)
    const turn = last + 1
    const open = !last || still >= STALE_MS || (await io.read(`${folder}/${last}`).catch(() => '')) === 'free'
    if (open && (await io.create(`${folder}/${turn}`, 'held'))) {
      const mine = async () => {
        if ((await newest()) > turn) throw LOST
      }
      try {
        // A number cleaned up since we looked can be made again: the newest one counts.
        await mine()
        return await work(mine)
      } catch (e) {
        if (e !== LOST) throw e
      } finally {
        await io.mark(`${folder}/${turn}`, 'free').catch(() => undefined)
        // Some old numbers stay, so a slow look at the folder always finds a newer one.
        for (const n of all) if (n < turn - 20) void io.remove(`${folder}/${n}`).catch(() => undefined)
      }
    }
    const ms = 5 + Math.random() * 20
    await io.sleep(ms)
    waited += ms
    still += ms
  }
  return undefined
}

// $.fs has no append: read the month's file, add the lines, write it back. Only inside locked().
export async function appendEvents(io: Io, dir: string, events: Event[]): Promise<void> {
  for (const month of new Set(events.map(e => e.at.slice(0, 7)))) {
    const path = `${dir}/log/${month}.jsonl`
    const old = (await io.exists(path)) ? (await io.read(path)) : ''
    await io.write(path, old + events.filter(e => e.at.startsWith(month)).map(e => JSON.stringify(e) + '\n').join(''))
  }
}

// Every event up to the end of `to` (YYYY-MM-DD or ISO), oldest first; unreadable lines are skipped.
export async function readEvents(io: Io, dir: string, to: string): Promise<Event[]> {
  const logDir = `${dir}/log`
  if (!(await io.exists(logDir))) return []
  const months = (await io.list(logDir))
    .filter(n => /^\d{4}-\d{2}\.jsonl$/.test(n) && n.slice(0, 7) <= to.slice(0, 7))
    .sort()
  const events: Event[] = []
  for (const name of months) {
    for (const line of (await io.read(`${logDir}/${name}`)).split('\n')) {
      if (!line.trim()) continue
      try {
        events.push(JSON.parse(line) as Event)
      } catch {
        // skip a corrupt line rather than lose the whole summary
      }
    }
  }
  const end = to.length === 10 ? `${to}T23:59:59.999` : to
  return events.filter(e => e.at <= end || e.at.slice(0, 10) <= to.slice(0, 10)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
}

type V1Goal = { id: number; text: string; progress: number }

// One-time import of v1 data kept in the plugin's $.store; the store itself is left as is.
export async function migrate(io: Io, dir: string, now: string): Promise<boolean> {
  const done = async () => !!(await io.storeGet('migrated')) || (await io.exists(`${dir}/goals.json`))
  if (await done()) return false
  const goals = (await io.storeGet('goals')) as V1Goal[] | undefined
  if (!goals?.length) return false
  const history = ((await io.storeGet('history')) as Record<string, V1Goal[]> | undefined) ?? {}
  const days = Object.keys(history).sort()
  const start = days[0] ? `${days[0]}T00:00:00` : now
  const events: Event[] = []
  const last = new Map<number, number>()
  const state: State = { ...emptyState(), nextId: Math.max(0, ...goals.map(g => g.id)) + 1 }
  const seen = new Set<number>()
  const add = (g: V1Goal, at: string) => {
    if (seen.has(g.id)) return
    seen.add(g.id)
    events.push({ at, type: 'goal.add', goal: g.id, label: null, text: g.text })
    last.set(g.id, 0)
  }
  const move = (g: V1Goal, at: string) => {
    const from = last.get(g.id) ?? 0
    if (from === g.progress) return
    events.push({ at, type: 'goal.progress', goal: g.id, label: null, text: g.text, from, to: g.progress })
    last.set(g.id, g.progress)
  }
  for (const g of goals) add(g, start)
  for (const day of days) for (const g of history[day] ?? []) (add(g, start), move(g, `${day}T23:59:00`))
  const current = new Set(goals.map(g => g.id))
  for (const day of days) for (const g of history[day] ?? []) if (!current.has(g.id) && seen.has(g.id)) {
    seen.delete(g.id)
    events.push({ at: now, type: 'goal.remove', goal: g.id, label: null, text: g.text })
  }
  for (const g of goals) {
    move(g, now)
    if (g.progress >= 100) events.push({ at: now, type: 'goal.done', goal: g.id, label: null, text: g.text })
    const goal: Goal = { id: g.id, text: g.text, label: null, progress: g.progress, createdAt: start, doneAt: g.progress >= 100 ? now : null, nextSub: 1, subs: [] }
    state.goals.push(goal)
  }
  events.push({ at: now, type: 'migrated', goal: 0, label: null, text: `${goals.length} goals from v1` })
  return !!(await locked(io, dir, async mine => {
    if (await done()) return false
    await mine()
    await saveState(io, dir, state)
    await appendEvents(io, dir, events)
    await io.storeSet('migrated', dir)
    return true
  }))
}

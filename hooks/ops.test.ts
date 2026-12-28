import { expect, test } from 'claude-code/testing'

import { briefFor, change, optsFrom, run } from './ops'
import type { Ctx } from './ops'
import { parse } from './parse'
import { BUSY, loadState, locked } from './store'
import type { Io } from './store'

function memIo() {
  const files = new Map<string, string>()
  const io: Io = {
    home: async () => '/home/u',
    exists: async p => files.has(p) || [...files.keys()].some(k => k.startsWith(p + '/')),
    read: async p => files.get(p) ?? '',
    write: async (p, t) => void files.set(p, t),
    create: async (p, t) => !files.has(p) && !!files.set(p, t),
    mark: async (p, t) => void files.set(p, t),
    remove: async p => void files.delete(p),
    sleep: async () => undefined,
    list: async p => [...files.keys()].filter(k => k.startsWith(p + '/')).map(k => k.slice(p.length + 1)),
    storeGet: async () => undefined,
    storeSet: async () => undefined,
  }
  return { io, files }
}

const NOW = new Date(2026, 10, 18, 10)
const ctxOf = (io: Io, extra: Partial<Ctx> = {}): Ctx => ({ io, dir: async () => '/d', label: 'shop', now: async () => NOW, opts: optsFrom({}), ...extra })
const say = async (ctx: Ctx, line: string) => (await run(ctx, parse(line))).text

test('each op answers with the same text the plugin always gave', async () => {
  const { io, files } = memIo()
  const ctx = ctxOf(io)
  expect(await say(ctx, 'add @here Card research; Demo prep')).toBe('goal add: #1 Card research\ngoal add: #2 Demo prep')
  expect(await say(ctx, 'add Write post')).toBe('goal add: #3 Write post')
  expect(await say(ctx, 'sub 1 Read docs; Pricing call')).toBe('sub add: 1.1 Read docs\nsub add: 1.2 Pricing call')
  expect(await say(ctx, 'tick 1.1')).toBe('sub done: 1.1 Read docs')
  expect(await say(ctx, 'tick 9.9')).toBe('no goal #9')
  expect(await say(ctx, 'did fixed the build')).toBe('logged today: fixed the build')
  expect(await say(ctx, 'wait 2 design review')).toBe('waiting: #2 on design review')
  expect(await say(ctx, 'offer Cash forecast')).toBe('Suggested in the pane: track "Cash forecast" as a goal (/ns yes or /ns no)')
  expect(await say(ctx, 'focus 3')).toContain('#3 Write post')
  expect(await say(ctx, 'focus off')).toBe('Focus cleared for shop.')
  expect(await say(ctx, 'done-list')).toBe('No finished goals.')
  const s = await loadState(io, '/d')
  expect(s.goals.slice(0, 2).map(g => g.label)).toEqual(['shop', 'shop']) // @here is the session's repo label
  expect(s.goals[2]!.label).toBe(null)
  expect(files.get('/d/log/2026-11.jsonl')!.split('\n').filter(Boolean).length).toBeGreaterThan(5)
})

test('a session id goes on focus, and work focuses the first goal here', async () => {
  const { io } = memIo()
  const ctx = ctxOf(io, { session: 'codex-1' })
  await say(ctx, 'add @here A; B')
  expect(await say(ctx, 'work 2')).toMatch(/^Orchestrate work on my goal:\n#2 B/)
  expect((await loadState(io, '/d')).sessions?.['codex-1']?.goal).toBe(2)
})

test('without a model, a long title is the first sentence and a summary hands the post prompt to the agent', async () => {
  const { io } = memIo()
  const ctx = ctxOf(io)
  const long = 'Rewrite the status sync so it never drops events. Also keep the old log readable for a month.'
  await say(ctx, `add ${long}`)
  expect((await loadState(io, '/d')).goals[0]).toMatchObject({ text: 'Rewrite the status sync so it never drops events.', detail: long })
  await say(ctx, 'did shipped it')
  const today = await say(ctx, 'today')
  expect(today).toContain('\n\nPOST\nRewrite this goal log as a 2-4 sentence standup update')
  expect(await say({ ...ctx, complete: async () => 'Today I shipped it.' }, 'today')).toContain('POST\nToday I shipped it.')
})

test('the brief moves the beat, lists the goals, and is null when auto-update is off', async () => {
  const { io } = memIo()
  const ctx = ctxOf(io, { session: 'gemini-1' })
  const { state } = await change(ctx, { kind: 'add', texts: ['Card research'], label: 'shop' })
  const r = await briefFor(ctx, state!, '2026-11-18')
  expect(r.text).toContain('#1 Card research [shop]')
  expect(r.state.sessions?.['gemini-1']).toBeDefined()
  expect((await briefFor({ ...ctx, opts: optsFrom({ autoUpdate: false }) }, state!, '2026-11-18')).text).toBe(null)
})

test('lock: changes made at once are all kept, a crashed holder is passed, a busy folder says so and changes nothing', async () => {
  const { io, files } = memIo()
  const ctx = ctxOf(io)
  await Promise.all(Array.from({ length: 12 }, (_, i) => say(ctx, `add G${i}`)))
  expect((await loadState(io, '/d')).goals).toHaveLength(12)
  expect(files.get('/d/log/2026-11.jsonl')!.trim().split('\n')).toHaveLength(12)
  files.set('/d/lock/99', 'held')
  expect(await say(ctx, 'add After a crash')).toBe('goal add: #13 After a crash')
  expect(files.get('/d/lock/100')).toBe('free')
  // Someone new holds it at every look, so this one never gets a turn.
  const before = files.get('/d/goals.json')
  let n = 200
  const busy = { ...io, list: async () => [String(n++)], read: async (p: string) => (p.includes('/lock/') ? 'held' : io.read(p)) }
  expect(await say({ ...ctx, io: busy }, 'add Too busy')).toBe(BUSY)
  expect(files.get('/d/goals.json')).toBe(before)
  // The folder made by someone else between the first listing and the check.
  let looks = 0
  const early = { ...io, list: async (p: string) => (looks++ ? io.list(p) : Promise.reject(new Error('ENOENT'))) }
  expect(await say({ ...ctx, io: early }, 'add First day')).toBe('goal add: #14 First day')
  const denied = { ...io, create: async () => Promise.reject(new Error('EACCES: permission denied')) }
  expect(await say({ ...ctx, io: denied }, 'add Not allowed')).toBe('Not saved: EACCES: permission denied')
})

test('lock: a holder that was passed while it slept starts over instead of writing over the newer change', async () => {
  const { io } = memIo()
  let tries = 0
  const r = await locked(io, '/d', async mine => {
    if (++tries === 1) await io.create('/d/lock/2', 'free')
    await mine()
    return 'saved'
  })
  expect([r, tries]).toEqual(['saved', 2])
})

test('settings: defaults when unset or wrong, and every choice is kept', () => {
  const pick = (o: object) => (({ openGoals, doneToday, goalsShown, parkedReminder, workWeek }) => [openGoals, doneToday, goalsShown, parkedReminder, workWeek])(optsFrom({ ...o }))
  const defaults = ['current', 'closed', 'all', true, 'mon-fri']
  expect(pick({})).toEqual(defaults)
  expect(pick({ openGoals: 'x', doneToday: 'x', goalsShown: 'x', parkedReminder: 'x', workWeek: 'x' })).toEqual(defaults)
  for (const [key, i, values] of [['openGoals', 0, ['current', 'all', 'none']], ['doneToday', 1, ['closed', 'open', 'hidden']], ['goalsShown', 2, ['all', 'repo']], ['parkedReminder', 3, [true, false]], ['workWeek', 4, ['mon-fri', 'sun-thu']]] as const)
    for (const v of values) expect(pick({ [key]: v })[i]).toBe(v)
})

test('parkedReminder off: the question is never sent, the parked goals still are', async () => {
  const { io } = memIo()
  const ctx = ctxOf(io)
  await say(ctx, 'add @here Blocked')
  await say(ctx, 'wait 1 legal')
  const s = await loadState(io, '/d')
  const off = await briefFor({ ...ctx, opts: optsFrom({ parkedReminder: false }) }, s, '2026-11-18')
  expect(off.text).toContain('Parked goals (nothing to do next):')
  expect(off.text).not.toContain('end this reply')
  expect(off.state.nudged).toBeUndefined()
  expect((await briefFor(ctx, s, '2026-11-18')).text).toContain('end this reply')
})

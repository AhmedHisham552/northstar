import { expect, test } from 'claude-code/testing'

import { goalsBrief } from './brief'
import { applyOp, emptyState, parkedGoals, workDaysBetween } from './model'
import type { Event, Op, State } from './model'
import { parse } from './parse'
import { localIso, summarize } from './summary'

// Wed 18 Nov 2026; Fri and Sat are off in a sun-thu week.
const DAY = '2026-11-18'
const AT = `${DAY}T10:00:00+02:00`
const at = (day: string) => `${day}T10:00:00+02:00`

function build(ops: Op[], when = AT, from = emptyState()): State {
  let s = from
  for (const op of ops) {
    const r = applyOp(s, op, when)
    if ('error' in r) throw new Error(r.error)
    s = r.state
  }
  return s
}
const err = (s: State, op: Op) => {
  const r = applyOp(s, op, AT)
  return 'error' in r ? r.error : null
}

test('working days skip the weekend for each work week', () => {
  expect(workDaysBetween('2026-11-12', '2026-11-15', 'sun-thu')).toBe(1) // Thu → Sun: Fri and Sat are off
  expect(workDaysBetween('2026-11-12', '2026-11-15', 'mon-fri')).toBe(1) // Thu → Sun: only Fri
  expect(workDaysBetween(DAY, DAY, 'sun-thu')).toBe(0)
})

test('a waiting sub-task records what it waits for; ticking or unwait clears it', () => {
  let s = build([{ kind: 'add', texts: ['Platform'], label: null }, { kind: 'sub', goal: 1, texts: ['Redesign', 'Events'] }])
  const r = applyOp(s, { kind: 'wait', goal: 1, sub: 2, on: 'events from product' }, AT)
  if ('error' in r) throw new Error(r.error)
  expect(r.state.goals[0]!.subs[1]!.wait).toEqual({ on: 'events from product', since: AT })
  expect(r.events.map(e => [e.type, e.sub, e.note])).toEqual([['sub.wait', 2, 'events from product']])
  s = build([{ kind: 'unwait', goal: 1, sub: 2 }], AT, r.state)
  expect(s.goals[0]!.subs[1]!.wait).toBeUndefined()
  expect(err(s, { kind: 'unwait', goal: 1, sub: 2 })).toBe('1.2 is not waiting')
  s = build([{ kind: 'wait', goal: 1, sub: 2, on: 'x' }, { kind: 'tick', goal: 1, sub: 2 }], AT, s)
  expect(s.goals[0]!.subs[1]!.wait).toBeUndefined()
})

test('goals park when waiting, with no next step, or idle; Now and touched goals do not', () => {
  const old = '2026-11-10'
  let s = build([{ kind: 'add', texts: ['Waits', 'No step', 'Idle', 'Fresh', 'Now one'], label: null }, { kind: 'sub', goal: 1, texts: ['A'] }, { kind: 'sub', goal: 2, texts: ['B', 'C'] }], at(old))
  s = build([{ kind: 'wait', goal: 1, sub: 1, on: 'product' }, { kind: 'tick', goal: 2, sub: 1 }, { kind: 'rm', goal: 2, sub: 2 }], at(old), s)
  s = build([{ kind: 'rename', goal: 4, text: 'Fresh' }], at('2026-11-17'), s)
  const parked = parkedGoals(s, [5], DAY, 3, 'sun-thu').map(p => [p.goal.id, p.why, p.days])
  expect(parked).toEqual([[1, 'waiting', 6], [2, 'no next step', 6], [3, 'idle', 6]])
  // Adding a step to #2 and touching #3 bring them back.
  s = build([{ kind: 'sub', goal: 2, texts: ['Next'] }, { kind: 'focus', goal: 3, label: 'other' }], AT, s)
  expect(parkedGoals(s, [5], DAY, 3, 'sun-thu').map(p => p.goal.id)).toEqual([1])
})

test('a pull card leaves out tracked keys, toggles rows, and Add files the ticked ones', () => {
  let s = build([{ kind: 'add', texts: ['Cash Forecasting', 'Platform'], label: 'my-app' }, { kind: 'sub', goal: 2, texts: ['Events'] }])
  s.goals[1]!.subs[0]!.key = 'PROJ-1'
  const items = [
    { key: 'proj-1', text: 'Already here', goal: 2 },
    { key: 'PROJ-2', text: 'Forecast model', goal: 1 },
    { key: 'PROJ-3', text: 'Spare refunds', goal: null },
    { key: 'PROJ-4', text: 'Gone goal', goal: 99 },
  ]
  s = build([{ kind: 'pull', source: 'Jira', label: 'my-app', items }], AT, s)
  expect(s.pull!.items.map(i => [i.key, i.goal])).toEqual([['PROJ-2', 1], ['PROJ-3', null], ['PROJ-4', null]])
  s = build([{ kind: 'pick', key: 'proj-4' }], AT, s)
  expect(s.pull!.items[2]!.skip).toBe(true)
  const r = applyOp(s, { kind: 'accept' }, AT) // yes with only the pull card up
  if ('error' in r) throw new Error(r.error)
  expect(r.state.pull).toBeUndefined()
  expect(r.state.goals[0]!.subs).toEqual([{ id: 1, text: 'Forecast model', done: false, key: 'PROJ-2' }])
  expect(r.state.goals.at(-1)).toMatchObject({ text: 'Spare refunds', key: 'PROJ-3', label: 'my-app' })
  expect(r.state.goals.some(g => g.key === 'PROJ-4')).toBe(false)
  expect(err(r.state, { kind: 'pull', source: 'Jira', label: null, items: [{ key: 'PROJ-2', text: 'x', goal: null }] })).toBe('nothing new from Jira: every task is already in your goals')
  const gone = build([{ kind: 'dismiss', card: 'pull' }], AT, s)
  expect(gone.pull).toBeUndefined()
})

test('a link row sets the goal key instead of adding work, and summaries show it', () => {
  let s = build([{ kind: 'add', texts: ['Internal apps', 'Keyed'], label: 'my-app' }], AT)
  s.goals[1]!.key = 'PROJ-9'
  const items = [
    { key: 'PROJ-30', text: 'Developer Platform', goal: 1, link: true },
    { key: 'PROJ-31', text: 'Other epic', goal: 2, link: true }, // goal 2 already has a key
    { key: 'PROJ-32', text: 'Webhooks story', goal: 1 },
  ]
  s = build([{ kind: 'pull', source: 'Jira', label: 'my-app', items }], AT, s)
  expect(s.pull!.items.map(i => i.key)).toEqual(['PROJ-30', 'PROJ-32'])
  const r = applyOp(s, { kind: 'accept' }, AT)
  if ('error' in r) throw new Error(r.error)
  expect(r.state.goals[0]!.key).toBe('PROJ-30')
  expect(r.state.goals[0]!.subs.map(x => [x.text, x.key])).toEqual([['Webhooks story', 'PROJ-32']])
  expect(r.events.find(e => e.type === 'goal.link')?.key).toBe('PROJ-30')
  expect(summarize(r.events, new Date(2026, 10, 1), new Date(2026, 11, 1), 'Nov', false)).toContain('#1 Internal apps (PROJ-30)')
  expect(parse('pull Jira: PROJ-30 Developer Platform => link 31')).toEqual({ kind: 'op', op: { kind: 'pull', source: 'Jira', label: '@here', items: [{ key: 'PROJ-30', text: 'Developer Platform', goal: 31, link: true }] } })
  expect(parse('pull Jira: PROJ-30 Developer Platform => link new').kind).toBe('help')
})

test('wait, unwait, pick and pull parse; a bare pull asks how', () => {
  expect(parse('wait 31.2 events from product')).toEqual({ kind: 'op', op: { kind: 'wait', goal: 31, sub: 2, on: 'events from product' } })
  expect(parse('wait 31 legal')).toEqual({ kind: 'op', op: { kind: 'wait', goal: 31, on: 'legal' } })
  expect(parse('unwait 31.2')).toEqual({ kind: 'op', op: { kind: 'unwait', goal: 31, sub: 2 } })
  expect(parse('wait 31.2').kind).toBe('help')
  expect(parse('pick PROJ-2')).toEqual({ kind: 'op', op: { kind: 'pick', key: 'PROJ-2' } })
  expect(parse('pull')).toEqual({ kind: 'pullHow' })
  expect(parse('pull Jira: PROJ-2 Forecast model => 32; PROJ-3 Spare refunds => new')).toEqual({
    kind: 'op',
    op: { kind: 'pull', source: 'Jira', label: '@here', items: [{ key: 'PROJ-2', text: 'Forecast model', goal: 32 }, { key: 'PROJ-3', text: 'Spare refunds', goal: null }] },
  })
  expect(parse('pull Jira: no arrow here').kind).toBe('help')
})

test('the brief lists parked goals, waits and keys, and asks for the nudge and the pull once', () => {
  let s = build([{ kind: 'add', texts: ['Platform'], label: null }, { kind: 'sub', goal: 1, texts: ['Events'] }], at('2026-11-10'))
  s = build([{ kind: 'wait', goal: 1, sub: 1, on: 'product' }], at('2026-11-10'), s)
  s.goals[0]!.subs[0]!.key = 'PROJ-9'
  const v = { state: s, label: 'my-app', today: DAY }
  const parked = parkedGoals(s, [], DAY, 3, 'sun-thu')
  const b = goalsBrief(v, { parked, nudge: true, pull: true })
  expect(b).toContain('1.1 [ ] PROJ-9 Events (waiting on product since 2026-11-10)')
  expect(b).toContain('Parked goals (nothing to do next):\n  #1 Platform: waiting, 6 working days since the last change')
  expect(b).toContain('end this reply with one short line naming the parked goals')
  expect(b).toContain('call update_goals with "pull"')
  expect(b).toContain('"wait <n>.<m> <what it waits for>"')
  const quiet = goalsBrief(v, { parked, nudge: false, pull: false })
  expect(quiet).not.toContain('end this reply')
  expect(quiet).not.toContain('with "pull"')
})

test('summaries list waits and parked goals apart from still open', () => {
  const ev = (day: string, type: string, goal: number, text: string, extra: Partial<Event> = {}): Event => ({ at: localIso(new Date(`${day}T10:00:00`)), type, goal, label: null, text, ...extra })
  const log: Event[] = [
    ev('2026-11-10', 'goal.add', 1, 'Platform'),
    ev('2026-11-10', 'sub.add', 1, 'Events', { sub: 1 }),
    ev('2026-11-10', 'sub.wait', 1, 'Events', { sub: 1, note: 'product' }),
    ev('2026-11-10', 'goal.add', 2, 'Pricing page'),
    ev('2026-11-17', 'goal.add', 3, 'Fresh'),
    ev('2026-11-18', 'goal.add', 4, 'Today work'),
  ]
  const out = summarize(log, new Date(2026, 10, 18), new Date(2026, 10, 19), 'Wed 18 Nov', false)
  expect(out).toContain('STILL OPEN  Fresh')
  expect(out).toContain('WAITING     • 1.1 Events\n                on product, 6d')
  expect(out).toContain('PARKED      • #2 Pricing page\n                untouched for 6d')
  expect(out).not.toContain('STILL OPEN  Platform')
})

const PANE = (surface: 'terminal' | 'desktop') =>
  ({
    plugin: 'northstar', surface, component: 'Pane', requestId: 'northstar',
    props: { title: 'Northstar', isFocused: false, bodyColumns: 36, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  }) as const
const view = (s: State, ...flipped: string[]) => ({ value: { value: { state: s, label: 'my-app', today: DAY, ...(flipped.length ? { flipped } : {}) }, version: 1 } })
type Found = { text?: string; label?: string; props?: { label?: string } }
type Finder = { find: (q: object) => Promise<Found | undefined> }
const text = async (ui: Finder, re: RegExp) => (await ui.find({ type: 'Text', text: re }))?.text
const button = async (ui: Finder, key: string) => {
  const b = await ui.find({ type: 'Button', key })
  return b?.label ?? b?.props?.label ?? b?.text
}

test('the pane shows Parked last with days and waits, and the pull card with its picks', async ($, on) => {
  let s = build([{ kind: 'add', texts: ['Cash Forecasting', 'Platform', 'Pricing page'], label: 'my-app' }, { kind: 'sub', goal: 2, texts: ['Events'] }, { kind: 'sub', goal: 3, texts: ['Draft', 'Ship'] }], at('2026-11-10'))
  s = build([{ kind: 'wait', goal: 2, sub: 1, on: 'events from product' }, { kind: 'tick', goal: 3, sub: 1 }, { kind: 'rm', goal: 3, sub: 2 }, { kind: 'did', text: 'Reviewed', label: 'my-app' }], at('2026-11-10'), s)
  s = build([{ kind: 'focus', goal: 1, label: 'my-app' }, { kind: 'did', text: 'Reviewed MR', label: 'my-app' }], AT, s)
  s = build([{ kind: 'pull', source: 'Jira', label: 'my-app', items: [{ key: 'PROJ-2', text: 'Forecast model', goal: 1 }, { key: 'PROJ-3', text: 'Spare refunds', goal: null }] }], AT, s)
  on('state.get', () => view(s, '§parked', '§2', '§3'))
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(PANE(surface))
    expect(await button(ui, 'parked')).toMatch(/^▾ Parked +2$/)
    expect(await button(ui, 'g2')).toMatch(/^  ▾ #2 Platform +6d$/)
    expect(await button(ui, 's2.1')).toContain('‖ 2.1 Events')
    expect(await text(ui, /waiting on events from product/)).toBe('      waiting on events from product')
    expect(await button(ui, 'pn3')).toBe('add one')
    expect(await button(ui, 'f2')).toBe('    ▶ work on this')
    expect(await text(ui, /^my-app$/)).toBeUndefined() // parked goals leave their label group
    expect(await text(ui, /Assigned to you · Jira/)).toBe('Assigned to you · Jira')
    expect(await button(ui, 'pPROJ-2')).toMatch(/^\[✓\] PROJ-2  Forecast model +#1$/)
    expect(await button(ui, 'pPROJ-3')).toMatch(/^\[✓\] PROJ-3  Spare refunds +new$/)
    expect(await button(ui, 'pullAdd')).toBe('[ Add 2 ]')
    expect(await button(ui, 'pullPass')).toBe('[ Dismiss ]')
    await ui.unmount()
  }
})

test('options: no task source means pull explains how to turn it on', async ($, on) => {
  const files = new Map<string, string>()
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', (_, e) => ({ value: files.has(e.path) || [...files.keys()].some(k => k.startsWith(e.path + '/')) }))
  on('fs.read', (_, e) => ({ value: files.get(e.path) ?? '' }))
  on('fs.write', (_, e) => (files.set(e.path, e.text), { value: undefined }))
  on('fs.list', () => ({ value: [] }))
  on('clock.now', () => ({ value: new Date(2026, 10, 18, 10).getTime() }))
  const r = (await $.tool.call({ tool: 'mcp__northstar__update_goals', command: 'pull' } as never)) as unknown as { result?: string }
  expect(r.result).toContain('No task source is set')
})

test('options: with Jira, pull lists the steps, tracked keys and open goals, and marks today', { options: { taskSource: 'jira', taskQuery: 'assigned to me in the current sprint' } }, async ($, on) => {
  const files = new Map<string, string>()
  const s = build([{ kind: 'add', texts: ['Platform'], label: 'my-app' }, { kind: 'sub', goal: 1, texts: ['Events'] }])
  s.goals[0]!.subs[0]!.key = 'PROJ-1'
  files.set('/home/u/.northstar/goals.json', JSON.stringify(s))
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', (_, e) => ({ value: files.has(e.path) || [...files.keys()].some(k => k.startsWith(e.path + '/')) }))
  on('fs.read', (_, e) => ({ value: files.get(e.path) ?? '' }))
  on('fs.write', (_, e) => (files.set(e.path, e.text), { value: e.ifVersion === undefined ? undefined : { isSet: true, version: 1 } }))
  on('fs.list', () => ({ value: [] }))
  on('clock.now', () => ({ value: new Date(2026, 10, 18, 10).getTime() }))
  const r = (await $.tool.call({ tool: 'mcp__northstar__update_goals', command: 'pull' } as never)) as unknown as { result?: string }
  expect(r.result).toContain('Pull my assigned tasks from Jira.')
  expect(r.result).toContain('Fetch assigned to me in the current sprint, using the Atlassian (Jira) tools')
  expect(r.result).toContain('Leave out tasks already tracked: PROJ-1.')
  expect(r.result).toContain('#1 Platform (Events)')
  expect(r.result).toContain('"pull Jira: KEY Short title => <goal number or new>')
  expect(JSON.parse(files.get('/home/u/.northstar/goals.json')!).pulled).toBe(DAY)
})

test('up, down and top move sub-tasks within their goal and goals within their list', () => {
  let s = build([{ kind: 'add', texts: ['A', 'B', 'C'], label: 'my-app' }, { kind: 'sub', goal: 1, texts: ['x', 'y', 'z'] }], AT)
  s = build([{ kind: 'order', goal: 1, sub: 3, dir: 'top' }, { kind: 'order', goal: 1, sub: 2, dir: 'down' }], AT, s)
  expect(s.goals[0]!.subs.map(x => `${x.id} ${x.text}`)).toEqual(['1 z', '2 y', '3 x']) // numbers follow the order
  s = build([{ kind: 'start', goal: 1, sub: 3 }, { kind: 'order', goal: 1, sub: 3, dir: 'top' }], AT, s)
  expect(Object.keys(s.active ?? {})).toEqual(['1.1']) // the spinner moves with it
  expect(s.goals[0]!.subs.map(x => `${x.id} ${x.text}`)).toEqual(['1 x', '2 z', '3 y'])
  s = build([{ kind: 'order', goal: 1, sub: 1, dir: 'down' }, { kind: 'order', goal: 1, sub: 2, dir: 'down' }], AT, s)
  s = build([{ kind: 'order', goal: 3, dir: 'up' }], AT, s)
  expect(s.goals.map(g => g.text)).toEqual(['A', 'C', 'B'])
  // The pane shows only open steps: a move skips the finished ones between them.
  let t = build([{ kind: 'add', texts: ['G'], label: null }, { kind: 'sub', goal: 1, texts: ['a', 'b', 'c'] }, { kind: 'tick', goal: 1, sub: 2 }], AT)
  t = build([{ kind: 'order', goal: 1, sub: 3, dir: 'up', among: [1, 3] }], AT, t)
  expect(t.goals[0]!.subs.map(x => x.text)).toEqual(['c', 'a', 'b'])
  // among: the pane's list, so a move skips the Now goal shown elsewhere
  s = build([{ kind: 'order', goal: 2, dir: 'up', among: [3, 2] }], AT, s)
  expect(s.goals.map(g => g.text)).toEqual(['A', 'B', 'C'])
  expect(err(s, { kind: 'order', goal: 1, sub: 1, dir: 'up' })).toBe("1.1 can't move up")
  // the log replays new numbers: a waiting x moved to the top shows as 1.1
  let r = applyOp(emptyState(), { kind: 'add', texts: ['A'], label: null }, AT) as { state: State; events: Event[] }
  const log: Event[] = [...r.events]
  for (const op of [{ kind: 'sub', goal: 1, texts: ['x', 'y'] }, { kind: 'wait', goal: 1, sub: 2, on: 'product' }, { kind: 'order', goal: 1, sub: 2, dir: 'top' }] as Op[]) {
    r = applyOp(r.state, op, AT) as { state: State; events: Event[] }
    log.push(...r.events)
  }
  expect(summarize(log, new Date(2026, 10, 1), new Date(2026, 11, 1), 'Nov', false)).toContain('• 1.1 y')
  expect(parse('top 31.2')).toEqual({ kind: 'op', op: { kind: 'order', goal: 31, sub: 2, dir: 'top' } })
  expect(parse('down 17')).toEqual({ kind: 'op', op: { kind: 'order', goal: 17, dir: 'down' } })
})

test('the ⇅ toggle shows arrows on rows instead of making them clickable', async ($, on) => {
  let s = build([{ kind: 'add', texts: ['Now goal', 'Second', 'Third'], label: 'my-app' }, { kind: 'sub', goal: 1, texts: ['x', 'y'] }, { kind: 'focus', goal: 1, label: 'my-app' }], AT)
  on('state.get', () => ({ value: { value: { state: s, label: 'my-app', today: DAY, flipped: ['§order'] }, version: 1 } }))
  const ui = await $.ui.mount(PANE('terminal'))
  expect(await button(ui, 'order')).toBe('⇅ done')
  expect(await button(ui, 'up1.1')).toBeUndefined() // first sub-task can't go up
  expect(await button(ui, 'dn1.1')).toBe('↓')
  expect(await button(ui, 'up1.2')).toBe('↑')
  expect(await button(ui, 's1.1')).toBeUndefined() // no tick while reordering
  expect(await button(ui, 'g2')).toBeUndefined()
  expect(await button(ui, 'dn2')).toBe('↓')
  expect(await button(ui, 'up3')).toBe('↑')
  expect(await button(ui, 'dn3')).toBeUndefined()
  await ui.unmount()
})

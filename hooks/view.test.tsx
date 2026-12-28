import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { applyOp, emptyState } from './model'
import type { Op, State } from './model'
import { follow, keyHint, paneTree } from './view'
import type { View } from './view'

const DAY = '2026-11-18'
const AT = `${DAY}T10:00:00+02:00`

function build(ops: Op[], at = AT, from = emptyState()): State {
  let s = from
  for (const op of ops) {
    const r = applyOp(s, op, at)
    if ('error' in r) throw new Error(r.error)
    s = r.state
  }
  return s
}

const LONG = 'A very long goal title that will never fit in a narrow side pane at all'
const state = build([
  { kind: 'add', texts: ['Card research', 'Demo prep'], label: 'shop' },
  { kind: 'add', texts: ['Write post'], label: null },
  { kind: 'add', texts: ['Other repo work'], label: 'other' },
  { kind: 'add', texts: [LONG], label: null },
  { kind: 'sub', goal: 1, texts: ['Read docs', 'Pricing call'] },
  { kind: 'tick', goal: 1, sub: 1 },
  { kind: 'focus', goal: 1, label: null },
])
const view = (s: State, ...flipped: string[]) => ({ value: { value: { state: s, label: 'shop', today: DAY, flipped }, version: 1 } })

const PANE = (surface: 'terminal' | 'desktop') =>
  ({
    plugin: 'northstar', surface, component: 'Pane', requestId: 'northstar',
    props: { title: 'Northstar', isFocused: false, bodyColumns: 32, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
  }) as const

type Found = { text?: string; label?: string; props?: { label?: string } }
const texts = async (ui: { find: (q: object) => Promise<Found | undefined> }, re: RegExp) => {
  const t = await ui.find({ type: 'Text', text: re })
  if (t) return t.text
  return undefined
}
const button = async (ui: { find: (q: object) => Promise<Found | undefined> }, key: string) => {
  const b = await ui.find({ type: 'Button', key })
  return b?.label ?? b?.props?.label ?? b?.text
}

test('pane shows this goal open, the rest closed under repo headings, and cuts long names', async ($, on) => {
  on('state.get', () => view(state))
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(PANE(surface))
    expect(await texts(ui, /^✦/)).toMatch(/^✦ Northstar +$/)
    expect(await texts(ui, /goals$/)).toBe('  5 goals')
    expect(await button(ui, 'g1')).toMatch(/^▶ a Card research +1 left$/)
    expect(await button(ui, 's1.2')).toBe('  ○ a2 Pricing call')
    expect(await button(ui, 's1.1')).toBeUndefined() // finished steps wait behind the done line
    expect(await button(ui, 'd1')).toBe('  ✓ 1 done')
    expect(await button(ui, 'f1')).toBeUndefined()
    expect(await button(ui, 'g2')).toBe('▸ b Demo prep')
    expect(await texts(ui, /^shop$/)).toBe('shop')
    expect(await texts(ui, /^General$/)).toBe('General')
    expect(await button(ui, 'lother')).toBe('other')
    const long = (await button(ui, 'g5'))!
    expect(long.length).toBeLessThanOrEqual(32)
    expect(long).toMatch(/…$/)
    await ui.unmount()
  }
})

test('a finished goal leaves the list and is under Done today, only on its day', async ($, on) => {
  const s = build([{ kind: 'done', goal: 2 }], AT, build([{ kind: 'add', texts: ['Old', 'New', 'Open'], label: null }, { kind: 'done', goal: 1 }], '2026-11-17T10:00:00+02:00'))
  on('state.get', () => view(s, '§today'))
  const ui = await $.ui.mount(PANE('terminal'))
  expect(await texts(ui, /Old/)).toBeUndefined()
  expect(await button(ui, 'g2')).toBeUndefined()
  expect(await texts(ui, /t1 New/)).toBe('  ✓ t1 New')
  expect(await texts(ui, /goal$/)).toBe('  1 goal')
  await ui.unmount()
})

// A view the pane can write to, as the engine keeps it.
const live = (on: Parameters<TestBody>[1], s: State, more: object = {}) => {
  const box = { state: s, label: 'shop', today: DAY, flipped: [] as string[], ...more }
  let value: unknown = box
  let version = 1
  on('state.get', (_, e) => ((e as { key: string }).key === 'view' ? { value: { value, version } } : { value: { value: null, version: 1 } }) as never)
  on('state.set', (_, e) => ((e as { key: string }).key === 'view' && ((value = (e as { value: unknown }).value), version++), { value: { isSet: true, version } }) as never)
  return () => value as typeof box
}

test('a closed goal says what is next, what it waits for, or how far it is', async ($, on) => {
  const s = build([
    { kind: 'add', texts: ['Steps', 'All waiting', 'Waits whole', 'Moved', 'Finished steps', 'Plain'], label: 'shop' },
    { kind: 'sub', goal: 1, texts: ['Blocked', 'Do this'] }, { kind: 'wait', goal: 1, sub: 1, on: 'legal' },
    { kind: 'sub', goal: 2, texts: ['Sign'] }, { kind: 'wait', goal: 2, sub: 1, on: 'a reply' },
    { kind: 'wait', goal: 3, on: 'access' },
    { kind: 'progress', goal: 4, value: 40 },
    { kind: 'sub', goal: 5, texts: ['x', 'y'] }, { kind: 'tick', goal: 5, sub: 1 }, { kind: 'rm', goal: 5, sub: 2 },
  ])
  // Other tabs hold the goals that would park.
  s.sessions = Object.fromEntries([2, 3, 5].map(goal => [`t${goal}`, { goal, at: AT }]))
  on('state.get', () => view(s))
  on('clock.now', () => ({ value: Date.parse(AT) }))
  const ui = await $.ui.mount(PANE('terminal'))
  expect(await button(ui, 'g1')).toMatch(/^▸ a Steps +2 left$/)
  expect(await texts(ui, /^  next: /)).toBe('  next: Do this')
  expect(await texts(ui, /waiting: a reply/)).toBe('  waiting: a reply')
  expect(await texts(ui, /waiting: access/)).toBe('  waiting: access')
  expect(await button(ui, 'g4')).toMatch(/^▸ d Moved +40%$/)
  expect(await button(ui, 'g5')).toMatch(/^▸ e Finished steps +all done$/)
  expect(await button(ui, 'g6')).toBe('▸ f Plain')
  await ui.unmount()
})

test('a click opens a goal without focusing it, and its done line opens the finished steps', async ($, on) => {
  const now = live(on, build([{ kind: 'sub', goal: 2, texts: ['Slides', 'Room'] }, { kind: 'tick', goal: 2, sub: 1 }, { kind: 'wait', goal: 2, sub: 2, on: 'x' }, { kind: 'sub', goal: 2, texts: ['Run it'] }], AT, state))
  let ui = await $.ui.mount(PANE('terminal'))
  await ui.press({ key: 'g2' })
  expect([now().flipped, now().state.focus]).toEqual([['§2'], state.focus])
  await ui.unmount()
  ui = await $.ui.mount(PANE('terminal'))
  expect(await button(ui, 'g2')).toMatch(/^▾ b Demo prep +$/)
  expect(await button(ui, 's2.2')).toMatch(/^ ⏸  b2 Room +waiting$/)
  expect(await button(ui, 'f2')).toBe('▶')
  await ui.press({ key: 'd2' })
  await ui.unmount()
  ui = await $.ui.mount(PANE('terminal'))
  expect(await button(ui, 's2.1')).toBe('    ✓ b1 Slides')
  await ui.unmount()
})

test('a new focus opens its goal and closes the last one, whatever was open', () => {
  const at = (goal: number, ...flipped: string[]): View => ({ state: { ...state, focus: { shop: goal } }, label: 'shop', today: DAY, flipped })
  // Opened by hand, then focused: still open. The old one closes. d stays as it was.
  expect(follow(at(1, '§2', '§4'), at(2, '§2', '§4')).flipped).toEqual(['§4'])
  // Closed by hand while focused, then left.
  expect(follow(at(1, '§1'), at(2, '§1')).flipped).toEqual([])
  expect(follow(at(1, '§1'), at(1, '§1')).flipped).toEqual(['§1'])
})

test('no row is wider than the pane', async ($, on) => {
  let s = build([{ kind: 'sub', goal: 5, texts: [LONG, LONG] }, { kind: 'wait', goal: 5, sub: 2, on: LONG }, { kind: 'did', text: LONG, label: null }], AT, state)
  for (const g of s.goals) (g.key = 'QYDDEV-20731'), g.subs.forEach(x => (x.key = 'QYDDEV-20731'))
  for (const columns of [24, 32, 40, 60])
    for (const flipped of [[], ['§5', '§today', '§1✓'], ['§5', '§order', 'other']]) {
      const seen: string[] = []
      const el = { Box: 'Box', Text: 'Text', Button: 'Button' }
      // Flatten the tree to rows: a Box in a column, or a Button or Text on its own, is one row.
      const flat = (n: any): string => (n == null || n === false ? '' : Array.isArray(n) ? n.map(flat).join('') : typeof n === 'object' ? flat(kids(n)) : String(n))
      const kids = (n: any) => n.props?.children ?? n.children
      const walk = (n: any): void => {
        if (n == null || n === false) return
        if (Array.isArray(n)) return n.forEach(walk)
        if (n.type === 'Box' && (n.props?.flexDirection === 'column' || n.props?.marginBottom)) return walk(kids(n))
        seen.push(flat(n))
      }
      walk(paneTree(el as never, { state: s, label: 'shop', today: DAY, flipped }, columns, { spin: () => null, focus: () => {} } as never))
      expect(seen.length).toBeGreaterThan(8)
      expect(seen.filter(r => r.length > columns)).toEqual([])
    }
})

test('Done today and Parked rest at the bottom of a tall pane, below the goals', () => {
  const el = { Box: 'Box', Text: 'Text', Button: 'Button' }
  const text = (n: any): string => (n == null || n === false ? '' : Array.isArray(n) ? n.map(text).join('') : typeof n === 'object' ? text(n.props?.children ?? n.children) : String(n))
  const s = build([{ kind: 'did', text: 'A thing', label: null }], AT, state)
  const parked = [{ goal: s.goals[1]!, why: 'idle', days: 4 }]
  const root: any = paneTree(el as never, { state: s, label: 'shop', today: DAY, flipped: [], parked } as never, 40, { spin: () => null, focus: () => {} } as never, 50)
  expect((root.props ?? root).minHeight).toBe(50)
  const rows = [root.props?.children ?? root.children].flat(9).filter(Boolean)
  const gap = rows.findIndex((r: any) => (r.props ?? r).flexGrow === 1)
  expect(gap).toBeGreaterThan(0)
  expect(rows.slice(gap + 1).map(text).join('|')).toMatch(/^▸ Done today +2\|▸ Parked +1$/)
})

test('a pane without clicks lists all of Done today; with nothing open it says so; "add one" fits 24 columns', () => {
  const el = { Box: 'Box', Text: 'Text', Button: 'Button' }
  const text = (n: any): string => (n == null || n === false ? '' : Array.isArray(n) ? n.map(text).join('') : typeof n === 'object' ? text(n.props?.children ?? n.children) : String(n))
  const draw = (s: typeof state, extra: object, act: object = {}, width = 40) =>
    text(paneTree(el as never, { state: s, label: 'shop', today: DAY, flipped: ['§today', '§parked', '§2'], ...extra }, width, { spin: () => null, ...act } as never))
  const did = Array.from({ length: 7 }, (_, i) => ({ kind: 'did' as const, text: `Did ${i + 1}`, label: null }))
  const busy = build(did, AT, state)
  expect(draw(busy, {})).toContain('Did 1')
  expect(draw(busy, {})).not.toContain('show less')
  expect(draw(busy, {}, { focus: () => {} })).toMatch(/\+\d+ more/)
  expect(draw({ ...busy, goals: [] }, {})).toContain('No goals yet.')
  expect(draw({ ...busy, goals: busy.goals.map(g => ({ ...g, doneAt: AT })) }, {})).toContain('Nothing open.')
  // An open goal keeps its count after the button.
  expect(draw(busy, { flipped: ['§2'], state: build([{ kind: 'sub', goal: 2, texts: ['Room'] }], AT, state) }, { focus: () => {} }, 60)).toMatch(/b Demo prep +▶ work on this  \d+ left/)
  const parked = [{ goal: busy.goals[1]!, why: 'no next step' as const, days: 3 }]
  expect(draw(busy, { parked }, {}, 24)).not.toContain('no next step')
  expect(draw(busy, { parked }, {}, 40)).toContain('no next step · add one')
})

test('commands write goals.json and the month log, summaries add a post', async ($, on) => {
  const files = new Map<string, string>()
  const prompts: string[] = []
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', (_, e) => ({ value: files.has(e.path) || [...files.keys()].some(k => k.startsWith(e.path + '/')) }))
  on('fs.read', (_, e) => ({ value: files.get(e.path) ?? '' }))
  on('fs.write', (_, e) => (files.set(e.path, e.text), { value: e.ifVersion === undefined ? undefined : { isSet: true, version: 1 } }))
  on('fs.list', (_, e) => ({ value: [...files.keys()].filter(k => k.startsWith(e.path + '/')).map(k => ({ name: k.slice(e.path.length + 1), kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false })) }))
  on('store.get', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '/home/u/shop/.git\n', stderr: '' } }) as never)
  on('clock.now', () => ({ value: new Date(2026, 10, 18, 10).getTime() }))
  on('command.register', () => ({ value: { command: 'ns' } }))
  on('tool.register', () => ({ value: {} }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('model.complete', (_, e) => (prompts.push(String(e.prompt)), { value: { isAnswered: true, text: 'Today I ticked Read docs.' } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const submitted: string[] = []
  let lastContext: readonly string[] = []
  on('prompt.submit', (_, e) => (submitted.push(e.text), (lastContext = (e as { context?: readonly string[] }).context ?? []), { text: e.text }) as never)
  on('fs.stat', (_, e) => ({ value: { size: (files.get(e.path) ?? '').length, mtimeMs: (files.get(e.path) ?? '').length, kind: 'file', isLink: false } }) as never)
  on('clock.every', () => ({ value: undefined }) as never)

  await $.session.start({ cwd: '/home/u/shop', surface: 'terminal', isInteractive: true })
  const run = async (args: string) => ((await $.command.run({ command: 'ns', args } as never)) as unknown as { text: string }).text
  await run('add @here Card research; Demo prep')
  await run('sub 1 Read docs; Pricing call')
  await run('tick a1 "quick win"')
  expect(await run('tick 9.9')).toBe('no goal #9')
  expect(await run('')).toContain('/northstar:work a b2')
  // /northstar is the long name for /ns: same command, same answer.
  expect(((await $.command.run({ command: 'northstar', args: 'tick 9.9' } as never)) as unknown as { text: string }).text).toBe('no goal #9')

  // Another session ticks 1.2: the next prompt here carries the fresh state.
  const other = JSON.parse(files.get('/home/u/.northstar/goals.json')!)
  other.goals[0].subs[1].done = true
  files.set('/home/u/.northstar/goals.json', JSON.stringify(other))
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } } as never)
  expect(lastContext.join('\n')).toContain('a2 [x] Pricing call')
  expect(await run('work [1]')).toBe('Run /northstar:work a to start working on a.')
  expect(await run('work 1.2 workflow')).toBe('Run /northstar:work a2 workflow to start working on a2.')
  expect(submitted).toEqual(['next'])
  const viaTool = (await $.tool.call({ tool: 'mcp__northstar__update_goals', command: 'work 1' } as never)) as unknown as { result?: string; text?: string }
  expect(String(viaTool.result ?? viaTool.text)).toMatch(/^Orchestrate work on my goal:\na Card research/)
  const subOnly = (await $.tool.call({ tool: 'mcp__northstar__update_goals', command: 'work a9' } as never)) as unknown as { result?: string }
  expect(subOnly.result).toBe('no sub-task a9')
  await run('focus 1')

  const saved = JSON.parse(files.get('/home/u/.northstar/goals.json')!)
  expect(saved.focus).toEqual({ shop: 1 })
  expect(saved.goals[0]).toMatchObject({ id: 1, label: 'shop', subs: [{ done: true }, { done: true }] }) // a2 was ticked by the other session
  const log = files.get('/home/u/.northstar/log/2026-11.jsonl')!.trim().split('\n').map(l => JSON.parse(l).type)
  expect(log).toEqual(['goal.add', 'goal.add', 'sub.add', 'sub.add', 'sub.done', 'goal.focus'])
  await run('add Tmp A; Tmp B')
  expect(await run('rm [3, 4]')).toBe('goal remove: c Tmp A\ngoal remove: d Tmp B')
  expect(await run('rm 3')).toBe('no goal c')

  const today = await run('today')
  expect(today).toContain('DONE        ◑ Card research  1/2\n              ✓ Read docs')
  expect(today).toContain('quick win')
  expect(today).toContain('POST\nToday I ticked Read docs.')
  expect(prompts[0]).toContain('Read docs')
  expect(await run('yesterday')).toBe('Nothing logged for Tue 17 Nov.')
  expect(prompts).toHaveLength(1)

  // final-review: focus off clears the focus NOW actually shows (General when the repo has none)
  await run('focus off')
  await run('add Write post')
  await run('focus 3')
  await run('focus off')
  expect(JSON.parse(files.get('/home/u/.northstar/goals.json')!).focus).toEqual({})

  // A long goal is titled by the model and keeps its full text as details.
  const para = 'Make the track command smarter: when a goal is long, rephrase it and keep "all of this" as details'
  await run(`add ${para}`)
  expect(prompts.at(-1)).toContain('Rewrite this goal')
  expect(JSON.parse(files.get('/home/u/.northstar/goals.json')!).goals.at(-1)).toMatchObject({ text: 'Today I ticked Read docs', detail: para })
  const id = JSON.parse(files.get('/home/u/.northstar/goals.json')!).goals.at(-1).id
  await run(`rename ${id} Smarter track add`)
  await run(`move ${id} @here`)
  expect(JSON.parse(files.get('/home/u/.northstar/goals.json')!).goals.at(-1)).toMatchObject({ text: 'Smarter track add', detail: para, label: 'shop' })

  // Ad-hoc work, grouped from the card with /ns yes.
  for (const w of ['rename', 'move', 'sub-tasks fix']) expect(await run(`did ${w}`)).toBe(`logged today: ${w}`)
  expect(await run('group Northstar: t2, t3, 4')).toContain('Suggested in the pane')
  expect(await run('yes')).toMatch(/^grouped: #\d+ Northstar$/)
  expect(JSON.parse(files.get('/home/u/.northstar/goals.json')!).goals.at(-1)).toMatchObject({ text: 'Northstar', label: 'shop', subs: [{ done: true }, { done: true }, { done: true }] })
  expect(await run('no')).toBe('nothing to dismiss')
})

// goals.json on disk and a git repo at /home/u/shop, with no session.start run.
const disk = (on: Parameters<TestBody>[1], from = state) => {
  const goals = JSON.stringify(from)
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', (_, e) => ({ value: e.path === '/home/u/.northstar/goals.json' }))
  on('fs.read', () => ({ value: goals }))
  on('fs.write', (_, e) => ({ value: e.ifVersion === undefined ? undefined : { isSet: true, version: 1 } }) as never)
  on('fs.stat', () => ({ value: { size: goals.length, mtimeMs: 1, kind: 'file', isLink: false } }) as never)
  on('store.get', () => ({ value: undefined }))
  on('session.cwd', () => ({ value: '/home/u/shop' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '/home/u/shop/.git\n', stderr: '' } }) as never)
  on('clock.now', () => ({ value: Date.parse(AT) }))
}

test('a resumed session with no view seeds it on the next prompt', async ($, on) => {
  disk(on)
  let context: readonly string[] = []
  on('prompt.submit', (_, e) => ((context = (e as { context?: readonly string[] }).context ?? []), { text: e.text }) as never)
  // Twice: an unchanged goals.json must not skip the seeding.
  for (let i = 0; i < 2; i++) await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } } as never)
  expect(context.join('\n')).toContain('a Card research [shop] (NOW)')
  const ui = await $.ui.mount(PANE('terminal'))
  expect(await texts(ui, /Loading goals/)).toBeUndefined()
  expect(await button(ui, 'g1')).toMatch(/^▶ a Card research/)
  await ui.unmount()
})

test('work on this focuses a parked goal, which unparks it, open', async ($, on) => {
  const s = structuredClone(state)
  s.goals.find(g => g.id === 4)!.createdAt = s.goals.find(g => g.id === 4)!.touchedAt = '2026-11-01T10:00:00+02:00'
  disk(on, s)
  on('fs.list', () => ({ value: [] }))
  const toasts: string[] = []
  on('ui.toast', (_, e) => (toasts.push(JSON.stringify(e)), { value: undefined }) as never)
  const now = live(on, s, { session: 'a', flipped: ['§parked', '§4', '§2'] })
  on('session.id', () => ({ value: 'a' }) as never)
  let ui = await $.ui.mount(PANE('terminal'))
  expect(await button(ui, 'g4')).toMatch(/^  ▾ d Other repo work +$/)
  await ui.press({ key: 'f4' })
  await ui.unmount()
  expect(toasts).toEqual([])
  expect(now().state.sessions?.a?.goal).toBe(4)
  expect(now().flipped).toEqual(['§parked', '§2'])
  ui = await $.ui.mount(PANE('terminal'))
  expect(await button(ui, 'parked')).toBeUndefined()
  expect(await button(ui, 'g4')).toBe('▶ d Other repo work')
  await ui.unmount()
})

test('a pane drawn with no view builds it without waiting for a prompt', async ($, on) => {
  disk(on)
  const ui = await $.ui.mount(PANE('terminal'))
  expect(await texts(ui, /Loading goals/)).toBeUndefined()
  await ui.unmount()
})

test('the NOW goal shows its details faded under the title', async ($, on) => {
  const s = build([{ kind: 'add', texts: ['Smarter track add'], details: ['Rephrase long goals and keep the text'], label: null }, { kind: 'focus', goal: 1, label: null }])
  on('state.get', () => view(s))
  const ui = await $.ui.mount(PANE('terminal'))
  expect(await texts(ui, /^Rephrase long goals/)).toBe('Rephrase long goals and keep the text')
  await ui.unmount()
})

test('Claude gets the goals with each prompt, and the hint line gets the NOW tail', async ($, on) => {
  on('state.get', () => view(state))
  on('clock.now', () => ({ value: Date.parse(AT) }))
  let context: readonly string[] = []
  let seen: string | undefined
  on('prompt.submit', (_, e) => ((context = (e as { context?: readonly string[] }).context ?? []), { text: e.text }) as never)
  on('ui.render', ($, e) => {
    seen = (e as { props: { tail?: string } }).props.tail
    const { Text } = $.ui.resolve(e)
    return <Text>hint</Text>
  })
  await $.prompt.submit({ text: 'look at the card pricing', wait: false, origin: { kind: 'composer' } } as never)
  expect(context.join('\n')).toContain('a Card research [shop] (NOW)')

  const ui = await $.ui.mount({ plugin: 'northstar', surface: 'terminal', component: 'PromptHint', props: { isDraft: false, isWorking: false, hint: '? for shortcuts', modes: [] } } as never)
  expect(seen).toBe('· ◎ Now ◑ a Card research 1/2')
  await ui.unmount()
})

test('another label is open by default', async ($, on) => {
  on('state.get', () => view(state))
  const ui = await $.ui.mount(PANE('terminal'))
  expect(await button(ui, 'lother')).toBe('other')
  expect(await button(ui, 'g4')).toBe('▸ d Other repo work')
  await ui.unmount()
})

test('a closed label shows only its header', async ($, on) => {
  on('state.get', () => view(state, 'other'))
  const ui = await $.ui.mount(PANE('terminal'))
  expect((await button(ui, 'lother'))?.startsWith('▸ other')).toBe(true)
  expect(await button(ui, 'g4')).toBeUndefined()
  await ui.unmount()
})

test('work in progress spins in the pane', async ($, on) => {
  const r = applyOp(state, { kind: 'start', goal: 1, sub: 2 }, AT)
  const r2 = 'error' in r ? r : applyOp(r.state, { kind: 'start', goal: 2 }, AT)
  if ('error' in r2) throw new Error(r2.error)
  on('state.get', (_, e) => ((e as { key: string }).key === 'frame' ? { value: { value: 3, version: 1 } } : view(r2.state)) as never)
  on('clock.now', () => ({ value: Date.parse(AT) + 60_000 }) as never)
  const ui = await $.ui.mount(PANE('terminal'))
  expect(await button(ui, 's1.2')).toContain('⠸ a2 Pricing call')
  expect(await button(ui, 'g2')).toMatch(/^⠸ b Demo prep/)
  expect(await button(ui, 'g1')).toMatch(/^▶ a/) // open: only the step spins
  await ui.unmount()
})

test('a closed goal spins while one of its steps is in progress', async ($, on) => {
  const s = build([{ kind: 'start', goal: 1, sub: 2 }], AT, state)
  on('state.get', (_, e) => ((e as { key: string }).key === 'frame' ? { value: { value: 3, version: 1 } } : view(s, '§1')) as never)
  on('clock.now', () => ({ value: Date.parse(AT) + 60_000 }) as never)
  const ui = await $.ui.mount(PANE('terminal'))
  expect(await button(ui, 'g1')).toMatch(/^⠸ a/)
  await ui.unmount()
})

test('a summary draws framed with accent keys and a post', async ($, on) => {
  const out = (text: string) => ({ plugin: 'northstar', surface: 'terminal', component: 'CommandOutput', props: { command: 'ns', args: 'yesterday', text, isErrored: false } }) as never
  const text = 'Tue 17 Nov\nPLANNED     2 goals open\nDONE        ✓ Draft (Ship docs)\n                sandbox next week\n\nPOST\nDrafted the docs.'
  const ui = await $.ui.mount(out(text))
  expect(await texts(ui, /^PLANNED/)).toBe('PLANNED     2 goals open')
  expect(await texts(ui, /^POST$/)).toBe('POST')
  expect(await texts(ui, /^Drafted the docs\.$/)).toBe('Drafted the docs.')
  await ui.unmount()
})

test('Today lists the newest five with a grouping card, and Group files them', async ($, on) => {
  let s = build([{ kind: 'add', texts: ['Card research'], label: 'shop' }, { kind: 'sub', goal: 1, texts: ['Read docs'] }, { kind: 'tick', goal: 1, sub: 1 }])
  for (const text of ['a', 'b', 'c', 'd', 'e']) s = build([{ kind: 'did', text, label: 'shop' }], AT, s)
  s = build([{ kind: 'group', title: 'Letters', ids: [3, 4, 5] }], AT, s)
  const shown = live(on, s)
  let ui = await $.ui.mount(PANE('terminal'))
  expect(await button(ui, 'today')).toMatch(/^▸ Done today +7$/)
  // Closed, the card still shows.
  expect(await texts(ui, /^Group as a goal\?$/)).toBe('Group as a goal?')
  expect(await texts(ui, /t7 e$/)).toBeUndefined()
  await ui.press({ key: 'today' })
  expect(shown().flipped).toEqual(['§today'])
  await ui.unmount()
  ui = await $.ui.mount(PANE('terminal'))
  expect(await texts(ui, /· t7 e$/)).toBe('  · t7 e')
  expect(await texts(ui, /✓ t1 Read docs$/)).toBeUndefined() // the oldest two are past the first five
  expect(await button(ui, 'all')).toContain('+2 more')
  expect(await button(ui, 'accept')).toBe('[ Group ]')
  await ui.unmount()
})

test('a goal card shows above the goals with Add and Dismiss', async ($, on) => {
  const s = build([{ kind: 'offer', title: 'Cash forecast spike', label: 'shop' }])
  on('state.get', () => view(s))
  const ui = await $.ui.mount(PANE('terminal'))
  expect(await texts(ui, /^Track as a goal\?$/)).toBe('Track as a goal?')
  expect(await button(ui, 'take')).toBe('[ Add ]')
  expect(await button(ui, 'pass')).toBe('[ Dismiss ]')
  await ui.unmount()
})

test('another live tab\'s goal sits closed in its repo group', async ($, on) => {
  const two = build([
    { kind: 'focus', goal: 2, label: 'shop', session: 'a' },
    { kind: 'focus', goal: 1, label: 'shop', session: 'b' },
    { kind: 'focus', goal: 3, label: 'shop', session: 'old' },
  ], AT, build([], '2026-11-17T09:00:00+02:00', state))
  // 'old' spoke yesterday: no longer a live tab.
  two.sessions!.old!.at = '2026-11-18T01:00:00+02:00'
  on('state.get', () => ({ value: { value: { state: two, label: 'shop', today: DAY, session: 'a' }, version: 1 } }))
  on('clock.now', () => ({ value: Date.parse(AT) }))
  const ui = await $.ui.mount(PANE('terminal'))
  expect(await button(ui, 'g2')).toBe('▶ b Demo prep')
  expect(await button(ui, 'g1')).toMatch(/^▸ a Card research +1 left$/)
  expect(await button(ui, 's1.2')).toBeUndefined()
  await ui.unmount()
})

test('a click that cannot be saved says so', async ($, on) => {
  const toasts: string[] = []
  on('state.get', () => view(state))
  on('env.get', () => ({ value: '/home/u' }))
  on('session.id', () => ({ value: 's' }) as never)
  on('clock.now', () => ({ value: new Date(AT).getTime() }))
  on('fs.exists', () => ({ value: true }))
  on('fs.list', () => ({ value: [] }))
  on('fs.write', () => Promise.reject(new Error('EACCES')))
  on('ui.toast', (_, e) => (toasts.push(JSON.stringify(e)), { value: undefined }) as never)
  const ui = await $.ui.mount(PANE('terminal'))
  await ui.press({ key: 's1.2' })
  expect(toasts.join()).toContain('Not saved: ')
  await ui.unmount()
})

// The tree as rows of text, for the settings below.
const el = { Box: 'Box', Text: 'Text', Button: 'Button' }
const flatText = (n: any): string => (n == null || n === false ? '' : Array.isArray(n) ? n.map(flatText).join('') : typeof n === 'object' ? flatText(n.props?.children ?? n.children) + (n.type === 'Button' ? '\n' : '') : String(n))
const draw = (s: State, opts: object, extra: object = {}) =>
  flatText(paneTree(el as never, { state: s, label: 'shop', today: DAY, opts, ...extra } as never, 40, { spin: () => null, focus: () => {}, accept: () => {}, dismiss: () => {} } as never))
const steps = build([{ kind: 'sub', goal: 2, texts: ['Slides'] }], AT, state)

test('openGoals: current, all or none start open, and a click goes against that', () => {
  const [now, two] = [/a2 Pricing call/, /b1 Slides/]
  const opens = (openGoals: string | undefined, ...flipped: string[]) => [now, two].map(re => re.test(draw(steps, { openGoals }, { flipped })))
  expect(opens(undefined)).toEqual([true, false])
  expect(opens('current')).toEqual([true, false])
  expect(opens('all')).toEqual([true, true])
  expect(opens('none')).toEqual([false, false])
  expect(draw(steps, { openGoals: 'none' })).toContain('next: Pricing call')
  expect(opens('all', '§2')).toEqual([true, false])
  expect(opens('none', '§1')).toEqual([true, false])
  // The a key: opens all, or closes all when they start open.
  expect(opens('none', '§every')).toEqual([true, true])
  expect(opens('all', '§every')).toEqual([false, false])
})

test('openGoals all and none: moving to another goal keeps what was opened or closed by hand', () => {
  const at = (goal: number): View => ({ state: { ...state, focus: { shop: goal } }, label: 'shop', today: DAY, flipped: ['§1', '§2'] })
  for (const mode of ['all', 'none'] as const) expect(follow(at(1), at(2), mode).flipped).toEqual(['§1', '§2'])
  expect(follow(at(1), at(2), 'current').flipped).toEqual([])
})

test('doneToday: closed, open or hidden; hidden keeps the grouping card', () => {
  const s = build([{ kind: 'did', text: 'Fixed it', label: null }, { kind: 'did', text: 'b', label: null }, { kind: 'did', text: 'c', label: null }], AT, state)
  expect(draw(s, {})).toMatch(/▸ Done today/)
  expect(draw(s, {})).not.toContain('Fixed it')
  expect(draw(s, { doneToday: 'open' })).toContain('Fixed it')
  expect(draw(s, { doneToday: 'open' }, { flipped: ['§today'] })).not.toContain('Fixed it')
  for (const flipped of [[], ['§today']]) expect(draw(s, { doneToday: 'hidden' }, { flipped })).not.toMatch(/Done today|Fixed it/)
  const card = draw(build([{ kind: 'group', title: 'Letters', ids: [2, 3, 4] }], AT, s), { doneToday: 'hidden' })
  expect(card).toMatch(/Group as a goal\?.*\[ Group \]/s)
  expect(card).not.toContain('Done today')
})

test('goalsShown repo: this repo and the current goal, the rest and their parked goals behind one row', () => {
  const opts = { goalsShown: 'repo' }
  const parked = [2, 4].map(id => ({ goal: state.goals.find(g => g.id === id)!, why: 'idle' as const, days: 4 }))
  expect(draw(state, {})).not.toContain('outside this repo')
  const shut = draw(state, opts, { parked, flipped: ['§parked'] })
  expect(shut).toContain('▸ 3 goals outside this repo')
  expect(shut).toMatch(/Parked +1\n/)
  expect(shut).toContain('b Demo prep')
  expect(shut).not.toMatch(/c Write|d Other|e A very|General/)
  for (const key of ['§outside', '§every']) {
    const all = draw(state, opts, { parked, flipped: ['§parked', key] })
    expect(all).toContain('▾ 3 goals outside this repo')
    expect(all).toMatch(/c Write post.*Parked +2\n.*d Other repo work/s)
  }
  // The current goal shows whatever its repo.
  expect(draw({ ...state, focus: { shop: 4 } }, opts)).toMatch(/▶ d Other repo work.*▸ 2 goals outside this repo/s)
})

test('the key hint names only the sections on screen', () => {
  const s = build([{ kind: 'add', texts: ['Mine'], label: 'shop' }, { kind: 'add', texts: ['Far'], label: 'other' }])
  const v = { state: s, label: 'shop', today: DAY, parked: [{ goal: s.goals[1]!, days: 3, why: 'waiting' as const }] }
  expect(keyHint({ ...v, parked: [] })).toBe('a all')
  expect(keyHint(v)).toBe('p parked · a all')
  expect(keyHint({ ...v, opts: { goalsShown: 'repo' } })).toBe('a all')
  expect(keyHint({ ...v, opts: { goalsShown: 'repo' }, flipped: ['§every'] })).toBe('p parked · a all')
  const did = build([{ kind: 'did', text: 'Fix', label: null }], AT, s)
  expect(keyHint({ ...v, state: did })).toBe('t today · p parked · a all')
  expect(keyHint({ ...v, state: did, opts: { doneToday: 'hidden' } })).toBe('p parked · a all')
})

test('settings reach the plugin pane; the row and /ns @label open what goalsShown leaves out', { options: { openGoals: 'none', goalsShown: 'repo', doneToday: 'open' } }, async ($, on) => {
  const now = live(on, build([{ kind: 'did', text: 'Fixed it', label: null }], AT, state))
  on('clock.now', () => ({ value: Date.parse(AT) }))
  on('session.id', () => ({ value: undefined }) as never)
  on('env.get', () => ({ value: '/home/u' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const ui = await $.ui.mount(PANE('terminal'))
  expect(await button(ui, 's1.2')).toBeUndefined()
  expect(await button(ui, 'g4')).toBeUndefined()
  expect(await button(ui, 'today')).toMatch(/^▾ Done today/)
  await ui.press({ key: 'outside' })
  expect(now().flipped).toEqual(['§outside'])
  await ui.press({ key: 'outside' })
  await ui.unmount()
  const show = () => $.command.run({ command: 'ns', args: '@other' } as never)
  await show()
  expect(now().flipped).toEqual(['§outside'])
  await show()
  expect(now().flipped).toEqual(['§outside', 'other'])
})

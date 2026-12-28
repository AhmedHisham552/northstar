import { expect, test } from 'claude-code/testing'

import { applyOp, emptyState, nameOf, named } from './model'
import type { Goal, Op, State } from './model'
import { parse } from './parse'
import { paneTree } from './view'

const AT = '2026-11-18T10:00:00.000Z'
const build = (ops: Op[], from = emptyState()) =>
  ops.reduce((s, op) => {
    const r = applyOp(s, op, AT)
    if ('error' in r) throw new Error(r.error)
    return r.state
  }, from)
const add = (n: number, from?: State) => build([{ kind: 'add', texts: Array.from({ length: n }, (_, i) => `G${i}`), label: null }], from)
const names = (s: State) => s.goals.filter(g => !g.doneAt).map(g => nameOf(s, g.id))
const done = (goal: number): Op => ({ kind: 'done', goal })

test('letters are handed out in turn; a freed one rests until the others had theirs', () => {
  let s = add(3)
  expect(names(s)).toEqual(['a', 'b', 'c'])
  s = add(1, build([done(2)], s))
  expect(names(s)).toEqual(['a', 'c', 'd']) // not b again
  // Order, label and parking change nothing.
  s = build([{ kind: 'order', goal: 4, dir: 'top' }, { kind: 'tag', goal: 1, label: 'x' }, { kind: 'wait', goal: 3, on: 'y' }], s)
  expect([1, 3, 4].map(id => nameOf(s, id))).toEqual(['a', 'c', 'd'])
  s = add(18, s)
  expect(names(s).at(-1)).toBe('z')
  s = add(1, s)
  expect(names(s).at(-1)).toBe('b') // round again, to the only free one
  expect(names(s).join('')).not.toMatch(/[ilot]/)
})

test('past 22 open goals the names have two letters, never a command word', () => {
  const s = add(500)
  const all = names(s)
  expect(all.slice(20, 24)).toEqual(['y', 'z', 'aa', 'ab'])
  expect(new Set(all).size).toBe(500)
  expect(all.filter(n => ['up', 'rm'].includes(n) || n.startsWith('#'))).toEqual([])
  // A single letter that comes free is used before another pair.
  expect(names(add(1, build([done(5)], add(23)))).at(-1)).toBe('e')
  expect(names(add(490, add(23))).at(-1)).toBe('#513') // out of names: the number still works
})

test('a reopened goal keeps its letter while it is free, else gets the next one', () => {
  const s = build([done(1)], add(2))
  expect(nameOf(build([{ kind: 'sub', goal: 1, texts: ['x'] }], s), 1)).toBe('a')
  const taken = add(21, s) // round to a
  expect([nameOf(taken, 23), nameOf(taken, 1)]).toEqual(['a', '#1'])
  const back = build([{ kind: 'sub', goal: 1, texts: ['x'] }], taken)
  expect([nameOf(back, 23), nameOf(back, 1)]).toEqual(['a', 'aa'])
})

test('a file an older version wrote is healed the same way each time, and given letters stay', () => {
  const goal = (id: number, doneAt: string | null = null): Goal => ({ id, text: `G${id}`, label: null, progress: null, createdAt: AT, doneAt, nextSub: 1, subs: [] })
  const old: State = { version: 2, nextId: 90, focus: {}, goals: [goal(53), goal(7, AT), goal(61)], today: { day: '2026-11-18', items: [{ ref: '#7', text: 'G7', label: null }, { id: 80, text: 'x', label: null }] } }
  const s = named(structuredClone(old))
  expect(s.letters).toEqual({ a: 53, b: 61 })
  expect(s.today!.items.map(i => i.n)).toEqual([1, 2])
  expect(named(structuredClone(old))).toEqual(s)
  expect(named(structuredClone(s))).toEqual(s)
  // 0.7.1 puts a new goal first and reopens another: the letters above do not move.
  s.goals = [goal(90), ...s.goals.map(g => ({ ...g, doneAt: null }))]
  s.today!.items.unshift({ id: 81, text: 'y', label: null })
  expect(named(s).letters).toEqual({ a: 53, b: 61, c: 90, d: 7 })
  expect(s.today!.items.map(i => i.n)).toEqual([3, 1, 2])
})

const s = add(23, build([{ kind: 'did', text: 'x', label: null }]))
const op = (args: string) => {
  const c = parse(args, s)
  return c.kind === 'op' ? c.op : c.kind === 'ops' ? c.ops : c
}

test('every command takes letters in any case, and numbers', () => {
  for (const [a, b] of [
    ['sub B x; y', 'sub 2 x; y'], ['tick a10 "n"', 'tick 1.10 "n"'], ['tick #A.10', 'tick #1.10'], ['a 60 "half"', '1 60 "half"'], ['aa 5', '23 5'],
    ['done b "n"', 'done #2 "n"'], ['rm a, B2', 'rm 1, 2.2'], ['rm [a,b]', 'rm [1,2]'], ['focus C', 'focus 3'], ['start a2 b', 'start 1.2 2'], ['stop a2', 'stop 1.2'],
    ['rename a New name', 'rename 1 New name'], ['rename a2 A step', 'rename 1.2 A step'], ['move a, b @x', 'move 1, 2 @x'], ['up a2', 'up 1.2'], ['down b', 'down 2'], ['top aa3', 'top 23.3'],
    ['wait a2 a reply', 'wait 1.2 a reply'], ['wait b legal', 'wait 2 legal'], ['unwait a2', 'unwait 1.2'], ['work a b2 workflow', 'work 1 2.2 workflow'], ['undo T3', 'undo 3'], ['group Fixes: t1, t2', 'group Fixes: 1, 2'],
    ['pull Jira: P-1 One => b; P-2 Two => link C; P-3 Three => new', 'pull Jira: P-1 One => 2; P-2 Two => link 3; P-3 Three => new'],
  ]) {
    expect(op(a!)).toEqual(op(b!))
    expect(op(a!)).not.toMatchObject({ kind: 'help' })
  }
  expect(op('tick a10')).toEqual({ kind: 'tick', goal: 1, sub: 10 })
})

test('a letter no goal has is an error; a finished goal answers to its letter until it moves on', () => {
  const few = build([done(1)], add(2))
  for (const line of ['done z', 'z 60', 'tick z2', 'rm b, z', 'work z', 'pull Jira: P-1 One => z']) expect(parse(line, few)).toEqual({ kind: 'error', text: 'no goal z' })
  expect(parse('sub a more', few)).toMatchObject({ op: { goal: 1 } })
  expect(parse('sub a more', build([{ kind: 'rm', goal: 1 }], few))).toEqual({ kind: 'error', text: 'no goal a' })
})

test('free text is never read as a letter', () => {
  const adds = (text: string) => ({ kind: 'add', texts: [text], label: null })
  expect(op('did a big refactor')).toEqual({ kind: 'did', text: 'a big refactor', label: '@here' })
  expect(op('offer a new page')).toEqual({ kind: 'offer', title: 'a new page', label: '@here' })
  expect(op('add a new page')).toEqual(adds('a new page'))
  expect(op('add a')).toEqual(adds('a'))
  expect(op('a new page')).toEqual(adds('a new page'))
  expect(op('a 60 page report')).toEqual(adds('a 60 page report'))
  expect(op('qa 3')).toEqual(adds('qa 3')) // no goal has qa
  for (const line of ['done a big refactor', 'focus a new page', 'start a new page', 'rm a new page', 'a', 'a2', 'z']) expect(op(line)).toEqual({ kind: 'help' })
})

test('undo and group go by the numbers under Done today, whatever the logged ids are', () => {
  let t = build([{ kind: 'did', text: 'x', label: null }, { kind: 'undo' }, done(1), { kind: 'did', text: 'y', label: null }, { kind: 'did', text: 'z', label: null }], add(1))
  expect(t.today!.items.map(i => [i.n, i.id, i.text])).toEqual([[1, undefined, 'G0'], [2, 2, 'y'], [3, 3, 'z']])
  expect(applyOp(t, { kind: 'undo', n: 1 }, AT)).toEqual({ error: 't1 is a finished goal or step, not logged work' })
  expect(build([{ kind: 'group', title: 'W', ids: [2, 3] }], t).today!.suggest!.ids).toEqual([2, 3])
  t = build([{ kind: 'undo', n: 2 }], t)
  expect(t.today!.items.map(i => i.n)).toEqual([1, 3]) // the others keep theirs
})

test('the pane lines up a2 with a10, and a with aa', () => {
  const text = (n: any): string => (n == null || n === false ? '' : Array.isArray(n) ? n.map(text).join('') : typeof n === 'object' ? text(n.props?.children ?? n.children) + (n.type === 'Button' ? '\n' : '') : String(n))
  const many = build([{ kind: 'sub', goal: 1, texts: Array.from({ length: 10 }, (_, i) => `S${i + 1}`) }, { kind: 'focus', goal: 1, label: null }], add(23))
  const out = text(paneTree({ Box: 'Box', Text: 'Text', Button: 'Button' } as never, { state: many, label: 'x', today: '2026-11-18' }, 40, { spin: () => null } as never))
  expect(out).toMatch(/▶ a {2}G0 /)
  expect(out).toMatch(/▸ aa G22/)
  expect(out).toContain('○ a2  S2')
  expect(out).toContain('○ a10 S10')
})

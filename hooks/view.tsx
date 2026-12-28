import { focused } from './brief'
import { labelName, nameOf, progressOf, shownToday } from './model'
import type { Parked } from './model'
import type { Opts } from './ops'
import type { Goal, PullItem, State, View } from '../types'

export type { View }
// parked: worked out by register from the user's options; empty when nothing is parked. opts: the pane's settings, each unset one at its default.
type Shown = View & { state: State; parked?: Parked[]; opts?: Partial<Pick<Opts, 'openGoals' | 'doneToday' | 'goalsShown'>> }
// The surface's element table, as $.ui.resolve(e) returns it.
type Els = { Box: any; Text: any; Button: any }
type Act = {
  // Left out where nothing can be clicked: no "work on this" row then.
  focus?: (goal: number) => void
  tick: (goal: number, sub: number, done: boolean) => void
  toggle: (key: string) => void
  spin: (key: string) => string | null
  accept: () => void
  dismiss: () => void
  take: () => void
  pass: () => void
  pick: (key: string) => void
  takePull: () => void
  passPull: () => void
  fill: (text: string) => void
  order: (goal: number, sub: number | undefined, dir: 'up' | 'down', among?: number[]) => void
  // Set by the pane while the ⇅ toggle is on: rows show arrows instead of acting on a click.
  ordering?: boolean
}

const ACCENT = 'claude'

export const fit = (text: string, width: number) => (text.length <= width ? text : `${text.slice(0, Math.max(0, width - 1))}…`)

// What the user flipped away from its default. § can't start a repo label, so a bare name is a repo heading (open by default);
// the rest start closed, except this session's goal; openGoals and doneToday change that.
const TODAY = '§today'
const ALL = '§all'
const TODAY_ROWS = 5
const PARKED = '§parked'
const ORDER = '§order'
const EVERY = '§every'
export const OUTSIDE = '§outside'
const goalKey = (id: number) => `§${id}`
const doneKey = (id: number) => `§${id}✓`
export const KEYS_OF = { t: TODAY, p: PARKED, a: EVERY } as Record<string, string>

const isFlipped = (v: View, key: string) => (v.flipped ?? []).includes(key)
export const flip = (v: View, key: string): View => ({ ...v, flipped: isFlipped(v, key) ? v.flipped!.filter(k => k !== key) : [...(v.flipped ?? []), key] })

// A new focus opens its goal and closes the last one, whatever was clicked before. With openGoals all or none the default ignores focus, so clicks stay.
export function follow(old: View | null, v: View, openGoals: Opts['openGoals'] = 'current'): View {
  if (openGoals !== 'current') return v
  const [a, b] = [old, v].map(x => (x?.state ? focused({ ...x, state: x.state })?.id : undefined))
  return a === b ? v : { ...v, flipped: (v.flipped ?? []).filter(k => k !== goalKey(a!) && k !== goalKey(b!)) }
}

// One row in parts: mark, letter dim, tracker key, text, note on the right, flush. Dim, not the theme's subtle, which can be as bright as text. right '' only fills the row, for arrows after it.
type Parts = { mark: string; num?: string; text: string; right?: string; indent?: string; key?: string; markColor?: string; textColor?: string; rightColor?: string; bold?: boolean; dim?: boolean }
const KEY_ROOM = 8
const WAIT = 'warning'
function parts(ui: Els, p: Parts, width: number) {
  const { Text } = ui
  const lead = `${p.indent ?? ''}${p.mark} ${p.num ? `${p.num} ` : ''}`
  const left = width - lead.length - (p.right ? p.right.length + 1 : 0)
  // A narrow pane keeps the title and drops the tracker key.
  const key = p.key && left - p.key.length - 1 >= KEY_ROOM ? `${p.key} ` : ''
  const room = Math.max(1, left - key.length)
  return [
    p.indent ?? '',
    <Text color={p.markColor} dimColor={!p.markColor}>{p.mark}</Text>,
    ' ',
    ...(p.num ? [<Text dimColor>{p.num}</Text>, ' '] : []),
    ...(key ? [<Text color="suggestion">{key}</Text>] : []),
    <Text color={p.textColor} dimColor={p.dim} bold={p.bold}>{p.right === undefined ? fit(p.text, room) : fit(p.text, room).padEnd(room + (p.right ? 1 : 0))}</Text>,
    ...(p.right ? [<Text color={p.rightColor} dimColor={!p.rightColor}>{p.right}</Text>] : []),
  ]
}

const note = (ui: Els, text: string, width: number) => <ui.Text dimColor>{fit(text, width)}</ui.Text>

// ↑ ↓ on the right of a row while reordering; a · holds the place of an arrow that can't move.
const ARROWS = 4
function arrowRow(ui: Els, row: unknown[], key: string, up: (() => void) | null, down: (() => void) | null) {
  const { Box, Text, Button } = ui
  const arrow = (k: string, glyph: string, fn: (() => void) | null) =>
    fn ? <Button key={`${k}${key}`} plain onPress={fn}><Text color={ACCENT}>{glyph}</Text></Button> : <Text dimColor>·</Text>
  return (
    <Box>
      <Text>{row}</Text>
      <Text> </Text>
      {arrow('up', '↑', up)}
      <Text> </Text>
      {arrow('dn', '↓', down)}
    </Box>
  )
}

// A goal's steps, each one a click to tick or untick. A waiting one is dim; only Parked says what it waits for.
function stepRows(ui: Els, v: Shown, g: Goal, steps: Goal['subs'], width: number, act: Act, indent: string, parked?: boolean) {
  const wide = Math.max(...g.subs.map(s => nameOf(v.state, g.id, s.id).length))
  return steps.flatMap((s, i) => {
    const spin = s.done ? null : act.spin(`${g.id}.${s.id}`)
    const wait = s.done ? undefined : s.wait
    const ordering = act.ordering && !s.done
    // Terminals may draw ⏸ two cells wide: it starts a cell early, so the letter stays clear of it and in line.
    const paused = !!wait && !spin
    const cells = parts(ui, { indent: paused ? indent.slice(1) : indent, mark: s.done ? '✓' : spin ?? (paused ? '⏸ ' : '○'), num: nameOf(v.state, g.id, s.id).padEnd(wide), text: s.text, dim: s.done || !!wait, ...(s.key ? { key: s.key } : {}), markColor: s.done ? 'success' : paused ? WAIT : ACCENT, ...(ordering ? { right: '' } : wait && !parked ? { right: 'waiting', rightColor: WAIT } : {}) }, ordering ? width - ARROWS : width)
    const among = steps.map(x => x.id)
    const row = ordering ? (
      arrowRow(ui, cells, `${g.id}.${s.id}`, i > 0 ? () => act.order(g.id, s.id, 'up', among) : null, i < steps.length - 1 ? () => act.order(g.id, s.id, 'down', among) : null)
    ) : (
      <ui.Button key={`s${g.id}.${s.id}`} plain onPress={() => act.tick(g.id, s.id, !s.done)}>{cells}</ui.Button>
    )
    return wait && parked ? [row, note(ui, `${indent}  waiting on ${wait.on}`, width)] : [row]
  })
}

// What is left in a goal, on the right of its row.
const leftOf = (g: Goal) => {
  const n = g.subs.filter(s => !s.done).length
  return n ? `${n} left` : g.subs.length ? 'all done' : progressOf(g) ? `${progressOf(g)}%` : undefined
}

// A closed goal's second line: the next step, or what everything waits for.
function nextLine(g: Goal) {
  const open = g.subs.filter(s => !s.done)
  const next = open.find(s => !s.wait)
  const on = g.wait?.on ?? (next ? undefined : open[0]?.wait?.on)
  return on ? `waiting: ${on}` : next ? `next: ${next.text}` : ''
}

// One goal, closed (title and next step) or open (its steps). among: the ids it is ordered with. parked: how it sits under Parked.
function goalTree(ui: Els, v: Shown, g: Goal, width: number, act: Act, among: number[] = [], parked?: Parked) {
  const { Box, Text, Button } = ui
  const now = g === focused(v)
  const mode = v.opts?.openGoals ?? 'current'
  const starts = mode === 'current' ? now : mode === 'all'
  // The a key opens every goal; when all start open and none are left out, it closes them.
  const open = isFlipped(v, EVERY) ? mode !== 'all' || v.opts?.goalsShown === 'repo' : starts !== isFlipped(v, goalKey(g.id))
  const left = g.subs.filter(s => !s.done)
  const done = g.subs.filter(s => s.done)
  const spin = act.spin(`${g.id}`) ?? (open ? null : left.map(s => act.spin(`${g.id}.${s.id}`)).find(Boolean))
  const arrows = act.ordering && among.length > 0
  const right = parked ? `${parked.days}d` : leftOf(g)
  const wide = Math.max(...v.state.goals.filter(x => !x.doneAt).map(x => nameOf(v.state, x.id).length))
  // An open goal that is not this session's offers to become it, before the count.
  const pick = open && !now && act.focus && !act.ordering ? (width < 44 ? '▶' : '▶ work on this') : ''
  const tail = pick && right ? `  ${right}` : ''
  const row = parts(ui, { indent: parked ? '  ' : '', mark: spin || (now ? '▶' : open ? '▾' : '▸'), num: nameOf(v.state, g.id).padEnd(wide), text: g.text, right: arrows || pick ? '' : right, ...(parked ? { dim: true } : { bold: true }), ...(now ? { textColor: ACCENT } : {}), ...(now || spin ? { markColor: ACCENT } : {}), ...(g.key ? { key: g.key } : {}) }, arrows ? width - ARROWS : pick ? width - pick.length - tail.length - 1 : width)
  const i = among.indexOf(g.id)
  const indent = parked ? '    ' : '  '
  const next = parked ? '' : nextLine(g)
  return (
    <Box flexDirection="column">
      {arrows
        ? arrowRow(ui, row, `${g.id}`, i > 0 ? () => act.order(g.id, undefined, 'up', among) : null, i < among.length - 1 ? () => act.order(g.id, undefined, 'down', among) : null)
        : act.ordering ? <Text>{row}</Text> : pick ? (
          <Box>
            <Button key={`g${g.id}`} plain onPress={() => act.toggle(goalKey(g.id))}>{row}</Button>
            <Text> </Text>
            <Button key={`f${g.id}`} plain onPress={() => act.focus!(g.id)}><Text color={ACCENT}>▶</Text><Text dimColor>{pick.slice(1)}</Text></Button>
            <Text dimColor>{tail}</Text>
          </Box>
        ) : <Button key={`g${g.id}`} plain onPress={() => act.toggle(goalKey(g.id))}>{row}</Button>}
      {open && now && g.detail && <Box paddingLeft={2}><Text dimColor wrap="wrap">{fit(g.detail, width * 4)}</Text></Box>}
      {/* A goal that waits as a whole says so open or closed. */}
      {next && (!open || g.wait) && note(ui, `  ${next}`, width)}
      {open && parked && g.wait && note(ui, `${indent}waiting on ${g.wait.on}`, width)}
      {open && stepRows(ui, v, g, left, width, act, indent, !!parked)}
      {open && done.length > 0 && (
        <Button key={`d${g.id}`} plain onPress={() => act.toggle(doneKey(g.id))}>
          {parts(ui, { indent, mark: '✓', markColor: 'success', text: `${done.length} done`, dim: true }, width)}
        </Button>
      )}
      {open && isFlipped(v, doneKey(g.id)) && stepRows(ui, v, g, done, width, act, `${indent}  `)}
      {open && parked?.why === 'no next step' && (
        <Box>
          <Text dimColor>{`${indent}${width < 27 ? '' : 'no next step · '}`}</Text>
          <Button key={`pn${g.id}`} plain onPress={() => act.fill(`/ns sub ${nameOf(v.state, g.id)} `)}><Text color={ACCENT}>add one</Text></Button>
        </Box>
      )}
    </Box>
  )
}

// A heading that opens and closes its section, with how many are in it.
const section = (ui: Els, act: Act, key: string, toggle: string, name: string, open: boolean, n: number, width: number) => (
  <ui.Button key={key} plain onPress={() => act.toggle(toggle)}>
    <ui.Text dimColor>{`${open ? '▾' : '▸'} ${name}`.padEnd(width - String(n).length) + n}</ui.Text>
  </ui.Button>
)

// A card's two actions sit under its border, lined up with the card's text; each is a top-level row like every other button.
function cardButtons(ui: Els, width: number, yes: [string, string, () => void], no: [string, string, () => void]) {
  const { Box, Text, Button } = ui
  return (
    <Box paddingLeft={2}>
      <Button key={yes[0]} plain onPress={yes[2]}><Text color={ACCENT} bold>{yes[1]}</Text></Button>
      <Text>{width < 24 ? ' ' : '  '}</Text>
      <Button key={no[0]} plain onPress={no[2]}><Text dimColor>{no[1]}</Text></Button>
    </Box>
  )
}

// Tasks Claude pulled from the tracker, one line each: tick, key, title, and where it goes; Add files the ticked ones.
function pullCard(ui: Els, v: Shown, width: number, act: Act) {
  const { Box, Text, Button } = ui
  const p = v.state.pull
  if (!p) return null
  const inner = Math.max(1, width - 4)
  const picked = p.items.filter(i => !i.skip).length
  const tasks = p.items.filter(i => !i.link)
  const links = p.items.filter(i => i.link)
  const keyW = Math.max(...p.items.map(i => i.key.length))
  const where = (i: PullItem) => (i.goal === null ? 'new' : i.link ? `key of ${nameOf(v.state, i.goal)}` : nameOf(v.state, i.goal))
  const rightW = Math.max(...p.items.map(i => where(i).length))
  const row = (i: PullItem) => (
    <Button key={`p${i.key}`} plain onPress={() => act.pick(i.key)}>
      <Text color={i.skip ? 'subtle' : 'success'}>{i.skip ? '[ ]' : '[✓]'}</Text>
      {' '}
      <Text dimColor>{i.key.padEnd(keyW + 2)}</Text>
      <Text dimColor={i.skip}>{fit(i.text, Math.max(1, inner - keyW - rightW - 7)).padEnd(Math.max(1, inner - keyW - rightW - 7) + 1)}</Text>
      <Text dimColor>{where(i).padStart(rightW)}</Text>
    </Button>
  )
  const count = [`${tasks.length} task${tasks.length === 1 ? '' : 's'} not in your goals`, ...(links.length ? [`${links.length} parent${links.length === 1 ? '' : 's'}`] : [])].join(' · ')
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
        <Text color={ACCENT} bold>{fit(`Assigned to you · ${p.source}`, inner)}</Text>
        <Box marginBottom={1}><Text dimColor>{fit(count, inner)}</Text></Box>
        {tasks.map(row)}
        {links.length > 0 && (
          <Box flexDirection="column" marginTop={tasks.length ? 1 : 0}>
            <Text dimColor>{fit('Parents of your goals', inner)}</Text>
            {links.map(row)}
          </Box>
        )}
      </Box>
      {cardButtons(ui, width, ['pullAdd', picked ? `[ Add ${picked} ]` : '[ Add ]', act.takePull], ['pullPass', '[ Dismiss ]', act.passPull])}
    </Box>
  )
}

// Open goals with nothing to do next, last in the pane; "work on this" brings one back.
function parkedTree(ui: Els, v: Shown, width: number, act: Act) {
  const list = v.parked ?? []
  if (!list.length) return null
  const open = isFlipped(v, PARKED)
  return (
    <ui.Box flexDirection="column">
      {section(ui, act, 'parked', PARKED, 'Parked', open, list.length, width)}
      {open && list.map(p => goalTree(ui, v, p.goal, width, act, [], p))}
    </ui.Box>
  )
}

// Claude's suggestion to track new work as a goal; nothing is added until Add is pressed.
function offerCard(ui: Els, v: Shown, width: number, act: Act) {
  const { Box, Text, Button } = ui
  const o = shownToday(v.state, v.today)?.offer
  if (!o) return null
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
        <Text color={ACCENT}>Track as a goal?</Text>
        <Text bold>{fit(o.title, Math.max(1, width - 4))}</Text>
      </Box>
      {cardButtons(ui, width, ['take', '[ Add ]', act.take], ['pass', '[ Dismiss ]', act.pass])}
    </Box>
  )
}

// What got finished today, newest first, plus the grouping card when Claude suggested one.
function todayTree(ui: Els, v: Shown, width: number, act: Act) {
  const { Box, Text, Button } = ui
  const t = shownToday(v.state, v.today)
  if (!t?.items.length) return null
  const hidden = v.opts?.doneToday === 'hidden'
  if (hidden && !t.suggest) return null
  const open = !hidden && (v.opts?.doneToday === 'open') !== isFlipped(v, TODAY)
  const all = !act.focus || isFlipped(v, ALL) // no clicks, so no +N more to press
  const items = [...t.items].reverse()
  const shown = all ? items : items.slice(0, TODAY_ROWS)
  const inner = Math.max(1, width - 4)
  const wide = Math.max(...shown.map(i => `t${i.n}`.length))
  const picked = t.suggest ? t.suggest.ids.map(id => t.items.find(i => i.id === id)).filter(Boolean) : []
  return (
    <Box flexDirection="column" marginBottom={v.parked?.length && (open || t.suggest) ? 1 : 0}>
      {!hidden && section(ui, act, 'today', TODAY, 'Done today', open, items.length, width)}
      {t.suggest && (
        <Box flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
          <Text color={ACCENT}>Group as a goal?</Text>
          <Text bold>{fit(t.suggest.title, inner)}</Text>
          {picked.map(i => <Text dimColor>{fit(`· ${i!.text}`, inner)}</Text>)}
        </Box>
      )}
      {t.suggest && cardButtons(ui, width, ['accept', '[ Group ]', act.accept], ['dismiss', '[ Dismiss ]', act.dismiss])}
      {open &&
        shown.map(i => (
          <Text>
            {/* A finished goal stands out from finished steps. */}
            {parts(ui, { indent: '  ', mark: i.ref ? '✓' : '·', num: `t${i.n}`.padEnd(wide), text: i.text, ...(i.ref ? { markColor: 'success' } : {}), ...(i.ref?.startsWith('#') ? { bold: true } : { dim: true }) }, width)}
          </Text>
        ))}
      {open && act.focus && items.length > TODAY_ROWS && (
        <Button key="all" plain onPress={() => act.toggle(ALL)}>
          <Text dimColor>{all ? '    show less' : `    +${items.length - TODAY_ROWS} more`}</Text>
        </Button>
      )}
    </Box>
  )
}

// goalsShown repo: goals outside this repo, parked ones too, wait behind one row; the current goal always shows.
function split(all: Shown) {
  const now = focused(all)
  const outside = all.opts?.goalsShown === 'repo' ? all.state.goals.filter(g => !g.doneAt && g !== now && g.label !== all.label) : []
  const every = isFlipped(all, OUTSIDE) || isFlipped(all, EVERY)
  const left = every ? [] : outside
  return { now, outside, every, left, parked: (all.parked ?? []).filter(p => !left.includes(p.goal)) }
}

// The terminal pane's keys, each named only while its section is on screen.
export const keyHint = (v: Shown) =>
  [v.opts?.doneToday !== 'hidden' && shownToday(v.state, v.today)?.items.length && 't today', split(v).parked.length && 'p parked', 'a all'].filter(Boolean).join(' · ')

// rows: the pane's height, so Done today and Parked rest at its bottom; a longer list just pushes them down.
export function paneTree(ui: Els, all: Shown, width: number, base: Act, rows = 0) {
  const { Box, Text, Button } = ui
  const { now, outside, every, left, parked } = split(all)
  const v: Shown = { ...all, parked }
  const ordering = isFlipped(v, ORDER)
  const act = { ...base, ordering }
  const parkedIds = new Set((all.parked ?? []).map(p => p.goal.id))
  const open = v.state.goals.filter(g => !g.doneAt)
  const goals = open.filter(g => !parkedIds.has(g.id))
  const count = `  ${goals.length} goal${goals.length === 1 ? '' : 's'}`
  const toggle = ordering ? '⇅ done' : '⇅'
  const room = Math.max(1, width - toggle.length - count.length)
  const header = (
    <Box marginBottom={1}>
      <Text color={ACCENT} bold>{fit('✦ Northstar', room - 1).padEnd(room)}</Text>
      {open.length ? <Button key="order" plain onPress={() => act.toggle(ORDER)}><Text color={ordering ? ACCENT : 'subtle'}>{toggle}</Text></Button> : <Text>{' '.repeat(toggle.length)}</Text>}
      <Text dimColor>{count}</Text>
    </Box>
  )
  if (!open.length)
    return (
      <Box flexDirection="column" minHeight={rows}>
        {header}
        {offerCard(ui, v, width, act)}
        {pullCard(ui, v, width, act)}
        <Text dimColor>{v.state.goals.length ? 'Nothing open.' : 'No goals yet.'}</Text>
        <Text dimColor>/ns add &lt;text&gt;</Text>
        <Text> </Text>
        <Box flexGrow={1} />
        {todayTree(ui, v, width, act)}
      </Box>
    )
  // This repo, General, then the other repos, whose headings close and reopen them.
  const groups = new Map<string | null, Goal[]>([[v.label, []], [null, []]])
  for (const g of goals) if (g !== now && !left.includes(g)) groups.set(g.label, [...(groups.get(g.label) ?? []), g])
  const shown = [...groups].filter(([, list]) => list.length)
  const closed = (label: string | null | undefined) => !!label && label !== v.label && isFlipped(v, label)
  const drawn = shown.map(([label, list], i) => {
    const name = labelName(v.state, label)
    const n = String(list.length)
    const shut = closed(label)
    const room = width - n.length
    return (
      <Box flexDirection="column" marginBottom={shut && closed(shown[i + 1]?.[0]) ? 0 : 1}>
        {label === null || label === v.label ? <Text color="suggestion" bold>{fit(name, width)}</Text> : (
          <Button key={`l${label}`} plain onPress={() => act.toggle(label)}>
            <Text color="suggestion" bold>{shut ? fit(`▸ ${name}`, room - 1).padEnd(room) : fit(name, width)}</Text>
            {shut && <Text dimColor>{n}</Text>}
          </Button>
        )}
        {!shut && list.map(g => goalTree(ui, v, g, width, act, list.map(x => x.id)))}
      </Box>
    )
  })
  const own = shown[0]?.[0] === v.label ? 1 : 0
  if (outside.length)
    drawn.splice(own, 0, (
      <Box marginBottom={every && shown.length > own ? 0 : 1}>
        <Button key="outside" plain onPress={() => act.toggle(OUTSIDE)}>
          <Text dimColor>{fit(`${every ? '▾' : '▸'} ${outside.length} goal${outside.length === 1 ? '' : 's'} outside this repo`, width)}</Text>
        </Button>
      </Box>
    ))

  return (
    <Box flexDirection="column" minHeight={rows}>
      {header}
      {offerCard(ui, v, width, act)}
      {pullCard(ui, v, width, act)}
      {now && <Box marginBottom={1}>{goalTree(ui, v, now, width, act)}</Box>}
      {drawn}
      <Box flexGrow={1} />
      {todayTree(ui, v, width, act)}
      {parkedTree(ui, v, width, act)}
    </Box>
  )
}

const KEYS = /^(PLANNED|DONE|MOVED|STILL OPEN|WAITING|PARKED)?\s*$/

// The summary as the film draws it: the log framed with accent section keys, the post framed in the accent.
export function summaryTree(ui: Els, text: string) {
  const { Box, Text } = ui
  const [log = '', post = ''] = text.split('\n\nPOST\n')
  // The engine prefixes the plugin's name; notes stay in the text Claude reads and are left off screen.
  const [title = '', ...lines] = log.split('\n')
  return (
    <Box flexDirection="column">
      <Box flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
        <Text bold>{title.replace(/^[\w-]+: /, '')}</Text>
        {lines.filter(l => !l.startsWith(' '.repeat(16))).map(l => {
          if (!l.trim()) return <Text> </Text>
          const key = l.slice(0, 12)
          if (l.length > 12 && KEYS.test(key)) {
            const v = l.slice(12)
            const tick = v.match(/^(\s*)✓(.*)$/)
            return (
              <Text wrap="truncate-end">
                <Text color={ACCENT} bold>{key}</Text>
                {tick ? [tick[1], <Text color="success">✓</Text>, <Text dimColor={!!tick[1]}>{tick[2]}</Text>] : v}
              </Text>
            )
          }
          return <Text dimColor bold>{l}</Text>
        })}
      </Box>
      {post && (
        <Box flexDirection="column" borderStyle="round" borderColor={ACCENT} paddingX={1}>
          <Text color={ACCENT} bold>POST</Text>
          <Text>{post}</Text>
        </Box>
      )}
    </Box>
  )
}

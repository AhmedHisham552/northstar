import { focused } from './brief'
import { glyph, labelName, progressOf, shownToday, visibleGoals } from './model'
import type { Parked } from './model'
import type { Goal, PullItem, State, View } from '../types'

export type { View }
// parked: worked out by register from the user's options; empty when nothing is parked.
// others: goals other live sessions have as NOW.
type Shown = View & { state: State; parked?: Parked[]; others?: number[] }
// The surface's element table, as $.ui.resolve(e) returns it.
type Els = { Box: any; Text: any; Button: any }
type Act = {
  focus: (goal: number) => void
  tick: (goal: number, sub: number, done: boolean) => void
  toggle: (label: string) => void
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

// Only show a count once there is something to count.
const amount = (g: Goal) => (g.subs.length ? `${g.subs.filter(s => s.done).length}/${g.subs.length}` : progressOf(g) && !g.doneAt ? `${progressOf(g)}%` : '')

export const focusedGoal = focused

// A spinner frame replaces the glyph while the goal is being worked on.
const progressBar = (ui: Els, g: Goal, width: number) => {
  const { Text } = ui
  const filled = Math.round((width * progressOf(g)) / 100)
  return <Text><Text color={g.doneAt ? 'success' : ACCENT}>{'━'.repeat(filled)}</Text><Text color="subtle">{'─'.repeat(width - filled)}</Text></Text>
}
const goalMark = (g: Goal, act: Act) => (g.doneAt ? glyph(100) : act.spin(String(g.id)) ?? glyph(progressOf(g)))

// One row in parts: glyph in the accent (green once done), number dim, text, count dim and flush right.
type Parts = { mark: string; num: string; text: string; right: string; done: boolean; busy: boolean; indent?: string; key?: string; markColor?: string; rightColor?: string; dim?: boolean }
function parts(ui: Els, p: Parts, width: number) {
  const { Text } = ui
  const head = `${p.indent ?? ''}${p.mark} ${p.num} ${p.key ? `${p.key} ` : ''}`
  const room = Math.max(1, width - head.length - (p.right ? p.right.length + 1 : 0))
  const body = p.right ? fit(p.text, room).padEnd(room + 1) : fit(p.text, room)
  return [
    p.indent ?? '',
    <Text color={p.markColor ?? (p.done ? 'success' : ACCENT)}>{p.mark}</Text>,
    ' ',
    <Text color="subtle">{p.num}</Text>,
    ' ',
    ...(p.key ? [<Text color="suggestion">{p.key}</Text>, ' '] : []),
    <Text dimColor={p.done || p.dim} bold={p.busy}>{body}</Text>,
    ...(p.right ? [<Text color={p.rightColor ?? 'subtle'}>{p.right}</Text>] : []),
  ]
}

const WAIT = 'warning'
const waitLine = (ui: Els, on: string, indent: string, width: number) => <ui.Text color={WAIT}>{fit(`${indent}waiting on ${on}`, width)}</ui.Text>

// ↑ ↓ on the right of a row while reordering; a · holds the place of an arrow that can't move.
const ARROWS = 4
function arrowRow(ui: Els, row: unknown[], key: string, up: (() => void) | null, down: (() => void) | null) {
  const { Box, Text, Button } = ui
  const arrow = (k: string, glyph: string, fn: (() => void) | null) =>
    fn ? <Button key={`${k}${key}`} plain onPress={fn}><Text color={ACCENT}>{glyph}</Text></Button> : <Text color="subtle">·</Text>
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

// Sub-tasks under a goal, each one a click to tick or untick; a waiting one shows ⏸ and what it waits for.
function subRows(ui: Els, g: Goal, width: number, act: Act, only?: (s: Goal['subs'][number]) => boolean, indent = '  ') {
  const ordering = act.ordering && !only
  return g.subs.filter(s => !only || only(s)).flatMap((s, i, all) => {
    const spin = s.done ? null : act.spin(`${g.id}.${s.id}`)
    const waiting = !s.done && s.wait
    const cells = parts(ui, { indent, mark: s.done ? '✓' : waiting ? '⏸' : spin ?? '○', num: `${g.id}.${s.id}`, text: s.text, right: '', done: s.done, busy: !!spin, ...(s.key ? { key: s.key } : {}), ...(waiting ? { markColor: WAIT, dim: true } : {}) }, ordering ? width - ARROWS : width)
    const row = ordering ? (
      arrowRow(ui, cells, `${g.id}.${s.id}`, i > 0 ? () => act.order(g.id, s.id, 'up') : null, i < all.length - 1 ? () => act.order(g.id, s.id, 'down') : null)
    ) : (
      <ui.Button key={`s${g.id}.${s.id}`} plain onPress={() => act.tick(g.id, s.id, !s.done)}>
        {cells}
      </ui.Button>
    )
    return waiting ? [row, waitLine(ui, s.wait!.on, `${indent}  `, width)] : [row]
  })
}

function goalRow(ui: Els, g: Goal, width: number, act: Act, among?: number[], only?: (s: Goal['subs'][number]) => boolean) {
  const mark = goalMark(g, act)
  const ordering = act.ordering && among
  const row = parts(ui, { mark, num: `#${g.id}`, text: g.text, right: ordering ? '' : amount(g), done: !!g.doneAt, busy: !g.doneAt && mark !== glyph(progressOf(g)), ...(g.key ? { key: g.key } : {}) }, ordering ? width - ARROWS : width)
  const i = among?.indexOf(g.id) ?? -1
  const head = ordering
    ? arrowRow(ui, row, `${g.id}`, i > 0 ? () => act.order(g.id, undefined, 'up', among) : null, i < among.length - 1 ? () => act.order(g.id, undefined, 'down', among) : null)
    : g.doneAt ? <ui.Text>{row}</ui.Text> : <ui.Button key={`g${g.id}`} plain onPress={() => act.focus(g.id)}>{row}</ui.Button>
  return g.doneAt || !g.subs.length ? head : <ui.Box flexDirection="column">{head}{subRows(ui, g, width, act, only)}</ui.Box>
}

// Pane toggles kept with the collapsed labels; § can't start a repo label.
const TODAY = '§today'
const ALL = '§all'
const TODAY_ROWS = 5

const PARKED = '§parked'
const ORDER = '§order'

// A card's two actions sit under its border, lined up with the card's text; each is a top-level row like every other button.
function cardButtons(ui: Els, yes: [string, string, () => void], no: [string, string, () => void]) {
  const { Box, Text, Button } = ui
  return (
    <Box paddingLeft={2}>
      <Button key={yes[0]} plain onPress={yes[2]}><Text color={ACCENT} bold>{yes[1]}</Text></Button>
      <Text>  </Text>
      <Button key={no[0]} plain onPress={no[2]}><Text color="subtle">{no[1]}</Text></Button>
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
  const where = (i: PullItem) => (i.goal === null ? 'new' : i.link ? `key of #${i.goal}` : `#${i.goal}`)
  const rightW = Math.max(...p.items.map(i => where(i).length))
  const row = (i: PullItem) => (
    <Button key={`p${i.key}`} plain onPress={() => act.pick(i.key)}>
      <Text color={i.skip ? 'subtle' : 'success'}>{i.skip ? '[ ]' : '[✓]'}</Text>
      {' '}
      <Text color="subtle">{i.key.padEnd(keyW + 2)}</Text>
      <Text dimColor={i.skip}>{fit(i.text, Math.max(1, inner - keyW - rightW - 7)).padEnd(Math.max(1, inner - keyW - rightW - 7) + 1)}</Text>
      <Text color="subtle">{where(i).padStart(rightW)}</Text>
    </Button>
  )
  const count = [`${tasks.length} task${tasks.length === 1 ? '' : 's'} not in your goals`, ...(links.length ? [`${links.length} parent${links.length === 1 ? '' : 's'}`] : [])].join(' · ')
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
        <Text color={ACCENT} bold>{fit(`Assigned to you · ${p.source}`, inner)}</Text>
        <Box marginBottom={1}><Text color="subtle">{fit(count, inner)}</Text></Box>
        {tasks.map(row)}
        {links.length > 0 && (
          <Box flexDirection="column" marginTop={tasks.length ? 1 : 0}>
            <Text color="subtle">{fit('Parents of your goals', inner)}</Text>
            {links.map(row)}
          </Box>
        )}
      </Box>
      {cardButtons(ui, ['pullAdd', picked ? `[ Add ${picked} ]` : '[ Add ]', act.takePull], ['pullPass', '[ Dismiss ]', act.passPull])}
    </Box>
  )
}

// Open goals with nothing to do next, last in the pane; a goal row focuses it, which unparks it.
function parkedTree(ui: Els, v: Shown, width: number, act: Act) {
  const { Box, Text, Button } = ui
  const list = v.parked ?? []
  if (!list.length) return null
  const collapsed = (v.collapsed ?? []).includes(PARKED)
  const n = String(list.length)
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Button key="parked" plain onPress={() => act.toggle(PARKED)}>
        <Text color={ACCENT} bold>{`${collapsed ? '▸' : '▾'} Parked`.padEnd(width - n.length)}</Text>
        <Text color="subtle">{n}</Text>
      </Button>
      {!collapsed &&
        list.map(({ goal: g, why, days }) => (
          <Box flexDirection="column">
            <Button key={`pk${g.id}`} plain onPress={() => act.focus(g.id)}>
              {parts(ui, { indent: '  ', mark: glyph(progressOf(g)), num: `#${g.id}`, text: g.text, right: `${days}d`, done: false, busy: false, dim: true, markColor: 'subtle', rightColor: WAIT, ...(g.key ? { key: g.key } : {}) }, width)}
            </Button>
            {g.wait && waitLine(ui, g.wait.on, '      ', width)}
            {subRows(ui, g, width, act, s => !s.done && !!s.wait, '    ')}
            {why === 'no next step' && (
              <Box>
                <Text color={WAIT}>      no next step · </Text>
                <Button key={`pn${g.id}`} plain onPress={() => act.fill(`/track sub ${g.id} `)}><Text color={ACCENT}>add one</Text></Button>
              </Box>
            )}
          </Box>
        ))}
    </Box>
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
      {cardButtons(ui, ['take', '[ Add ]', act.take], ['pass', '[ Dismiss ]', act.pass])}
    </Box>
  )
}

// What got finished today, newest first, plus the grouping card when Claude suggested one.
function todayTree(ui: Els, v: Shown, width: number, act: Act) {
  const { Box, Text, Button } = ui
  const t = shownToday(v.state, v.today)
  if (!t?.items.length) return null
  const collapsed = (v.collapsed ?? []).includes(TODAY)
  const all = (v.collapsed ?? []).includes(ALL)
  const items = [...t.items].reverse()
  const shown = all ? items : items.slice(0, TODAY_ROWS)
  const inner = Math.max(1, width - 4)
  const picked = t.suggest ? t.suggest.ids.map(id => t.items.find(i => i.id === id)).filter(Boolean) : []
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Button key="today" plain onPress={() => act.toggle(TODAY)}>
        <Text color={ACCENT} bold>{`${collapsed ? '▸' : '▾'} Today`.padEnd(width - String(items.length).length)}</Text>
        <Text color="subtle">{String(items.length)}</Text>
      </Button>
      {!collapsed && t.suggest && (
        <Box flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
          <Text color={ACCENT}>Group as a goal?</Text>
          <Text bold>{fit(t.suggest.title, inner)}</Text>
          {picked.map(i => <Text dimColor>{fit(`· ${i!.text}`, inner)}</Text>)}
        </Box>
      )}
      {!collapsed && t.suggest && cardButtons(ui, ['accept', '[ Group ]', act.accept], ['dismiss', '[ Dismiss ]', act.dismiss])}
      {!collapsed &&
        shown.map(i => (
          <Text>
            {i.ref ? <Text color="success">✓</Text> : <Text color={ACCENT}>·</Text>}
            {' '}
            <Text color="subtle">{`${i.ref ?? i.id} `}</Text>
            {fit(i.text, Math.max(1, width - 3 - String(i.ref ?? i.id).length))}
          </Text>
        ))}
      {!collapsed && items.length > TODAY_ROWS && (
        <Button key="all" plain onPress={() => act.toggle(ALL)}>
          <Text color="subtle">{all ? '  show less' : `  +${items.length - TODAY_ROWS} more`}</Text>
        </Button>
      )}
    </Box>
  )
}

export function paneTree(ui: Els, v: Shown, width: number, base: Act) {
  const { Box, Text, Button } = ui
  const ordering = (v.collapsed ?? []).includes(ORDER)
  const act = { ...base, ordering }
  const goals = visibleGoals(v.state, v.today)
  const done = goals.filter(g => g.doneAt).length
  const count = `${done}/${goals.length}`
  const toggle = ordering ? '⇅ done' : '⇅'
  const header = (
    <Box flexDirection="column" marginBottom={1}>
      <Box>
        <Text color={ACCENT} bold>{'✦ Northstar · Goals'.padEnd(Math.max(1, width - toggle.length - count.length - 2))}</Text>
        {goals.length ? <Button key="order" plain onPress={() => act.toggle(ORDER)}><Text color={ordering ? ACCENT : 'subtle'}>{toggle}</Text></Button> : <Text>{' '.repeat(toggle.length)}</Text>}
        <Text color="subtle">{`  ${count}`}</Text>
      </Box>
      <Text color="subtle">{'─'.repeat(width)}</Text>
    </Box>
  )
  if (!goals.length)
    return (
      <Box flexDirection="column">
        {header}
        {offerCard(ui, v, width, act)}
        {pullCard(ui, v, width, act)}
        <Text color="subtle">No goals yet.</Text>
        <Text color="subtle">/track add &lt;text&gt;</Text>
        <Text> </Text>
        {todayTree(ui, v, width, act)}
      </Box>
    )
  const now = focusedGoal(v)
  const parkedIds = new Set((v.parked ?? []).map(p => p.goal.id))
  const tabs = (v.others ?? []).flatMap(id => goals.filter(g => g.id === id && g !== now))
  const rest = goals.filter(g => g !== now && !tabs.includes(g) && !parkedIds.has(g.id))
  const groups: [string, Goal[]][] = []
  const here = rest.filter(g => g.label === v.label)
  const general = rest.filter(g => g.label === null)
  if (here.length) groups.push([labelName(v.state, v.label), here])
  if (general.length) groups.push(['General', general])
  // Other repos' labels: open by default, each header collapses and reopens it.
  const others = new Map<string, Goal[]>()
  for (const g of rest) if (g.label !== null && g.label !== v.label) others.set(g.label, [...(others.get(g.label) ?? []), g])

  return (
    <Box flexDirection="column">
      {header}
      {offerCard(ui, v, width, act)}
      {pullCard(ui, v, width, act)}
      {(now || tabs.length > 0) && (
        <Box flexDirection="column" marginBottom={1}>
          <Box justifyContent="space-between">
            <Text color={ACCENT} bold>Working on</Text>
            {now && amount(now) && <Text color="subtle">{amount(now)}</Text>}
          </Box>
          {now && progressBar(ui, now, width)}
          {now && (
            <Text bold wrap="wrap">
              <Text color={now.doneAt ? 'success' : ACCENT}>{now.doneAt ? glyph(100) : act.spin(String(now.id)) ?? '▶'}</Text> <Text color="subtle">{`#${now.id}`}</Text> {now.text}
            </Text>
          )}
          {now?.detail && <Text dimColor wrap="wrap">{fit(now.detail, width * 4)}</Text>}
          {now && subRows(ui, now, width, act)}
          {/* Other tabs' goals: only what is left to do. */}
          {tabs.map(g => goalRow(ui, g, width, act, undefined, s => !s.done))}
        </Box>
      )}
      {groups.map(([name, list]) => (
        <Box flexDirection="column" marginBottom={1}>
          <Text color={ACCENT} bold>{name}</Text>
          {list.map(g => goalRow(ui, g, width, act, list.map(x => x.id)))}
        </Box>
      ))}
      {[...others].map(([label, list]) =>
        !(v.collapsed ?? []).includes(label) ? (
          <Box flexDirection="column" marginBottom={1}>
            <Button key={`l${label}`} plain onPress={() => act.toggle(label)}>
              <Text color={ACCENT}>{`▾ ${labelName(v.state, label)}`}</Text>
            </Button>
            {list.map(g => goalRow(ui, g, width, act, list.map(x => x.id)))}
          </Box>
        ) : (
          <Button key={`l${label}`} plain onPress={() => act.toggle(label)}>
            <Text color={ACCENT}>{fit(`▸ ${labelName(v.state, label)}`, width - String(list.length).length - 1).padEnd(width - String(list.length).length)}</Text>
            <Text color="subtle">{String(list.length)}</Text>
          </Button>
        ),
      )}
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
          return <Text color="subtle" bold>{l}</Text>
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

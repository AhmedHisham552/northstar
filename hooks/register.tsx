import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import { TITLE_MAX, applyOp, isActive, labelKey, otherTabs, parkedGoals, trackedKeys } from './model'
import type { Goal, Op, State } from './model'
import { idle, idleStops } from './idle'
import { repoLabel } from './label'
import { parse } from './parse'
import type { Cmd } from './parse'
import { appendEvent, dataDir, engineIo, loadState, migrate, readEvents, saveState } from './store'
import type { Engine } from './store'
import { dayRange, localDay, localIso, periodRange, postPrompt, summarize } from './summary'
import type { WorkWeek } from './summary'
import { focused, goalsBrief, hintTail, shortTitle, titlePrompt, workPrompt } from './brief'
import { paneTree, summaryTree } from './view'
import type { View } from './view'

const PANE = 'northstar'
const TOOL = 'mcp__northstar__update_goals'
const MODEL = 'claude-haiku-5-5'
const view = atom({ plugin: 'northstar', key: 'view' } as const, null as View | null)
const frame = atom({ plugin: 'northstar', key: 'frame' } as const, null as number | null)
const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

// Advance the spinner only while something is in progress, so an idle pane never redraws.
async function spinTick($: Engine) {
  const v = await read($, view)
  if (!v?.state?.active || !Object.keys(v.state.active).length) return
  const nowMs = await $.clock.now()
  const busy = Object.keys(v.state.active).some(k => isActive(v.state!, k, nowMs))
  if (busy) await update($, frame, f => ((f ?? 0) + 1) % SPINNER.length)
}

// Spinners started with /ns start are the user's and are left alone; Claude's stop after a quiet minute.
const IDLE_MS = 60_000
const quiet = idle()

async function sweepIdle($: Engine, o: Opts) {
  if (!quiet.started.size) return
  for (const k of idleStops(quiet, await $.clock.now(), IDLE_MS)) {
    const [goal, sub] = k.split('.').map(Number)
    await change($, o, sub ? { kind: 'stop', goal: goal!, sub } : { kind: 'stop', goal: goal! })
  }
}

// /ns and /northstar run the same command.
const NAMES = ['ns', 'northstar']

export const HELP = [
  '/ns add [@label|@here] A; B   add goals (General by default)',
  '/ns sub <n> A; B              add sub-tasks to goal n',
  '/ns tick <n>.<m> ["note"]     tick / untick a sub-task',
  '/ns <n> <0-100> ["note"]      set progress (goals without sub-tasks)',
  '/ns done <n> ["note"]         mark goal n done',
  '/ns rm <n>[, <n>.<m> …]       remove goals and/or sub-tasks',
  '/ns focus <n> | focus off     set or clear this session\'s NOW goal',
  '/ns start <n|n.m> … | stop    mark work in progress (spins in the pane)',
  '/ns rename <n|n.m> <name>     rename a goal or sub-task',
  '/ns move <n>[, <n> …] @label  move goals to a label (@general, @here)',
  '/ns did <what you did>        log ad-hoc work under Today',
  '/ns undo [n]                  remove logged item n (default: the newest)',
  '/ns up | down | top <n|n.m>   reorder (or ⇅ in the pane)',
  '/ns wait <n|n.m> <on what>    mark it blocked on someone (⏸); unwait <n|n.m>',
  '/ns yes | no                  accept or dismiss the card in the pane',
  '/northstar:pull               bring in tasks assigned to you (Task source option)',
  '/ns @label                    open / close a label in the pane',
  '/ns yesterday | today | week  summary with a ready-to-post update',
  '/ns from YYYY-MM-DD to YYYY-MM-DD',
  '/northstar:work <n|n.m> … [workflow] align here, then dispatch agents or workflows',
  '/ns done-list                 finished goals',
].join('\n')

type Source = 'none' | 'jira' | 'github' | 'linear' | 'other'
type Opts = {
  dataDir: string | undefined
  workWeek: WorkWeek
  autoUpdate: boolean
  dispatch: 'agents' | 'workflow'
  taskSource: Source
  taskQuery: string
  autoPull: boolean
  parkDays: number
}

const SOURCES: Record<Exclude<Source, 'none'>, { name: string; how: string; which: string }> = {
  jira: { name: 'Jira', how: 'the Atlassian (Jira) tools', which: 'issues assigned to me that are not done' },
  github: { name: 'GitHub', how: 'the gh CLI (gh search issues --assignee=@me --state=open, and gh search prs --review-requested=@me --state=open)', which: 'open issues and pull requests assigned to me or waiting for my review' },
  linear: { name: 'Linear', how: 'the Linear tools', which: 'my issues that are not completed' },
  other: { name: 'my tracker', how: 'whatever tools fit the description below', which: 'my open tasks' },
}

// Goals other live sessions have as NOW.
const othersOf = (v: View & { state: State }, nowMs: number) => otherTabs(v.state, v.session, nowMs)
const parkedOf = (v: View & { state: State }, o: Opts, others: number[]) =>
  parkedGoals(v.state, [...(focused(v) ? [focused(v)!.id] : []), ...others], v.today, o.parkDays, o.workWeek)
// Read each time: a /clear goes on under a new session id without a session.start.
const sessionId = ($: Engine) => $.session.id().catch(() => undefined)
// A session's last-seen time only needs to move every few minutes.
const BEAT_MS = 10 * 60 * 1000

// What Claude follows for /northstar:pull: fetch with its own connections, then hand the tasks back for the card.
function pullHow(o: Opts, s: State): string {
  if (o.taskSource === 'none') return 'No task source is set, so there is nothing to pull. Choose one under /plugin → Northstar → Task source.'
  const src = SOURCES[o.taskSource]
  const which = o.taskQuery.trim() || src.which
  const known = [...trackedKeys(s)]
  const open = s.goals.filter(g => !g.doneAt).map(g => `  #${g.id}${g.key ? ` [${g.key}]` : ''} ${g.text}${g.subs.length ? ` (${g.subs.map(x => x.text).join('; ')})` : ''}`)
  return [
    `Pull my assigned tasks from ${src.name}.`,
    `1. Fetch ${which}, using ${src.how}. If that connection is unavailable or needs sign-in, tell me so and stop; change nothing.`,
    `2. Leave out tasks already tracked: ${known.length ? known.join(', ') : 'none yet'}. Containers hold the work and are not tasks: judge by issue type (epics, initiatives) or by having child issues, never by the title, so a story named "Milestone 1" is still a task.`,
    '3. Match each remaining task to one of my open goals when it clearly belongs there (its parent epic or initiative is a good hint), else mark it new:',
    ...(open.length ? open : ['  (no open goals)']),
    `   For each goal above with no key yet, look for the open epic or initiative it clearly belongs to (the closest parent; an epic over its initiative) and link it. Leave every other container out.`,
    `4. Call update_goals once with: "pull ${src.name}: KEY Short title => <goal number or new>; KEY Short title => new; PARENTKEY Short title => link <goal number>" (titles under 60 characters, no semicolons in them). It shows a card in the pane for me to pick from; tell me in one line how many tasks it found.`,
    'Never create, edit or move anything in the tracker.',
  ].join('\n')
}

function dir($: Engine, o: Opts) {
  return dataDir(engineIo($), o.dataDir)
}

// The view the pane and each prompt read; a resumed session or a plugin reload skips session.start, so refresh builds it too.
async function seed($: Engine, o: Opts, cwd: string) {
  const label = await repoLabel((argv, init) => $.process.run(argv, init), cwd)
  const state = await loadState(engineIo($), await dir($, o))
  const session = await sessionId($)
  const today = localIso(await now($)).slice(0, 10)
  await update($, view, () => ({ state, label, today, collapsed: [], ...(session ? { session } : {}) }))
}

// Other sessions write the same files: pick their changes up when goals.json changes on disk.
let seenMtime = -1
async function refresh($: Engine, o: Opts) {
  try {
    if (!(await read($, view))) return await seed($, o, await $.session.cwd())
    const io = engineIo($)
    const path = `${await dir($, o)}/goals.json`
    if (!(await io.exists(path))) return
    const { mtimeMs } = await $.fs.stat(path)
    if (mtimeMs === seenMtime) return
    seenMtime = mtimeMs
    const state = await loadState(io, await dir($, o))
    await update($, view, v => (v ? { ...v, state } : v))
  } catch {
    // a refresh that fails keeps the last state; it must never block a prompt
  }
}

async function now($: Engine) {
  return new Date(await $.clock.now())
}

// Labels start open; a header click or `/ns @label` collapses and reopens one.
const toggled = (v: View, label: string): View => {
  const c = v.collapsed ?? []
  return { ...v, collapsed: c.includes(label) ? c.filter(x => x !== label) : [...c, label] }
}

// A long goal gets a short title from the model; the full text stays as its detail.
async function shorten($: Engine, t: string): Promise<string> {
  const r = await $.model.complete({ model: MODEL, prompt: titlePrompt(t), maxTokens: 40 }).catch(() => null)
  return shortTitle(r?.isAnswered ? r.text : null, t)
}

async function titled($: Engine, op: Op): Promise<Op> {
  if (op.kind === 'rename' && op.sub === undefined && op.text.length > TITLE_MAX) return { ...op, text: await shorten($, op.text), detail: op.text }
  if (op.kind !== 'add' || op.texts.every(t => t.length <= TITLE_MAX)) return op
  const texts: string[] = []
  const details: (string | undefined)[] = []
  for (const t of op.texts) {
    if (t.length <= TITLE_MAX) {
      texts.push(t)
      details.push(undefined)
      continue
    }
    texts.push(await shorten($, t))
    details.push(t)
  }
  return { ...op, texts, details }
}

async function change($: Engine, o: Opts, input: Op): Promise<string> {
  const op = await titled($, input)
  const io = engineIo($)
  const d = await dir($, o)
  const v = await read($, view)
  const label = v?.label ?? 'general'
  const session = await sessionId($)
  const resolved: Op =
    op.kind === 'add' && op.label === '@here' ? { ...op, label } :
    op.kind === 'focus' ? { ...op, ...(op.label === '@here' ? { label } : {}), ...(session ? { session } : {}) } :
    op.kind === 'accept' && op.card === 'offer' && session ? { ...op, session } :
    op.kind === 'tag' && op.label === '@here' ? { ...op, label } :
    (op.kind === 'did' || op.kind === 'offer' || op.kind === 'pull') && op.label === '@here' ? { ...op, label } : op
  const at = localIso(await now($))
  const current = await loadState(io, d)
  // `focus off` clears the focus NOW shows: the repo's, else General's.
  const target: Op = resolved.kind === 'focus' && resolved.goal === null && current.focus[label] === undefined ? { ...resolved, label: null } : resolved
  const r = applyOp(current, target, at)
  if ('error' in r) return r.error
  await saveState(io, d, r.state)
  for (const e of r.events) await appendEvent(io, d, e)
  await update($, view, old => ({ state: r.state, label, today: at.slice(0, 10), collapsed: old?.collapsed ?? [], ...(session ? { session } : {}) }))
  if (target.kind === 'focus' && target.goal === null) return `Focus cleared for ${labelKey(target.label)}.`
  if (target.kind === 'did') return `logged today: ${target.text}`
  if (target.kind === 'undo') return target.id === undefined ? 'Removed the newest logged item.' : `Removed logged item ${target.id}.`
  if (target.kind === 'group') return `Suggested in the pane: group as "${target.title}" (/ns yes or /ns no)`
  if (target.kind === 'offer') return `Suggested in the pane: track "${target.title}" as a goal (/ns yes or /ns no)`
  if (r.events.length === 1 && r.events[0]!.type === 'goal.add') return `goal add: #${r.events[0]!.goal} ${r.events[0]!.text}`
  if (target.kind === 'mark') return ''
  if (target.kind === 'pull') {
    const links = r.state.pull!.items.filter(i => i.link).length
    return `Suggested in the pane: ${r.state.pull!.items.length - links} tasks${links ? ` and ${links} parent${links === 1 ? '' : 's'}` : ''} from ${target.source} (/ns yes to add the ticked ones, /ns no to dismiss)`
  }
  if (target.kind === 'order') return `moved ${target.sub === undefined ? `#${target.goal}` : `${target.goal}.${target.sub}`} ${target.dir}`
  if (target.kind === 'pick') return `Toggled ${target.key} on the pull card.`
  if (target.kind === 'dismiss') return 'Suggestion dismissed.'
  if (target.kind === 'wait') return `waiting: ${target.sub ? `${target.goal}.${target.sub}` : `#${target.goal}`} on ${target.on}`
  if (target.kind === 'unwait') return `no longer waiting: ${target.sub ? `${target.goal}.${target.sub}` : `#${target.goal}`}`
  if (target.kind === 'accept' && r.events.some(e => e.type === 'adhoc.group')) return r.events.filter(e => e.type === 'goal.add').map(e => `grouped: #${e.goal} ${e.text}`).join('\n')
  return r.events.map(e => `${e.type.replace('.', ' ')}: ${e.sub ? `${e.goal}.${e.sub}` : `#${e.goal}`} ${e.text}`).join('\n')
}

async function summary($: Engine, o: Opts, range: { from: Date; to: Date; title: string }, byLabel: boolean): Promise<string> {
  const events = await readEvents(engineIo($), await dir($, o), localDay(range.to))
  const log = summarize(events, range.from, range.to, range.title, byLabel, { days: o.parkDays, workWeek: o.workWeek })
  if (log.startsWith('Nothing logged')) return log
  const post = await $.model.complete({ model: MODEL, prompt: postPrompt(log, byLabel ? 'span' : 'day'), maxTokens: 300 })
  return `${log}\n\nPOST\n${post.isAnswered ? post.text.trim() : '(post could not be generated)'}`
}

async function run($: Engine, o: Opts, cmd: Cmd): Promise<string> {
  switch (cmd.kind) {
    case 'help':
      return HELP
    case 'pullHow': {
      const s = await loadState(engineIo($), await dir($, o))
      if (o.taskSource !== 'none') await change($, o, { kind: 'mark', what: 'pulled' })
      return pullHow(o, s)
    }
    case 'op':
      return change($, o, cmd.op)
    case 'ops': {
      const out: string[] = []
      for (const op of cmd.ops) out.push(await change($, o, op))
      return out.join('\n')
    }
    case 'show':
      await update($, view, v => (v ? toggled(v, cmd.label) : v))
      return `Toggled @${cmd.label} in the pane.`
    case 'doneList': {
      const s = await loadState(engineIo($), await dir($, o))
      const done = s.goals.filter(g => g.doneAt)
      return done.length ? done.map(g => `✓ #${g.id} ${g.text}  (${g.doneAt!.slice(0, 10)})`).join('\n') : 'No finished goals.'
    }
    case 'summary':
      return summary($, o, periodRange(cmd.period, await now($), o.workWeek), cmd.period === 'week')
    case 'range':
      return summary($, o, dayRange(cmd.from, cmd.to), true)
    case 'work': {
      const s = await loadState(engineIo($), await dir($, o))
      const items: { goal: Goal; subs?: number[] }[] = []
      for (const it of cmd.items) {
        const goal = s.goals.find(g => g.id === it.goal)
        if (!goal) return `no goal #${it.goal}`
        const bad = it.subs?.find(id => !goal.subs.some(x => x.id === id))
        if (bad !== undefined) return `no sub-task ${goal.id}.${bad}`
        items.push(it.subs ? { goal, subs: it.subs } : { goal })
      }
      await change($, o, { kind: 'focus', goal: cmd.items[0]!.goal, label: '@here' })
      return workPrompt(items, cmd.mode ?? o.dispatch)
    }
  }
}

export const register: Register = (on, options) => {
  const o: Opts = {
    dataDir: typeof options.dataDir === 'string' ? options.dataDir : undefined,
    workWeek: options.workWeek === 'mon-fri' ? 'mon-fri' : 'sun-thu',
    autoUpdate: options.autoUpdate !== false,
    dispatch: options.dispatch === 'workflow' ? 'workflow' : 'agents',
    taskSource: (['jira', 'github', 'linear', 'other'] as const).find(x => x === options.taskSource) ?? 'none',
    taskQuery: typeof options.taskQuery === 'string' ? options.taskQuery : '',
    autoPull: options.autoPull === true,
    parkDays: Math.max(1, Number(options.parkDays) || 3),
  }

  on('session.start', async ($, e, next) => {
    const io = engineIo($)
    const d = await dir($, o)
    const at = localIso(await now($))
    await migrate(io, d, at)
    await seed($, o, e.cwd)
    for (const name of NAMES) {
      await $.command.register({ name, description: 'Northstar goals pane: add, sub-tasks, tick, focus, summaries (yesterday/today/week)' })
    }
    await $.tool.register({
      name: 'update_goals',
      description:
        "Read or change the user's goals pane, or get a summary. Takes one /ns command line without the slash word, e.g. " +
        '"add @here Write docs; Ship v2", "sub 3 Draft; Review", "tick 3.1 \\"note\\"", "3 60", "done 3", "focus 3", "rename 3 New name", "move 3 @work", "top 3.2", "up 4", "down 3.1", "did Rewrote the status sync", "offer Cash forecast spike", "group Northstar fixes: 3, 4, 5", "yesterday", "week", "from 2026-11-01 to 2026-11-15". ' +
        'A goal name over ' + TITLE_MAX + ' characters gets a short title, with the full text kept as its details. ' +
        'Use it when work you did completes a listed sub-task or moves a goal, or when the user asks about their goals or for a standup/weekly summary. Goal numbers are the #ids shown in the pane.',
      isDeferred: false,
      inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
    })
    void $.ui.open({ id: PANE, title: 'Northstar', columns: 32, backgroundColor: 'transparent' })
    // ponytail: 4s mtime poll; a file watcher if the API ever offers one.
    $.clock.every(4000, () => void refresh($, o))
    $.clock.every(120, () => void spinTick($))
    $.clock.every(5000, () => void sweepIdle($, o))
    return next(e)
  })

  // A closed tab leaves the other tabs' lists at once instead of after 4 hours.
  on('session.end', async ($, e, next) => {
    await change($, o, { kind: 'leave', session: e.sessionId }).catch(() => undefined)
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    quiet.agents++
    return next(e)
  })
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) quiet.mainBusy = true
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    if (e.agentId) quiet.agents = Math.max(0, quiet.agents - 1)
    else quiet.mainBusy = false
    return next(e)
  })

  for (const command of NAMES)
    on('command.run', { command }, async ($, e) => {
      await $.ui.open({ id: PANE, title: 'Northstar', columns: 32, backgroundColor: 'transparent' })
      const cmd = parse(e.args)
      // A command can't start a turn; the plugin's /northstar:work skill does.
      if (cmd.kind === 'work') {
        const what = cmd.items.flatMap(i => (i.subs ? i.subs.map(x => `${i.goal}.${x}`) : [String(i.goal)]))
        return { text: `Run /northstar:work ${what.join(' ')}${cmd.mode ? ` ${cmd.mode}` : ''} to start working on ${what.map(n => `#${n}`).join(', ')}.` }
      }
      return { text: await run($, o, cmd) }
    })

  on('tool.run', { tool: TOOL }, async ($, e) => {
    // The tool's arguments arrive on the event itself.
    const args = e as unknown as { command?: string; input?: { command?: string } }
    const cmd = parse(args.command ?? args.input?.command ?? '')
    const before = await read($, view)
    const result = await run($, o, cmd)
    for (const op of cmd.kind === 'op' ? [cmd.op] : cmd.kind === 'ops' ? cmd.ops : [])
      if (op.kind === 'start') quiet.started.add(op.sub ? `${op.goal}.${op.sub}` : String(op.goal))
    // Claude changed the tracker on its own: say so, with the way back for a focus switch.
    if (cmd.kind === 'op' && ['focus', 'tick', 'done', 'progress', 'did'].includes(cmd.op.kind) && !result.startsWith('no ')) {
      const prev = before?.state ? focused({ ...before, state: before.state })?.id : undefined
      const undo = cmd.op.kind === 'focus' && prev && prev !== cmd.op.goal ? ` · /ns focus ${prev} to undo` : ''
      $.ui.toast(`Northstar: ${result.split('\n').at(-1)}${undo}`)
    }
    return { result } as never
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const v = await read($, view)
    // A pane drawn before any view exists builds it rather than waiting for a prompt.
    if (!v?.state) return void refresh($, o), <ui.Text dimColor>Loading goals…</ui.Text>
    const state = v.state
    const busy = Object.keys(state.active ?? {}).length > 0
    const nowMs = busy || state.sessions ? await $.clock.now() : 0
    const f = busy ? ((await read($, frame)) ?? 0) : 0
    const others = othersOf({ ...v, state }, nowMs)
    return paneTree(ui as never, { ...v, state, others, parked: parkedOf({ ...v, state }, o, others) }, e.props.bodyColumns, {
      spin: key => (busy && isActive(state, key, nowMs) ? SPINNER[f % SPINNER.length]! : null),
      focus: goal => void change($, o, { kind: 'focus', goal, label: '@here' }),
      tick: (goal, sub, done) => void change($, o, { kind: 'tick', goal, sub, done }),
      toggle: label => void update($, view, x => (x ? toggled(x, label) : x)),
      accept: () => void change($, o, { kind: 'accept' }),
      dismiss: () => void change($, o, { kind: 'dismiss' }),
      take: () => void change($, o, { kind: 'accept', card: 'offer' }),
      pass: () => void change($, o, { kind: 'dismiss', card: 'offer' }),
      pick: key => void change($, o, { kind: 'pick', key }),
      takePull: () => void change($, o, { kind: 'accept', card: 'pull' }),
      passPull: () => void change($, o, { kind: 'dismiss', card: 'pull' }),
      fill: text => void $.prompt.fill({ text }),
      order: (goal, sub, dir, among) => void change($, o, { kind: 'order', goal, dir, ...(sub === undefined ? {} : { sub }), ...(among ? { among } : {}) }),
    })
  })

  // A summary draws as a framed log and post; any other /ns answer keeps the plain row.
  for (const command of NAMES)
    on('ui.render', { component: 'CommandOutput', props: { command } }, async ($, e, next) => {
      if (e.props.isErrored || !e.props.text.includes('\n\nPOST\n')) return next(e)
      return summaryTree($.ui.resolve(e) as never, e.props.text)
    })

  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const v = await read($, view)
    const tail = v?.state ? hintTail({ ...v, state: v.state }) : ''
    return tail ? next({ ...e, props: { ...e.props, tail: `· ${tail}` } }) : next(e)
  })

  // Each prompt carries the current goals, so Claude can switch focus or tick sub-tasks as the talk moves.
  on('prompt.submit', async ($, e, next) => {
    await refresh($, o)
    const session = await sessionId($)
    const seen = await read($, view)
    const nowMs = await $.clock.now()
    const mine = session ? seen?.state?.sessions?.[session] : undefined
    if (session && seen?.state && (!mine || nowMs - Date.parse(mine.at) > BEAT_MS)) await change($, o, { kind: 'alive', session, label: seen.label })
    const v = await read($, view)
    // Sent even with no open goals, so ad-hoc work still gets logged.
    if (!o.autoUpdate || e.command || !v?.state) return next(e)
    const shown = { ...v, state: v.state }
    const others = othersOf(shown, nowMs)
    const parked = parkedOf(shown, o, others)
    // The parked reminder and the morning pull each go out once a day, across sessions.
    const nudge = parked.length > 0 && v.state.nudged !== v.today
    const pull = o.autoPull && o.taskSource !== 'none' && v.state.pulled !== v.today
    if (nudge) await change($, o, { kind: 'mark', what: 'nudged' })
    return next({ ...e, context: [...(e.context ?? []), goalsBrief(shown, { parked, nudge, pull, others })] })
  })}

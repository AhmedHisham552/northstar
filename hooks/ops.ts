// What /ns and update_goals do, with no Claude Code engine: register.tsx and the cli both call it.
import { TITLE_MAX, applyOp, labelKey, nameOf, otherTabs, parkedGoals, trackedKeys } from './model'
import type { Goal, Op, State } from './model'
import { parse } from './parse'
import type { Cmd } from './parse'
import { BUSY, appendEvents, loadState, locked, readEvents, saveState } from './store'
import type { Io } from './store'
import { dayRange, localDay, localIso, periodRange, postPrompt, summarize } from './summary'
import type { WorkWeek } from './summary'
import { focused, goalsBrief, shortTitle, titlePrompt, workPrompt } from './brief'
import type { View } from '../types'

export const HELP = [
  'Goals have letters (a) and sub-tasks add a number (a2), as shown in the pane.',
  '/ns add [@label|@here] A; B   add goals (General by default)',
  '/ns sub a A; B                add sub-tasks to goal a',
  '/ns tick a2 ["note"]          tick / untick a sub-task',
  '/ns a <0-100> ["note"]        set progress (goals without sub-tasks)',
  '/ns done a ["note"]           mark goal a done',
  '/ns rm a[, b2 …]              remove goals and/or sub-tasks',
  '/ns focus a | focus off       set or clear this session\'s NOW goal',
  '/ns start a2 … | stop         mark work in progress (spins in the pane)',
  '/ns rename a <name>           rename a goal or sub-task (a2)',
  '/ns move a[, b …] @label      move goals to a label (@general, @here)',
  '/ns did <what you did>        log ad-hoc work under Done today',
  '/ns undo [t3]                 remove logged item t3 (default: the newest)',
  '/ns up | down | top a2        reorder goals or sub-tasks (or ⇅ in the pane)',
  '/ns wait a2 <on what>         mark it blocked on someone (⏸); unwait a2',
  '/ns yes | no                  accept or dismiss the card in the pane',
  '/northstar:pull               bring in tasks assigned to you (Task source option)',
  '/ns @label                    open / close a label in the pane',
  '/ns yesterday | today | week  summary with a ready-to-post update',
  '/ns from YYYY-MM-DD to YYYY-MM-DD',
  '/northstar:work a b2 … [workflow] align here, then dispatch agents or workflows',
  '/ns done-list                 finished goals',
].join('\n')

export const TOOL_DESCRIPTION =
  "Read or change the user's goals pane, or get a summary. Takes one /ns command line without the slash word, e.g. " +
  '"add @here Write docs; Ship v2", "sub a Draft; Review", "tick a1 \\"note\\"", "a 60", "done a", "focus a", "rename a New name", "move a @work", "top a2", "up b", "down a1", "did Rewrote the status sync", "offer Cash forecast spike", "group Northstar fixes: t3, t4, t5", "yesterday", "week", "from 2026-11-01 to 2026-11-15". ' +
  'A goal name over ' + TITLE_MAX + ' characters gets a short title, with the full text kept as its details. ' +
  'Use it when work you did completes a listed sub-task or moves a goal, or when the user asks about their goals or for a standup/weekly summary. Goals have letters (a), sub-tasks the letter plus a number (a2) and work logged today t1, t2, as shown in the pane; use these when you talk to the user.'

type Source = 'none' | 'jira' | 'github' | 'linear' | 'other'
export type Opts = {
  dataDir: string | undefined
  workWeek: WorkWeek
  autoUpdate: boolean
  dispatch: 'agents' | 'workflow'
  taskSource: Source
  taskQuery: string
  autoPull: boolean
  parkDays: number
  openGoals: 'current' | 'all' | 'none'
  doneToday: 'closed' | 'open' | 'hidden'
  goalsShown: 'all' | 'repo'
  parkedReminder: boolean
}

// The plugin's options (or the cli's env) with the plugin's defaults.
export const optsFrom = (options: Record<string, unknown>): Opts => ({
  dataDir: typeof options.dataDir === 'string' ? options.dataDir : undefined,
  workWeek: options.workWeek === 'sun-thu' ? 'sun-thu' : 'mon-fri',
  autoUpdate: options.autoUpdate !== false,
  dispatch: options.dispatch === 'workflow' ? 'workflow' : 'agents',
  taskSource: (['jira', 'github', 'linear', 'other'] as const).find(x => x === options.taskSource) ?? 'none',
  taskQuery: typeof options.taskQuery === 'string' ? options.taskQuery : '',
  autoPull: options.autoPull === true,
  parkDays: Math.max(1, Number(options.parkDays) || 3),
  openGoals: (['all', 'none'] as const).find(x => x === options.openGoals) ?? 'current',
  doneToday: (['open', 'hidden'] as const).find(x => x === options.doneToday) ?? 'closed',
  goalsShown: options.goalsShown === 'repo' ? 'repo' : 'all',
  parkedReminder: options.parkedReminder !== false,
})

// complete: the host's model, when it has one; the MCP server has none.
export type Ctx = {
  io: Io
  // Lazy: a prompt with nothing to write never touches the disk.
  dir: () => Promise<string>
  label: string
  session?: string
  now: () => Promise<Date>
  opts: Opts
  complete?: (prompt: string, maxTokens: number) => Promise<string | null>
}
// state: what was last written, so a host can redraw.
export type Out = { text: string; state?: State }

const SOURCES: Record<Exclude<Source, 'none'>, { name: string; how: string; which: string }> = {
  jira: { name: 'Jira', how: 'the Atlassian (Jira) tools', which: 'issues assigned to me that are not done' },
  github: { name: 'GitHub', how: 'the gh CLI (gh search issues --assignee=@me --state=open, and gh search prs --review-requested=@me --state=open)', which: 'open issues and pull requests assigned to me or waiting for my review' },
  linear: { name: 'Linear', how: 'the Linear tools', which: 'my issues that are not completed' },
  other: { name: 'my tracker', how: 'whatever tools fit the description below', which: 'my open tasks' },
}

// Goals other live sessions have as NOW, and open goals with nothing to do next.
export const othersOf = (v: View & { state: State }, nowMs: number) => otherTabs(v.state, v.session, nowMs)
export const parkedOf = (v: View & { state: State }, o: Opts, others: number[]) =>
  parkedGoals(v.state, [...(focused(v) ? [focused(v)!.id] : []), ...others], v.today, o.parkDays, o.workWeek)

// A session's last-seen time only needs to move every few minutes.
const BEAT_MS = 10 * 60 * 1000

// What the agent follows for /northstar:pull: fetch with its own connections, then hand the tasks back for the card.
function pullHow(o: Opts, s: State): string {
  if (o.taskSource === 'none') return 'No task source is set, so there is nothing to pull. Choose one under /plugin → Northstar → Task source.'
  const src = SOURCES[o.taskSource]
  const which = o.taskQuery.trim() || src.which
  const known = [...trackedKeys(s)]
  const open = s.goals.filter(g => !g.doneAt).map(g => `  ${nameOf(s, g.id)}${g.key ? ` [${g.key}]` : ''} ${g.text}${g.subs.length ? ` (${g.subs.map(x => x.text).join('; ')})` : ''}`)
  return [
    `Pull my assigned tasks from ${src.name}.`,
    `1. Fetch ${which}, using ${src.how}. If that connection is unavailable or needs sign-in, tell me so and stop; change nothing.`,
    `2. Leave out tasks already tracked: ${known.length ? known.join(', ') : 'none yet'}. Containers hold the work and are not tasks: judge by issue type (epics, initiatives) or by having child issues, never by the title, so a story named "Milestone 1" is still a task.`,
    '3. Match each remaining task to one of my open goals when it clearly belongs there (its parent epic or initiative is a good hint), else mark it new:',
    ...(open.length ? open : ['  (no open goals)']),
    `   For each goal above with no key yet, look for the open epic or initiative it clearly belongs to (the closest parent; an epic over its initiative) and link it. Leave every other container out.`,
    `4. Call update_goals once with: "pull ${src.name}: KEY Short title => <goal letter or new>; KEY Short title => new; PARENTKEY Short title => link <goal letter>" (titles under 60 characters, no semicolons in them). It shows a card in the pane for me to pick from; tell me in one line how many tasks it found.`,
    'Never create, edit or move anything in the tracker.',
  ].join('\n')
}

// A long goal gets a short title from the model (or its first sentence without one); the full text stays as its detail.
async function shorten(ctx: Ctx, t: string): Promise<string> {
  const answer = ctx.complete ? await ctx.complete(titlePrompt(t), 40).catch(() => null) : null
  return shortTitle(answer, t)
}

async function titled(ctx: Ctx, op: Op): Promise<Op> {
  if (op.kind === 'rename' && op.sub === undefined && op.text.length > TITLE_MAX) return { ...op, text: await shorten(ctx, op.text), detail: op.text }
  if (op.kind !== 'add' || op.texts.every(t => t.length <= TITLE_MAX)) return op
  const texts: string[] = []
  const details: (string | undefined)[] = []
  for (const t of op.texts) {
    if (t.length <= TITLE_MAX) {
      texts.push(t)
      details.push(undefined)
      continue
    }
    texts.push(await shorten(ctx, t))
    details.push(t)
  }
  return { ...op, texts, details }
}

export async function change(ctx: Ctx, input: Op): Promise<Out> {
  const op = await titled(ctx, input)
  const { io, label, session } = ctx
  const dir = await ctx.dir()
  const resolved: Op =
    op.kind === 'add' && op.label === '@here' ? { ...op, label } :
    op.kind === 'focus' ? { ...op, ...(op.label === '@here' ? { label } : {}), ...(session ? { session } : {}) } :
    op.kind === 'accept' && op.card === 'offer' && session ? { ...op, session } :
    op.kind === 'tag' && op.label === '@here' ? { ...op, label } :
    (op.kind === 'did' || op.kind === 'offer' || op.kind === 'pull') && op.label === '@here' ? { ...op, label } : op
  const at = localIso(await ctx.now())
  const out = await locked(io, dir, async (mine): Promise<Out> => {
    const current = await loadState(io, dir)
    // `focus off` clears the focus NOW shows: the repo's, else General's.
    const target: Op = resolved.kind === 'focus' && resolved.goal === null && current.focus[label] === undefined ? { ...resolved, label: null } : resolved
    const r = applyOp(current, target, at)
    if ('error' in r) return { text: r.error }
    await mine()
    await saveState(io, dir, r.state)
    await appendEvents(io, dir, r.events)
    return { text: said(target, r), state: r.state }
    // Said here for every way in: a click, a command, the tool and the prompt hook.
  }).catch((e): Out => ({ text: `Not saved: ${(e as Error).message}` }))
  return out ?? { text: BUSY }
}

function said(target: Op, r: Exclude<ReturnType<typeof applyOp>, { error: string }>): string {
  if (target.kind === 'focus' && target.goal === null) return `Focus cleared for ${labelKey(target.label)}.`
  if (target.kind === 'did') return `logged today: ${target.text}`
  if (target.kind === 'undo') return target.n === undefined ? 'Removed the newest logged item.' : `Removed logged item t${target.n}.`
  if (target.kind === 'group') return `Suggested in the pane: group as "${target.title}" (/ns yes or /ns no)`
  if (target.kind === 'offer') return `Suggested in the pane: track "${target.title}" as a goal (/ns yes or /ns no)`
  if (r.events.length === 1 && r.events[0]!.type === 'goal.add') return `goal add: ${nameOf(r.state, r.events[0]!.goal)} ${r.events[0]!.text}`
  if (target.kind === 'mark') return ''
  if (target.kind === 'pull') {
    const links = r.state.pull!.items.filter(i => i.link).length
    return `Suggested in the pane: ${r.state.pull!.items.length - links} tasks${links ? ` and ${links} parent${links === 1 ? '' : 's'}` : ''} from ${target.source} (/ns yes to add the ticked ones, /ns no to dismiss)`
  }
  if (target.kind === 'order') return `moved ${nameOf(r.state, target.goal, target.sub)} ${target.dir}`
  if (target.kind === 'pick') return `Toggled ${target.key} on the pull card.`
  if (target.kind === 'dismiss') return 'Suggestion dismissed.'
  if (target.kind === 'wait') return `waiting: ${nameOf(r.state, target.goal, target.sub)} on ${target.on}`
  if (target.kind === 'unwait') return `no longer waiting: ${nameOf(r.state, target.goal, target.sub)}`
  if (target.kind === 'accept' && r.events.some(e => e.type === 'adhoc.group')) return r.events.filter(e => e.type === 'goal.add').map(e => `grouped: ${nameOf(r.state, e.goal)} ${e.text}`).join('\n')
  return r.events.map(e => `${e.type.replace('.', ' ')}: ${nameOf(r.state, e.goal, e.sub)} ${e.text}`).join('\n')
}

// Without a model the agent gets the post prompt after POST and writes the post itself.
async function summary(ctx: Ctx, range: { from: Date; to: Date; title: string }, byLabel: boolean): Promise<string> {
  const o = ctx.opts
  const events = await readEvents(ctx.io, await ctx.dir(), localDay(range.to))
  const log = summarize(events, range.from, range.to, range.title, byLabel, { days: o.parkDays, workWeek: o.workWeek })
  if (log.startsWith('Nothing logged')) return log
  const prompt = postPrompt(log, byLabel ? 'span' : 'day')
  if (!ctx.complete) return `${log}\n\nPOST\n${prompt}`
  const post = await ctx.complete(prompt, 300)
  return `${log}\n\nPOST\n${post !== null ? post.trim() : '(post could not be generated)'}`
}

// A command line with its letters looked up in the goals on disk; a file that can't be read is reported by run.
export const parseIn = async (ctx: Ctx, args: string): Promise<Cmd> => parse(args, await ctx.dir().then(d => loadState(ctx.io, d)).catch(() => undefined))

export async function run(ctx: Ctx, cmd: Cmd): Promise<Out> {
  switch (cmd.kind) {
    case 'error':
      return { text: cmd.text }
    case 'help':
      return { text: HELP }
    case 'pullHow': {
      const s = await loadState(ctx.io, await ctx.dir())
      const marked = ctx.opts.taskSource !== 'none' ? await change(ctx, { kind: 'mark', what: 'pulled' }) : {}
      return { ...marked, text: pullHow(ctx.opts, s) }
    }
    case 'op':
      return change(ctx, cmd.op)
    case 'ops': {
      const out: string[] = []
      let state: State | undefined
      for (const op of cmd.ops) {
        const r = await change(ctx, op)
        out.push(r.text)
        state = r.state ?? state
      }
      return { text: out.join('\n'), ...(state ? { state } : {}) }
    }
    case 'show':
      return { text: `Toggled @${cmd.label} in the pane.` }
    case 'doneList': {
      const s = await loadState(ctx.io, await ctx.dir())
      const done = s.goals.filter(g => g.doneAt)
      return { text: done.length ? done.map(g => `✓ #${g.id} ${g.text}  (${g.doneAt!.slice(0, 10)})`).join('\n') : 'No finished goals.' }
    }
    case 'summary':
      return { text: await summary(ctx, periodRange(cmd.period, await ctx.now(), ctx.opts.workWeek), cmd.period === 'week') }
    case 'range':
      return { text: await summary(ctx, dayRange(cmd.from, cmd.to), true) }
    case 'work': {
      const s = await loadState(ctx.io, await ctx.dir())
      const items: { goal: Goal; subs?: number[] }[] = []
      for (const it of cmd.items) {
        const goal = s.goals.find(g => g.id === it.goal)
        if (!goal) return { text: `no goal ${nameOf(s, it.goal)}` }
        const bad = it.subs?.find(id => !goal.subs.some(x => x.id === id))
        if (bad !== undefined) return { text: `no sub-task ${nameOf(s, goal.id, bad)}` }
        items.push(it.subs ? { goal, subs: it.subs } : { goal })
      }
      const r = await change(ctx, { kind: 'focus', goal: cmd.items[0]!.goal, label: '@here' })
      if (!r.state) return r
      return { ...r, text: workPrompt(items, cmd.mode ?? ctx.opts.dispatch, r.state) }
    }
  }
}

// Each prompt: move this session's last-seen time, then the goals the agent reads (null when it should get none).
export async function briefFor(ctx: Ctx, seen: State, today: string, quiet = false): Promise<{ text: string | null; state: State }> {
  const o = ctx.opts
  let state = seen
  const nowMs = (await ctx.now()).getTime()
  const mine = ctx.session ? state.sessions?.[ctx.session] : undefined
  if (ctx.session && (!mine || nowMs - Date.parse(mine.at) > BEAT_MS)) state = (await change(ctx, { kind: 'alive', session: ctx.session, label: ctx.label })).state ?? state
  // Sent even with no open goals, so ad-hoc work still gets logged.
  if (!o.autoUpdate || quiet) return { text: null, state }
  const shown = { state, label: ctx.label, today, ...(ctx.session ? { session: ctx.session } : {}) }
  const others = othersOf(shown, nowMs)
  const parked = parkedOf(shown, o, others)
  // The parked reminder and the morning pull each go out once a day, across sessions.
  const nudge = o.parkedReminder && parked.length > 0 && state.nudged !== today
  const pull = o.autoPull && o.taskSource !== 'none' && state.pulled !== today
  if (nudge) state = (await change(ctx, { kind: 'mark', what: 'nudged' })).state ?? state
  return { text: goalsBrief(shown, { parked, nudge, pull, others }), state }
}

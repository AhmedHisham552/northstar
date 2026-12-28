import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import { emptyState, isActive, nameOf } from './model'
import type { Op } from './model'
import { idle, idleStops } from './idle'
import { repoLabel } from './label'
import type { Cmd } from './parse'
import { dataDir, engineIo, loadState, migrate } from './store'
import type { Engine } from './store'
import { localIso } from './summary'
import { focused, hintTail } from './brief'
import * as ops from './ops'
import { HELP, TOOL_DESCRIPTION, optsFrom, othersOf, parkedOf } from './ops'
import type { Ctx, Opts, Out } from './ops'
import { OUTSIDE, flip, follow, paneTree, summaryTree } from './view'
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

export { HELP }

// Read each time: a /clear goes on under a new session id without a session.start.
const sessionId = ($: Engine) => $.session.id().catch(() => undefined)

function dir($: Engine, o: Opts) {
  return dataDir(engineIo($), o.dataDir)
}

// The view the pane and each prompt read; a resumed session or a plugin reload skips session.start, so refresh builds it too.
async function seed($: Engine, o: Opts, cwd: string) {
  const label = await repoLabel((argv, init) => $.process.run(argv, init), cwd)
  const state = await loadState(engineIo($), await dir($, o))
  const session = await sessionId($)
  const today = localIso(await now($)).slice(0, 10)
  await update($, view, () => ({ state, label, today, ...(session ? { session } : {}) }))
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
    await update($, view, v => (v ? follow(v, { ...v, state }, o.openGoals) : v))
  } catch {
    // a refresh that fails keeps the last state; it must never block a prompt
  }
}

async function now($: Engine) {
  return new Date(await $.clock.now())
}

async function ctxOf($: Engine, o: Opts): Promise<Ctx> {
  const session = await sessionId($)
  return {
    io: engineIo($),
    dir: () => dir($, o),
    label: (await read($, view))?.label ?? 'general',
    ...(session ? { session } : {}),
    now: () => now($),
    opts: o,
    complete: async (prompt, maxTokens) => {
      const r = await $.model.complete({ model: MODEL, prompt, maxTokens })
      return r.isAnswered ? r.text : null
    },
  }
}

// Keep the pane's view in step with what was written.
async function shown($: Engine, ctx: Ctx, out: Out): Promise<string> {
  const state = out.state
  if (state) {
    const today = localIso(await now($)).slice(0, 10)
    await update($, view, old => follow(old, { state, label: ctx.label, today, flipped: old?.flipped ?? [], ...(ctx.session ? { session: ctx.session } : {}) }, ctx.opts.openGoals))
  }
  return out.text
}

async function change($: Engine, o: Opts, op: Op): Promise<string> {
  const ctx = await ctxOf($, o)
  const out = await ops.change(ctx, op)
  // A click has no reply to show it in.
  if (out.text.startsWith('Not saved')) $.ui.toast(out.text)
  return shown($, ctx, out)
}

async function run($: Engine, o: Opts, cmd: Cmd): Promise<string> {
  if (cmd.kind === 'show') await update($, view, v => {
    if (!v) return v
    // A label left out by goalsShown opens with the rest first.
    const out = o.goalsShown === 'repo' && cmd.label !== v.label && !v.flipped?.includes(OUTSIDE)
    return flip(v, out ? OUTSIDE : cmd.label)
  })
  const ctx = await ctxOf($, o)
  return shown($, ctx, await ops.run(ctx, cmd))
}

export const register: Register = (on, options) => {
  const o = optsFrom(options)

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
      description: TOOL_DESCRIPTION,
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
      const cmd = await ops.parseIn(await ctxOf($, o), e.args)
      // A command can't start a turn; the plugin's /northstar:work skill does.
      if (cmd.kind === 'work') {
        const s = (await read($, view))?.state ?? emptyState()
        const what = cmd.items.flatMap(i => (i.subs ? i.subs.map(x => nameOf(s, i.goal, x)) : [nameOf(s, i.goal)]))
        return { text: `Run /northstar:work ${what.join(' ')}${cmd.mode ? ` ${cmd.mode}` : ''} to start working on ${what.join(', ')}.` }
      }
      return { text: await run($, o, cmd) }
    })

  on('tool.run', { tool: TOOL }, async ($, e) => {
    // The tool's arguments arrive on the event itself.
    const args = e as unknown as { command?: string; input?: { command?: string } }
    const cmd = await ops.parseIn(await ctxOf($, o), args.command ?? args.input?.command ?? '')
    const before = await read($, view)
    const result = await run($, o, cmd)
    for (const op of cmd.kind === 'op' ? [cmd.op] : cmd.kind === 'ops' ? cmd.ops : [])
      if (op.kind === 'start') quiet.started.add(op.sub ? `${op.goal}.${op.sub}` : String(op.goal))
    // Claude changed the tracker on its own: say so, with the way back for a focus switch.
    if (cmd.kind === 'op' && ['focus', 'tick', 'done', 'progress', 'did'].includes(cmd.op.kind) && !/^(no |Not saved)/.test(result)) {
      const prev = before?.state ? focused({ ...before, state: before.state })?.id : undefined
      const undo = cmd.op.kind === 'focus' && prev && prev !== cmd.op.goal ? ` · /ns focus ${nameOf(before!.state!, prev)} to undo` : ''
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
    return paneTree(ui as never, { ...v, state, parked: parkedOf({ ...v, state }, o, othersOf({ ...v, state }, nowMs)), opts: o }, e.props.bodyColumns, {
      spin: key => (busy && isActive(state, key, nowMs) ? SPINNER[f % SPINNER.length]! : null),
      focus: goal => void change($, o, { kind: 'focus', goal, label: '@here' }),
      tick: (goal, sub, done) => void change($, o, { kind: 'tick', goal, sub, done }),
      toggle: key => void update($, view, x => (x ? flip(x, key) : x)),
      accept: () => void change($, o, { kind: 'accept' }),
      dismiss: () => void change($, o, { kind: 'dismiss' }),
      take: () => void change($, o, { kind: 'accept', card: 'offer' }),
      pass: () => void change($, o, { kind: 'dismiss', card: 'offer' }),
      pick: key => void change($, o, { kind: 'pick', key }),
      takePull: () => void change($, o, { kind: 'accept', card: 'pull' }),
      passPull: () => void change($, o, { kind: 'dismiss', card: 'pull' }),
      fill: text => void $.prompt.fill({ text }),
      order: (goal, sub, dir, among) => void change($, o, { kind: 'order', goal, dir, ...(sub === undefined ? {} : { sub }), ...(among ? { among } : {}) }),
    }, e.props.scroll?.bodyRows)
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
    const v = await read($, view)
    if (!v?.state) return next(e)
    const ctx = await ctxOf($, o)
    const r = await ops.briefFor(ctx, v.state, v.today, !!e.command)
    if (r.state !== v.state) await update($, view, x => (x ? follow(x, { ...x, state: r.state }, o.openGoals) : x))
    return r.text ? next({ ...e, context: [...(e.context ?? []), r.text] }) : next(e)
  })}

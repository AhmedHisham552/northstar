import { TITLE_MAX, glyph, labelKey, progressOf, shownToday } from './model'
import type { Goal, Parked } from './model'
import type { View } from '../types'

type Shown = View & { state: NonNullable<View['state']> }

const amount = (g: Goal) => (g.subs.length ? `${g.subs.filter(s => s.done).length}/${g.subs.length}` : progressOf(g) ? `${progressOf(g)}%` : '')

// This session's NOW; without a session id (tests, old engines) the repo's last focus.
export function focused(v: Shown): Goal | undefined {
  const id = v.session ? v.state.sessions?.[v.session]?.goal : (v.state.focus[v.label] ?? v.state.focus.general)
  return v.state.goals.find(g => g.id === id && !g.doneAt)
}

// Dim text after the hint line under the prompt.
export function hintTail(v: Shown): string {
  const g = focused(v)
  return g ? `◎ Now ${glyph(progressOf(g))} #${g.id} ${g.text}${amount(g) ? ` ${amount(g)}` : ''}` : ''
}

export const titlePrompt = (text: string) =>
  'Rewrite this goal as a short title in plain words: start with a verb, at most 7 words and ' +
  `${TITLE_MAX - 10} characters. Keep names, ticket ids and numbers exactly. Reply with the title only.\n\nGoal:\n${text}`

// The model's title, or the first sentence cut to fit when the model fails or rambles.
export function shortTitle(answer: string | null, text: string): string {
  const t = (answer ?? '').split('\n')[0]!.trim().replace(/^["'“]+|["'”.]+$/g, '').trim()
  if (t && t.length <= TITLE_MAX) return t
  const first = text.split(/(?<=[.!?])\s/)[0]!.trim()
  return first.length <= TITLE_MAX ? first : `${first.slice(0, TITLE_MAX - 1).trimEnd()}…`
}

const cut = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, n - 1)}…`)

export type BriefExtra = { parked?: Parked[]; nudge?: boolean; pull?: boolean; others?: number[] }

const why = (p: Parked) => (p.why === 'idle' ? `untouched for ${p.days} working days` : p.why === 'waiting' ? `waiting, ${p.days} working days since the last change` : 'every sub-task is done but the goal is open')

// The open goals and their sub-tasks as text.
export function goalLines(v: Shown, x: BriefExtra = {}): string[] {
  const now = focused(v)
  const lines = v.state.goals.filter(g => !g.doneAt).flatMap(g => [
    `#${g.id} ${g.key ? `${g.key} ` : ''}${g.text} [${labelKey(g.label)}]${g === now ? ' (NOW)' : x.others?.includes(g.id) ? ' (NOW in another session)' : ''}${amount(g) ? ` ${amount(g)}` : ''}`,
    ...(g.detail ? [`  details: ${g === now ? g.detail : cut(g.detail, 200)}`] : []),
    ...(g.wait ? [`  waiting on ${g.wait.on} since ${g.wait.since.slice(0, 10)}`] : []),
    ...g.subs.map(s => `  ${g.id}.${s.id} [${s.done ? 'x' : ' '}] ${s.key ? `${s.key} ` : ''}${s.text}${!s.done && s.wait ? ` (waiting on ${s.wait.on} since ${s.wait.since.slice(0, 10)})` : ''}`),
  ])
  return lines.length ? lines : ['(no open goals)']
}

// Added to Claude's instructions each turn so it can keep the tracker current.
export function goalsBrief(v: Shown, x: BriefExtra = {}): string {
  const now = focused(v)
  const parked = x.parked ?? []
  const t = shownToday(v.state, v.today)
  const adhoc = t?.items.filter(i => i.id !== undefined) ?? []
  return [
    "The user's goals (Northstar plugin). This session's repo label is " + `"${v.label}".`,
    ...goalLines(v, x),
    ...(adhoc.length ? ['', 'Ad-hoc work logged today (id, text):', ...adhoc.map(i => `  ${i.id} ${i.text}`)] : []),
    ...(t?.suggest ? [`Grouping card waiting in the pane: "${t.suggest.title}" (${t.suggest.ids.join(', ')})`] : []),
    ...(t?.offer ? [`Goal card waiting in the pane: "${t.offer.title}"`] : []),
    ...(v.state.pull ? [`Pull card waiting in the pane: ${v.state.pull.items.length} tasks from ${v.state.pull.source}`] : []),
    ...(parked.length ? ['', 'Parked goals (nothing to do next):', ...parked.map(p => `  #${p.goal.id} ${p.goal.text}: ${why(p)}`)] : []),
    '',
    'Keep this tracker current with the update_goals tool, without asking:',
    now
      ? '- NOW is this session\'s goal; other sessions keep their own, and two sessions may share one. When the user prompts about work that clearly belongs to a different open goal than NOW, call update_goals with "focus <n>" first.'
      : '- This session has no NOW yet; other sessions keep their own. As soon as the user prompts about work that clearly belongs to an open goal (even one NOW in another session), call update_goals with "focus <n>" first.',
    '- When you begin a listed sub-task, call "start <n>.<m>" (it spins in the pane); "start <n>" for a goal without sub-tasks.',
    '- When your work finishes a listed sub-task, call "tick <n>.<m>"; when it finishes a goal without sub-tasks, call "done <n>".',
    '- When you stop working on a started item without finishing it, call "stop <n>" or "stop <n>.<m>".',
    '- When you finish a distinct piece of work that is not a listed goal or sub-task, log it with "did <short past-tense line>" without asking. One line per piece of work; skip quick questions and lookups.',
    '- When 3 or more ad-hoc items logged today share one topic, call "group <short title>: <ids>" once. It shows a card in the pane; do not mention it in your reply, and never repeat a grouping that was dismissed.',
    '- When the user starts clearly multi-step work (several turns or sub-tasks) that matches no open goal, call "offer <short title>" once. It shows a card in the pane for the user to add; do not mention it in your reply, skip quick questions and one-off fixes, and never repeat a dismissed suggestion.',
    '- When the user says a listed goal or sub-task is blocked on someone else, call "wait <n>.<m> <what it waits for>" (or "wait <n> ..."); when it is unblocked, "unwait <n>.<m>".',
    '- When you tick or finish something that has a tracker key (like PROJ-123), ask the user once whether to move that ticket too; never change the tracker on your own.',
    '- Never add goals on your own; add one only when the user asks or adds the card.',
    ...(x.nudge && parked.length
      ? ['- Once today, now: end this reply with one short line naming the parked goals and asking for a next step for each (for a wait of 5 or more working days, ask whether to chase it). Do not bring them up again today.']
      : []),
    ...(x.pull ? ['- Once today, after answering this prompt: call update_goals with "pull" and follow what it returns.'] : []),
  ].join('\n')
}

export type Dispatch = 'agents' | 'workflow'

export function workPrompt(items: { goal: Goal; subs?: number[] }[], dispatch: Dispatch): string {
  const list = items.flatMap(({ goal: g, subs }) => [
    `#${g.id} ${g.text}${subs ? ' (only these sub-tasks)' : ''}`,
    ...(g.detail ? [`  details (as I wrote it): ${g.detail}`] : []),
    ...g.subs.filter(s => !subs || subs.includes(s.id)).map(s => `  ${g.id}.${s.id} ${s.done ? '(done) ' : ''}${s.text}`),
  ])
  const runner =
    dispatch === 'workflow'
      ? `run one workflow per goal with the Workflow tool (I opted into workflows by running /northstar:work in workflow mode). Give each a self-contained brief (goal, its sub-tasks, my answers, constraints). Its agents call update_goals "start <n>.<m>" when they begin a sub-task and tick it ("tick <n>.<m> \\"short note\\"") as they finish them, do not guess on open questions, and the workflow returns the exact question instead of continuing when blocked.`
      : `start one background agent per goal with a self-contained brief (goal, its sub-tasks, my answers, constraints). Each agent calls update_goals "start <n>.<m>" when it begins a sub-task and ticks it ("tick <n>.<m> \\"short note\\"") as it finishes them, does not guess on open questions, and if blocked returns the exact question instead of continuing.`
  return [
    `Orchestrate work on my goal${items.length > 1 ? 's' : ''}:\n${list.join('\n')}`,
    'Phase 1, align (here, with me): for each goal, gather what you can from the code, docs and tools first. ' +
      'Goals without sub-tasks get 3-6 concrete ones via update_goals ("sub <n> A; B; C"). ' +
      'Where only some sub-tasks are listed, work on those alone. ' +
      'Then ask me, in one message, every question you need answered to finish without me. Wait for my answers and confirmation.',
    `Phase 2, dispatch: once I confirm, ${runner}`,
    'Phase 3, report: as each one finishes, give me its result in a few lines and ask me any question it raised. Re-dispatch with my answer when needed.',
  ].join('\n\n')
}

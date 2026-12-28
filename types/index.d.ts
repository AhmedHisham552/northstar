// wait: blocked on someone else, with what it waits for. key: the tracker id it was pulled from ('PROJ-20760').
export type Wait = { on: string; since: string }
export type Sub = { id: number; text: string; done: boolean; wait?: Wait; key?: string }
export type Goal = {
  id: number
  text: string
  // The full text a long goal was typed with; `text` is its short title.
  detail?: string
  label: string | null
  progress: number | null
  createdAt: string
  doneAt: string | null
  nextSub: number
  subs: Sub[]
  // Last change to the goal or its sub-tasks; a goal idle long enough parks.
  touchedAt?: string
  wait?: Wait
  key?: string
}
// Tasks Claude fetched from the user's tracker, waiting on the pane's card; goal null = a new goal.
// link: an epic or initiative the goal belongs to; Add sets it as the goal's key instead of adding work.
export type PullItem = { key: string; text: string; goal: number | null; skip?: boolean; link?: boolean }
export type Pull = { source: string; label: string | null; items: PullItem[] }
// names: label key → the label as first typed, for display ('getpaid' → 'GetPaid').
// active: work in progress, key '3' (goal) or '3.2' (sub-task) → when it started.
// Today: what got finished today. Ticks carry a ref ('19.1', '#19'); ad-hoc work logged with `did` carries an id.
// n: its number in the day's list, shown as t1, t2; ids stay for the log.
export type DoneItem = { id?: number; n?: number; ref?: string; text: string; label: string | null }
export type Today = { day: string; items: DoneItem[]; suggest?: { title: string; ids: number[] }; offer?: { title: string; label: string | null }; dismissed?: string[] }
export type State = {
  version: 2
  nextId: number
  focus: Record<string, number>
  goals: Goal[]
  // letters: the short name people see → the goal's id; a finished goal's entry stays until its letter goes to another goal.
  letters?: Record<string, number>
  lastLetter?: string
  active?: Record<string, string>
  names?: Record<string, string>
  nextLog?: number
  today?: Today
  pull?: Pull
  // Days the parked reminder and the morning pull last ran, so each runs once a day.
  nudged?: string
  pulled?: string
  // sessions: each Claude session's own NOW (null = cleared) and when it last spoke, so parallel tabs don't fight over one focus.
  sessions?: Record<string, { goal: number | null; at: string }>
}
// flipped: the parts of the pane the user opened or closed, against their default.
export type View = { state: State | null; label: string; today: string; flipped?: string[]; session?: string }

declare module 'claude-code' {
  interface PluginState {
    northstar: { view: View | null; frame: number | null }
  }
}

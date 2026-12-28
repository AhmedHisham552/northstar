import { statSync } from 'node:fs'

import { othersOf, parkedOf } from '../hooks/ops'
import { localIso } from '../hooks/summary'
import { fit, flip, follow, keyHint, KEYS_OF, paneTree } from '../hooks/view'
import type { View } from '../types'
import { cliCtx, stateOf } from './io'

// Claude's theme names as plain terminal colours.
const COLORS: Record<string, string> = { claude: 'magenta', subtle: 'gray', success: 'green', suggestion: 'blue', warning: 'yellow' }
const tone = (c: unknown) => (typeof c === 'string' ? COLORS[c] ?? c : c)

// Loaded on first use, after main sets NODE_ENV, so React skips its development warnings.
async function ink() {
  const React = (await import('react')).default
  const { Box, Text, render, renderToString } = await import('ink')
  // view.tsx's JSX calls a global h, which Claude Code provides and Ink does not.
  Object.assign(globalThis, { h: React.createElement, Fragment: React.Fragment })
  const ThemedText = (p: any) => React.createElement(Text, { ...p, color: tone(p.color) })
  const ThemedBox = (p: any) => React.createElement(Box, { ...p, borderColor: tone(p.borderColor) })
  // No clicks in a terminal pane yet: a button is its text.
  const Button = ({ children }: any) => React.createElement(ThemedText, null, children)
  return { ui: { Box: ThemedBox, Text: ThemedText, Button }, render, renderToString }
}
type Ui = Awaited<ReturnType<typeof ink>>['ui']
const noop = () => undefined
const ACT = { tick: noop, toggle: noop, spin: () => null, accept: noop, dismiss: noop, take: noop, pass: noop, pick: noop, takePull: noop, passPull: noop, fill: noop, order: noop }

// Kept between frames, so what a key opened stays open.
let view: View | null = null

async function frame(ui: Ui, cwd: string, width: number, keys = false, rows = 0) {
  const ctx = await cliCtx(cwd)
  const state = await stateOf(ctx)
  const nowMs = Date.now()
  const v = { state, label: ctx.label, today: localIso(new Date()).slice(0, 10), flipped: view?.flipped ?? [], ...(ctx.session ? { session: ctx.session } : {}) }
  view = follow(view, v, ctx.opts.openGoals)
  const w = Math.max(20, width - 1)
  const shown = { ...v, flipped: view.flipped ?? [], parked: parkedOf(v, ctx.opts, othersOf(v, nowMs)), opts: ctx.opts }
  const h = (globalThis as any).h
  // The width keeps card borders in line with the rows.
  return h(ui.Box, { flexDirection: 'column', width: w }, paneTree(ui, shown, w, ACT, Math.max(0, rows - (keys ? 3 : 1))), keys && h(ui.Box, { marginTop: 1 }, h(ui.Text, { color: 'subtle' }, fit(keyHint(shown), w))))
}

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0), true
  } catch {
    return false
  }
}

// ponytail: 1s mtime poll, since fs.watch misses changes on WSL /mnt; a watcher if it ever matters.
export async function watch(args: string[]) {
  const cwd = process.cwd()
  const width = () => process.stdout.columns || Number(process.env.COLUMNS) || 40
  const { ui, render, renderToString } = await ink()
  if (args.includes('--once')) return void process.stdout.write(renderToString(await frame(ui, cwd, width()), { columns: width() }) + '\n')
  const i = args.indexOf('--until-pid')
  const pid = i >= 0 ? Number(args[i + 1]) : 0
  const ctx = await cliCtx(cwd)
  const path = `${await ctx.dir()}/goals.json`
  const mtime = () => {
    try {
      return statSync(path).mtimeMs
    } catch {
      return 0
    }
  }
  let seen = mtime()
  const keys = !!process.stdin.isTTY
  const app = render(await frame(ui, cwd, width(), keys, process.stdout.rows), { exitOnCtrlC: true })
  const redraw = async () => app.rerender(await frame(ui, cwd, width(), keys, process.stdout.rows))
  process.stdout.on('resize', () => void redraw())
  if (keys) {
    process.stdin.setRawMode(true)
    process.stdin.on('data', d => {
      if (d[0] === 27) return // an arrow or other escape sequence
      // Keys pressed quickly can arrive together.
      for (const k of d.toString()) {
        if (k === 'q' || k === '\x03') return quit()
        if (KEYS_OF[k] && view) view = flip(view, KEYS_OF[k]!)
      }
      void redraw().catch(() => (seen = 0))
    })
  }
  const timer = setInterval(() => {
    if (pid && !alive(pid)) return quit()
    const m = mtime()
    if (m !== seen) (seen = m), void redraw().catch(() => (seen = 0)) // read mid-write by an older plugin: look again
  }, 1000)
  function quit() {
    clearInterval(timer)
    app.unmount()
    process.exit(0)
  }
}

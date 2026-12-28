import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import { dataDir, loadState } from '../hooks/store'
import type { Io } from '../hooks/store'
import { repoLabel } from '../hooks/label'
import type { Run } from '../hooks/label'
import { optsFrom } from '../hooks/ops'
import type { Ctx } from '../hooks/ops'

// A whole-file write through a temp file and a rename, so a reader never sees half a goals.json.
export async function writeAtomic(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true })
  // A rename over a link would replace the link and leave the file it points at behind.
  const real = await realpath(path).catch(() => path)
  const tmp = `${real}.${process.pid}.tmp`
  await writeFile(tmp, text)
  await rename(tmp, real)
}

export function nodeIo(): Io {
  const store = new Map<string, unknown>()
  return {
    home: async () => process.env.HOME || homedir(),
    exists: async p => existsSync(p),
    read: p => readFile(p, 'utf8'),
    write: writeAtomic,
    create: async (p, text) => {
      await mkdir(dirname(p), { recursive: true })
      return writeFile(p, text, { flag: 'wx' }).then(() => true, e => {
        if (e.code === 'EEXIST') return false
        throw e
      })
    },
    mark: (p, text) => writeFile(p, text),
    remove: p => unlink(p),
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    list: p => readdir(p),
    storeGet: async k => store.get(k),
    storeSet: async (k, v) => void store.set(k, v),
  }
}

export const execRun: Run = (argv, init) =>
  new Promise(resolve =>
    execFile(argv[0]!, argv.slice(1), { cwd: init.cwd }, (err, stdout) =>
      resolve({ exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout) })),
  )

const on = (v: string | undefined) => v !== '0' && v !== 'false'
// The plugin's options, from env for the cli.
export const envOpts = () =>
  optsFrom({
    dataDir: process.env.NORTHSTAR_DIR,
    workWeek: process.env.NORTHSTAR_WORK_WEEK,
    parkDays: process.env.NORTHSTAR_PARK_DAYS,
    autoUpdate: on(process.env.NORTHSTAR_AUTO_UPDATE),
    openGoals: process.env.NORTHSTAR_OPEN_GOALS,
    doneToday: process.env.NORTHSTAR_DONE_TODAY,
    goalsShown: process.env.NORTHSTAR_GOALS_SHOWN,
    parkedReminder: on(process.env.NORTHSTAR_PARKED_REMINDER),
  })

// `init --dir` records its folder here, so run, watch and the aliases follow it without the env var.
export const pointerOf = async (io: Io) => `${await dataDir(io, undefined)}/data-dir`
export const pointed = async (io: Io) => {
  const p = await pointerOf(io)
  return (await io.exists(p)) ? (await io.read(p)).trim() || undefined : undefined
}
export const dirOf = async (io: Io) => dataDir(io, process.env.NORTHSTAR_DIR?.trim() || (await pointed(io)))

// Session: one id per `northstar run`, shared by the hook, the tool server and the watch.
export async function cliCtx(cwd: string, session = process.env.NORTHSTAR_SESSION): Promise<Ctx> {
  const io = nodeIo()
  const dir = await dirOf(io)
  return { io, dir: async () => dir, label: await repoLabel(execRun, cwd), ...(session ? { session } : {}), now: async () => new Date(), opts: envOpts() }
}

export const stateOf = async (ctx: Ctx) => loadState(ctx.io, await ctx.dir())

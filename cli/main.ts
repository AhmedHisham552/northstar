import { fileURLToPath } from 'node:url'

import { version } from '../package.json'

const [cmd = '', ...args] = process.argv.slice(2)
// The bundled script's own path, written into agent configs so they never depend on PATH.
const script = fileURLToPath(import.meta.url)

const USAGE = `northstar: the goals pane for Codex CLI and Gemini CLI

  northstar init [--dry-run|--yes] [--agents codex,gemini] [--dir <data folder>] [--aliases]
                                   set up the tool, the per-prompt hook and the instructions
  northstar init --remove          undo init, file by file
  northstar run <codex|gemini> …   start the agent with the pane beside it
  northstar watch [--once]         draw the pane in this terminal
  northstar mcp                    the update_goals tool server (agents start it)
  northstar hook <codex|gemini>    the per-prompt goals brief (agents run it)`

async function main(): Promise<number> {
  // After `run <agent>`, --help belongs to the agent.
  if ((cmd === 'run' ? args.slice(0, 1) : args).some(a => a === '--help' || a === '-h')) return console.log(USAGE), 0
  switch (cmd) {
    case 'mcp':
      return await (await import('./mcp')).serve(), 0
    case 'hook':
      return await (await import('./hook')).hook(args[0] ?? ''), 0
    case 'watch':
      // React warns about keys in development builds; the pane is not one.
      process.env.NODE_ENV ??= 'production'
      return await (await import('./watch')).watch(args), 0
    case 'run':
      if (!args[0]) return console.error(USAGE), 1
      return (await import('./run')).runAgent(args[0], args.slice(1), script)
    case 'init':
      return (await import('./init')).init(args, script)
    case '--version':
    case '-v':
      return console.log(version), 0
    default:
      return console.log(USAGE), cmd && cmd !== '--help' && cmd !== '-h' ? 1 : 0
  }
}

main().then(
  code => {
    if (cmd !== 'watch' || args.includes('--once')) process.exitCode = code
  },
  e => {
    console.error(`northstar: ${(e as Error).message}`)
    process.exitCode = 1
  },
)

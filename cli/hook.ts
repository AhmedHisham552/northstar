import { briefFor } from '../hooks/ops'
import { localIso } from '../hooks/summary'
import { cliCtx, stateOf } from './io'

// Codex calls it UserPromptSubmit, Gemini BeforeAgent; both add additionalContext to the turn.
const EVENT = { codex: 'UserPromptSubmit', gemini: 'BeforeAgent' } as const
export type Agent = keyof typeof EVENT

// Session: only NORTHSTAR_SESSION, the id the tool server also sees, so focus lands where the brief reads it.
export async function hookOutput(agent: Agent, stdin: string): Promise<string> {
  const input = stdin.trim() ? (JSON.parse(stdin) as { cwd?: string }) : {}
  const ctx = await cliCtx(input.cwd || process.cwd())
  const { text } = await briefFor(ctx, await stateOf(ctx), localIso(new Date()).slice(0, 10))
  return JSON.stringify(text ? { hookSpecificOutput: { hookEventName: EVENT[agent], additionalContext: text } } : {})
}

// Any failure prints nothing and exits 0: the agent's turn is never blocked.
export async function hook(agent: string) {
  if (agent !== 'codex' && agent !== 'gemini') return
  try {
    let stdin = ''
    for await (const chunk of process.stdin) stdin += chunk
    process.stdout.write((await hookOutput(agent, stdin)) + '\n')
  } catch {
    // nothing on stdout
  }
}

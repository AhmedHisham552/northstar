import { createInterface } from 'node:readline'

import { version } from '../package.json'
import { goalLines } from '../hooks/brief'
import { TOOL_DESCRIPTION, run } from '../hooks/ops'
import { parse } from '../hooks/parse'
import { localIso } from '../hooks/summary'
import { cliCtx, stateOf } from './io'

// Codex and Gemini both read the server's instructions; keep them short.
export const INSTRUCTIONS = "Northstar is the user's goals pane. Call update_goals when your work finishes a listed sub-task or moves a goal, to log ad-hoc work (did ...), and for standups (yesterday, today, week)."

const TOOL = { name: 'update_goals', description: TOOL_DESCRIPTION, inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } }

type Msg = { jsonrpc: '2.0'; id?: number | string; method: string; params?: any }

// One JSON-RPC message in, its reply out (undefined for a notification).
export async function handle(m: Msg, cwd = process.cwd()): Promise<object | undefined> {
  if (m.id === undefined) return undefined
  const ok = (result: object) => ({ jsonrpc: '2.0', id: m.id, result })
  switch (m.method) {
    case 'initialize':
      return ok({ protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'northstar', version }, instructions: INSTRUCTIONS })
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools: [TOOL] })
    case 'tools/call': {
      if (m.params?.name !== TOOL.name) return { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: `unknown tool ${m.params?.name}` } }
      try {
        // Read goals.json on every call: the pane and other agents write it too.
        const ctx = await cliCtx(cwd)
        const command = String(m.params?.arguments?.command ?? '').trim()
        // A bare $ns or /ns: the goals, where Claude Code opens its pane.
        if (!command) return ok({ content: [{ type: 'text', text: goalLines({ state: await stateOf(ctx), label: ctx.label, today: localIso(new Date()).slice(0, 10), ...(ctx.session ? { session: ctx.session } : {}) }).join('\n') }] })
        const { text } = await run(ctx, parse(command))
        return ok({ content: [{ type: 'text', text: text || 'ok' }] })
      } catch (e) {
        return ok({ content: [{ type: 'text', text: `northstar: ${(e as Error).message}` }], isError: true })
      }
    }
    default:
      return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `method not found: ${m.method}` } }
  }
}

// Newline-delimited JSON-RPC on stdio, one call at a time so writes never interleave.
export async function serve() {
  const out = (o: object) => process.stdout.write(JSON.stringify(o) + '\n')
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue
    let m: Msg
    try {
      m = JSON.parse(line)
    } catch {
      out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })
      continue
    }
    const r = await handle(m)
    if (r) out(r)
  }
}

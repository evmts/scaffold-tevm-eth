import { Effect } from "effect"
import { decodeLogs } from "./history.ts"
import { signature } from "./signature.ts"
import type { Deployment } from "./deploy.ts"
import type { Fork } from "./fork.ts"
import type { Command, Method } from "./inputs.ts"

type Call = Extract<Command, { _tag: "Call" }>
type Mutation = Extract<Command, { _tag: "Fund" | "Transfer" | "Mine" | "Advance" | "Snapshot" | "Revert" }>
export type Action = Mutation | (Omit<Call, "index"> & { method: string })
type Events = Effect.Success<ReturnType<typeof decodeLogs>>
type Check = { status: "confirmed" | "returned" | "simulated" | "applied" | "rejected",
  result?: unknown, events?: Events, message?: string }
export type Step = { action: Action, expect: Check }
export type Scenario = { version: 1, fork?: Pick<Fork, "chainId" | "block">, steps: Step[] }
export type Logs = Parameters<typeof decodeLogs>[0]
type Response = { result?: unknown, hash?: string, simulation?: { events: Events } }
export const maxSteps = 128
export const maxBytes = 1 << 20

// Do not persist mining timestamps, native objects or hashes. The exact
// return value, event order and rejected operation are the assertions.
const wire = (step: Step) => JSON.stringify(step, (_, value) =>
  typeof value === "bigint" ? String(value) :
  value instanceof Uint8Array ? "0x" + Buffer.from(value).toString("hex") : value)

function actionFor(cmd: Command, contracts: readonly Deployment[]): Action | undefined {
  switch (cmd._tag) {
    case "Transfer": case "Fund": case "Mine": case "Advance": case "Snapshot": case "Revert": return cmd
    case "Call": {
      const { index, ...rest } = cmd
      const fn = contracts.find(c => c.name === cmd.contract)?.abi[index]
      if (fn?.type === "function") return { ...rest, method: signature(fn as Method) }
    }
  }
}

// The studio's command lock gives this in-memory journal a total order.
// Preserve the replayable prefix if it fills up. Dropping the oldest write
// would silently change the preconditions of every remaining step.
export function journal(contracts: readonly Deployment[], fork?: Fork) {
  // Forked results depend on the upstream block. Name it in every saved test.
  const origin = fork && { fork: { chainId: fork.chainId, block: fork.block } }
  const steps: Step[] = []
  let size = 0
  let stopped: string | undefined
  const stop = () => { stopped = "Recording stopped before an unsupported result." }
  function add(action: Action, expect: Check) {
    const json = wire({ action, expect })
    size += Buffer.byteLength(json)
    if (steps.length >= maxSteps || size > maxBytes) {
      stopped = "Recording limit reached. Only the first " + steps.length + " steps are available."
      return
    }
    steps.push(JSON.parse(json))
  }
  function note(cmd: Command, reply: Response | undefined, logs: Logs, error?: string) {
    return Effect.gen(function* () {
      if (stopped) return
      const action = actionFor(cmd, contracts)
      if (!action) return
      if (!reply) return add(action, { status: "rejected", message: error })
      if (reply.hash) {
        const events = yield* decodeLogs(logs.map(({ address, data, topics }) => ({ address, data, topics })), contracts)
        return add(action, { status: "confirmed", events })
      }
      if (reply.simulation) return add(action, { status: "simulated", result: reply.result, events: reply.simulation.events })
      add(action, { status: cmd._tag === "Call" ? "returned" : "applied", result: reply.result })
    // A diagnostics failure must never turn a confirmed payment into a failure.
    }).pipe(Effect.catchCause(() => Effect.sync(stop)))
  }
  return { note, snapshot: () => ({ version: 1 as const, ...origin, steps: steps.slice(), stopped }) }
}

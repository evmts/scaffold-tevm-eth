import { getBlockNumber, getGasPrice, Transport, type Address, type Hex } from "@tevm/effect"
import { Effect } from "effect"
import type { Deployment } from "./deploy.ts"
import { decodeLogs } from "./history.ts"

type TraceLog = { address: Address, data: Hex, topics: Hex[], position: Hex }
export type Frame = { error?: string, logs?: TraceLog[], calls?: Frame[] }
type Accounts = Record<string, { balance?: Hex, storage?: Record<string, Hex> }>
type Diff = { pre: Accounts, post: Accounts }

// callTracer positions count child calls already made by the current frame.
// A caught revert can appear in a successful transaction. Discard that subtree.
export function orderedLogs(frame: Frame, output: TraceLog[] = []) {
  if (frame.error) return output
  const logs = frame.logs ?? []
  const children = frame.calls ?? []
  let next = 0
  for (const [index, child] of children.entries()) {
    while (next < logs.length && Number(logs[next].position) <= index) output.push(logs[next++])
    orderedLogs(child, output)
  }
  while (next < logs.length) output.push(logs[next++])
  return output
}

type Change = { address: string, name?: string, slot?: string, labels?: readonly string[], before: string, after: string }
function changes({ pre, post }: Diff, contracts: readonly Deployment[]) {
  const rows: Change[] = []
  for (const address of new Set([...Object.keys(pre), ...Object.keys(post)])) {
    const contract = contracts.find(c => c.address === address)
    const account = { address, name: contract?.name }
    const before = pre[address]
    const after = post[address]
    // Unchanged balances are omitted in post. Missing storage keys on
    // either side of a diff represent zero, including a cleared word.
    if (after?.balance !== undefined && BigInt(after.balance) !== BigInt(before?.balance ?? 0)) {
      rows.push({ ...account, before: before?.balance ?? "0x0", after: after.balance })
    }
    const left = before?.storage ?? {}
    const right = after?.storage ?? {}
    for (const slot of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const labels = contract?.slots[BigInt(slot).toString()]
      rows.push({ ...account, labels, slot, before: left[slot] ?? "0x0", after: right[slot] ?? "0x0" })
    }
  }
  return rows
}

type Transaction = { from: Address, to: Address, data: Hex, value: bigint }
export function preview(tx: Transaction, gas: bigint, contracts: readonly Deployment[], method: string) {
  return Effect.gen(function* () {
    const transport = yield* Transport
    const block = Number(yield* getBlockNumber())
    const price = yield* getGasPrice()
    const payload = { ...tx, value: "0x" + tx.value.toString(16) }
    const trace = yield* transport.request<Frame>("debug_traceCall", [
      payload, "latest", { tracer: "callTracer", tracerConfig: { withLog: true } }
    ])
    const diff = yield* transport.request<Diff>("debug_traceCall", [
      payload, "latest", { tracer: "prestateTracer", tracerConfig: { diffMode: true } }
    ])
    const events = yield* decodeLogs(orderedLogs(trace), contracts)
    const simulation = {
      method, from: tx.from, to: tx.to, value: String(tx.value), fee: String(gas * price),
      changes: changes(diff, contracts), events
    }
    return { trace, simulation, block }
  })
}

export type Simulation = Effect.Success<ReturnType<typeof preview>>["simulation"]

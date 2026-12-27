import { Transport } from "@tevm/effect"
import { Effect } from "effect"
import { account, invalid, validate } from "./inputs.ts"

type Id = string | number | null
type Reply = { jsonrpc: "2.0", id: Id, result?: unknown, error?: { code: number, message: string, data?: unknown } }
const ok = (id: Id, result: unknown): Reply => ({ jsonrpc: "2.0", id, result })
const failure = (id: Id, code: number, message: string): Reply => ({ jsonrpc: "2.0", id, error: { code, message } })
export const parseError = failure(null, -32700, "Parse error")

// Only positional parameters are supported by the Ethereum RPC methods.
// Keep optional block tags and state overrides intact for the native engine.
const reads = new Map<string, [min: number, max: number]>([
  ["net_version", [0,0]], ["web3_clientVersion", [0,0]], ["eth_accounts", [0,0]], ["eth_syncing", [0,0]],
  ["eth_feeHistory", [2,3]], ["eth_maxPriorityFeePerGas", [0,0]],
  ["eth_getBlockTransactionCountByNumber", [1,1]], ["eth_getBlockTransactionCountByHash", [1,1]],
  ["eth_getTransactionByBlockNumberAndIndex", [2,2]], ["eth_getTransactionByBlockHashAndIndex", [2,2]],
  ["eth_chainId", [0,0]], ["eth_blockNumber", [0,0]], ["eth_gasPrice", [0,0]],
  ["eth_getBalance", [1,2]], ["eth_getCode", [1,2]], ["eth_getStorageAt", [2,3]],
  ["eth_getTransactionCount", [1,2]], ["eth_getTransactionReceipt", [1,1]],
  ["eth_getTransactionByHash", [1,1]], ["eth_getBlockByNumber", [2,2]], ["eth_getBlockByHash", [2,2]],
  ["eth_getLogs", [1,1]], ["eth_call", [1,3]], ["eth_estimateGas", [1,3]]
])

const object = (input: unknown): input is Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input)

function address(value: unknown) {
  if (typeof value !== "string") throw invalid("Expected a 20-byte address")
  return account(value)
}

function parameters(method: string, input: unknown, [min, max]: [number, number]) {
  if (!Array.isArray(input) || input.length < min || input.length > max) throw invalid("Invalid positional parameters")
  const [first, ...rest] = input
  switch (method) {
    case "eth_getBalance":
    case "eth_getCode":
    case "eth_getTransactionCount":
    case "eth_getStorageAt": return [address(first), ...rest]
    case "eth_call":
    case "eth_estimateGas": {
      if (!object(first)) throw invalid("Expected a transaction object")
      const tx = { ...first }
      if (tx.from !== undefined) tx.from = address(tx.from)
      if (tx.to != null) tx.to = address(tx.to)
      return [tx, ...rest]
    }
    case "eth_getLogs": {
      if (!object(first)) throw invalid("Expected a log filter")
      const filter = { ...first }
      if (filter.address != null) filter.address = Array.isArray(filter.address)
        ? filter.address.map(address) : address(filter.address)
      return [filter]
    }
    default: return input
  }
}

const one = (request: unknown) => Effect.gen(function* () {
  if (!object(request) || request.jsonrpc !== "2.0" || typeof request.method !== "string") {
    return failure(null, -32600, "Invalid Request")
  }
  const { id, method, params = [] } = request
  if (id !== undefined && id !== null && typeof id !== "string" &&
    !(typeof id === "number" && Number.isSafeInteger(id))) return failure(null, -32600, "Invalid Request")
  // Notifications never receive replies. There are no side effects to perform.
  if (id === undefined) return
  const bounds = reads.get(method)
  if (!bounds) return failure(id, -32601, "Method unavailable on the read-only RPC")
  const transport = yield* Transport
  return yield* validate(() => parameters(method, params, bounds)).pipe(
    Effect.flatMap(args => transport.rpc(JSON.stringify({ jsonrpc: "2.0", method, params: args, id: 1 })).pipe(
      Effect.flatMap(text => Effect.try(() => {
        // Round-trip the caller's ID exactly, independent of backend ID types.
        if (text === null) throw Error("Missing RPC response")
        const reply: Reply = JSON.parse(text)
        if (reply.error) return { jsonrpc: "2.0" as const, id, error: reply.error }
        if (!("result" in reply)) throw Error("Missing RPC result")
        return ok(id, reply.result)
      })),
      Effect.catch(() => Effect.succeed(failure(id, -32603, "ZEVM could not process this call")))
    )),
    Effect.catch(error => Effect.succeed(failure(id, -32602, error.message)))
  )
})

// A bounded batch holds the studio lock once. Mining never interleaves with
// the reads, so repeated "latest" queries see the same local block.
export const readRpc = (body: unknown) => Effect.gen(function* () {
  if (!Array.isArray(body)) return yield* one(body)
  if (!body.length) return failure(null, -32600, "Invalid Request")
  if (body.length > 64) return failure(null, -32600, "Split batches into at most 64 requests")
  const replies = (yield* Effect.forEach(body, one)).filter(reply => reply !== undefined)
  return replies.length ? replies : undefined
})

import { Effect } from "effect"
import { Hex } from "@tevm/voltaire/Hex"
import { Keccak256 } from "@tevm/voltaire/Keccak256"
import { checksum } from "./codec.ts"
export { checksum } from "./codec.ts"
import { decodeOutput, encodeCall, readOnly, type Call } from "./remote-abi.ts"

type Request = { method: string, params?: readonly unknown[] }
export type Provider = {
  request: (request: Request) => Promise<unknown>
  on?: (event: string, listener: () => void) => void
  removeListener?: (event: string, listener: () => void) => void
}
const rpc = (provider: Provider, method: string, params: readonly unknown[] = []) => Effect.tryPromise({
  try: () => provider.request({ method, params }),
  catch(reason) {
    const err = reason as { code?: number, message?: string } | undefined
    if (err?.code === 4001) return Error("Wallet request declined")
    return Error(method + " failed. " + (typeof err?.message === "string" ? err.message : "Check the connection."))
  }
})

// Optional RPC for public reads only. The signing path always uses the wallet.
export function publicReader(endpoint: string): Provider {
  const url = new URL(endpoint)
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    || url.username || url.password || url.hash) throw Error("Use an HTTPS endpoint or local loopback RPC")
  let sequence = 0
  return { async request({ method, params }) {
    if (!["eth_chainId", "eth_call", "eth_getCode", "eth_getTransactionReceipt"].includes(method)) {
      throw Error("Read-only endpoint")
    }
    const id = ++sequence
    const response = await fetch(url, {
      method: "POST", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(15000), headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method, params, id })
    })
    if (!response.ok) throw Error("RPC returned HTTP " + response.status)
    const body = await response.json()
    if (body?.id !== id || body.jsonrpc !== "2.0") throw Error("Unexpected RPC response")
    if (body.error) throw Error(body.error.message || "RPC error")
    return body.result
  } }
}

const quantity = (x: unknown): x is string => typeof x === "string" && /^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x)
const hex = (x: unknown): x is string => typeof x === "string" && /^0x(?:[\da-fA-F]{2})*$/.test(x)
const hashPattern = /^0x[\da-fA-F]{64}$/

export const checkChain = (provider: Provider, target: bigint) => Effect.gen(function* () {
  const actual = yield* rpc(provider, "eth_chainId")
  if (!quantity(actual) || target <= 0n || BigInt(actual) !== target) {
    return yield* Effect.fail(Error("Wrong network. Select chain " + target + " and try again."))
  }
})

const digest = (code: string) => Hex.fromBytes(Keccak256.hash(Hex.toBytes(code as `0x${string}`)))
function codeAt(provider: Provider, address: string, expected?: string) {
  return rpc(provider, "eth_getCode", [address, "latest"]).pipe(Effect.flatMap(code =>
    hex(code) && code.length > 2 ? Effect.succeed(code) : Effect.fail(Error("No contract code at this address on the selected network"))),
    Effect.flatMap(code => {
      if (expected === undefined) return Effect.succeed(code)
      if (!hashPattern.test(expected)) return Effect.fail(Error("Enter a 32-byte runtime hash starting with 0x."))
      const observed = digest(code)
      return observed.toLowerCase() === expected.toLowerCase() ? Effect.succeed(code)
        : Effect.fail(Error("Runtime hash mismatch. Observed " + observed + ". Check the address and network."))
    }))
}

export const inspectRuntime = (provider: Provider, target: bigint, rawAddress: string, expected?: string) =>
  Effect.gen(function* () {
    const address = yield* checksum(rawAddress)
    yield* checkChain(provider, target)
    const code = yield* codeAt(provider, address, expected)
    yield* checkChain(provider, target)
    return { address, hash: digest(code), size: (code.length - 2) / 2 }
  })

function simulate(provider: Provider, transaction: object) {
  return rpc(provider, "eth_call", [transaction, "latest"]).pipe(Effect.flatMap(output =>
    hex(output) ? Effect.succeed(output) : Effect.fail(Error("Invalid call result"))))
}

export const readContract = (provider: Provider, target: bigint, call: Call) => Effect.gen(function* () {
  if (!readOnly(call.fn)) return yield* Effect.fail(Error("Select a read-only method"))
  const transaction = yield* encodeCall(call)
  yield* checkChain(provider, target)
  yield* codeAt(provider, transaction.to!, call.runtimeHash)
  const output = yield* simulate(provider, transaction)
  yield* checkChain(provider, target)
  return yield* decodeOutput(call.fn, output)
})

function account(provider: Provider, connect = false) {
  return Effect.gen(function* () {
    const accounts = yield* rpc(provider, connect ? "eth_requestAccounts" : "eth_accounts")
    if (!Array.isArray(accounts) || typeof accounts[0] !== "string") return yield* Effect.fail(Error("Connect a wallet first"))
    return yield* checksum(accounts[0])
  })
}

export function connectWallet(provider: Provider, target: bigint) {
  return Effect.gen(function* () {
    yield* checkChain(provider, target)
    const address = yield* account(provider, true)
    yield* checkChain(provider, target)
    return address
  })
}

// Discard reviews on any wallet change, even a switch away and back.
export function watchWallet(provider: Provider, invalidate: () => void) {
  const events = ["chainChanged", "accountsChanged", "disconnect"]
  for (const name of events) provider.on?.(name, invalidate)
  return () => { for (const name of events) provider.removeListener?.(name, invalidate) }
}

export type Ticket = { target: bigint, hash: string, from: string, to?: string }
export function receipt(provider: Provider, ticket: Ticket) {
  return Effect.gen(function* () {
    yield* checkChain(provider, ticket.target)
    const result = yield* rpc(provider, "eth_getTransactionReceipt", [ticket.hash])
    if (result === null) return
    const r = result as Record<string, unknown>
    if (!r || typeof r.transactionHash !== "string" || r.transactionHash.toLowerCase() !== ticket.hash.toLowerCase()
      || !quantity(r.blockNumber) || !quantity(r.gasUsed) || !["0x0", "0x1"].includes(String(r.status))
      || String(r.from).toLowerCase() !== ticket.from.toLowerCase()
      || (ticket.to ? String(r.to).toLowerCase() !== ticket.to.toLowerCase() : r.to !== null)) {
      return yield* Effect.fail(Error("Receipt does not match the submitted transaction"))
    }
    yield* checkChain(provider, ticket.target)
    const address = !ticket.to && r.status === "0x1" ? yield* checksum(String(r.contractAddress)) : undefined
    return { success: r.status === "0x1", block: BigInt(r.blockNumber), gas: BigInt(r.gasUsed), address }
  })
}

export const reviewTransaction = (provider: Provider, target: bigint, from: string, call: Call,
  current: () => boolean, clock = Date.now) => Effect.gen(function* () {
  if (readOnly(call.fn)) return yield* Effect.fail(Error("Read-only methods do not require a transaction"))
  const transaction = Object.freeze({ ...yield* encodeCall(call), from: yield* checksum(from) })
  const checkIdentity = Effect.gen(function* () {
    yield* checkChain(provider, target)
    if (transaction.from !== (yield* account(provider))) return yield* Effect.fail(Error("Account changed. Connect again."))
    if (!current()) return yield* Effect.fail(Error("Target changed. Review again."))
  })
  yield* checkIdentity
  const code = transaction.to ? yield* codeAt(provider, transaction.to, call.runtimeHash) : undefined
  const raw = yield* simulate(provider, transaction)
  if (!transaction.to && raw === "0x") return yield* Effect.fail(Error("Deployment returned empty runtime code"))
  const preview = yield* decodeOutput(call.fn, raw)
  const estimate = yield* rpc(provider, "eth_estimateGas", [transaction])
  if (!quantity(estimate) || !BigInt(estimate)) return yield* Effect.fail(Error("Invalid gas estimate"))
  yield* checkIdentity
  const until = clock() + 120_000
  let consumed = false
  const submit = Effect.gen(function* () {
    if (consumed) return yield* Effect.fail(Error("Review already used. Review again."))
    consumed = true
    yield* checkIdentity
    if (transaction.to && code !== (yield* codeAt(provider, transaction.to))) {
      return yield* Effect.fail(Error("Contract code changed. Review again."))
    }
    if (raw !== (yield* simulate(provider, transaction))) return yield* Effect.fail(Error("Simulation changed. Review again."))
    yield* checkIdentity
    if (!current() || clock() >= until) return yield* Effect.fail(Error("Review expired. Review again."))
    const hash = yield* rpc(provider, "eth_sendTransaction", [{ ...transaction, chainId: "0x" + target.toString(16) }])
    if (typeof hash !== "string" || !hashPattern.test(hash)) {
      return yield* Effect.fail(Error("Wallet returned no valid hash. Check wallet activity before retrying."))
    }
    return { target, hash, from: transaction.from, to: transaction.to } satisfies Ticket
  })
  return { transaction, preview, gas: BigInt(estimate), until, submit }
})

import { getAccounts, getCode, tevmSetCode, tevmSetNonce } from "@tevm/effect"
import { Effect } from "effect"

export type Fork = { url: string, host: string, block: number, chainId: number }
type Settings = Readonly<Record<string, string | undefined>>

// A public endpoint for `bun run fork` without any setup. Set FORK_URL to use your own.
export const publicRpc = "https://ethereum-rpc.publicnode.com"

// RPC URLs often carry an API key in the path. Only the host may appear in
// an error, a log line, the browser or a saved test.
const call = (url: URL, method: string, params: unknown[]) => Effect.tryPromise({
  try: async signal => {
    const response = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)])
    })
    const reply = await response.json() as { result?: unknown }
    if (typeof reply?.result !== "string" || !/^0x[0-9a-f]+$/i.test(reply.result)) throw Error("No result")
    return BigInt(reply.result)
  },
  catch: () => Error(`${url.host} did not answer ${method}.`)
})

// ZEVM starts an empty chain at block zero if its upstream is unreachable.
// Check the endpoint first, and pin one block so later reads and replays agree.
export const resolveFork = (settings: Settings): Effect.Effect<Fork | undefined, Error> => Effect.gen(function* () {
  const { FORK_URL = "", FORK_BLOCK = "" } = settings
  if (!FORK_URL.trim()) {
    if (FORK_BLOCK.trim()) return yield* Effect.fail(Error("Set FORK_URL to use FORK_BLOCK."))
    return
  }
  const url = URL.parse(FORK_URL.trim())
  if (!url || !["http:", "https:"].includes(url.protocol)) {
    return yield* Effect.fail(Error("Use an HTTP or HTTPS JSON-RPC endpoint for FORK_URL."))
  }
  if (FORK_BLOCK.trim() && !/^\d{1,15}$/.test(FORK_BLOCK.trim())) {
    return yield* Effect.fail(Error("Use a decimal block number for FORK_BLOCK."))
  }
  const chainId = Number(yield* call(url, "eth_chainId", []))
  const head = Number(yield* call(url, "eth_blockNumber", []))
  const block = FORK_BLOCK.trim() ? Number(FORK_BLOCK) : head
  if (block > head) return yield* Effect.fail(Error(`Block ${block} is ahead of ${url.host}, which is at ${head}.`))
  yield* call(url, "eth_getBalance", ["0x" + "00".repeat(20), "0x" + block.toString(16)]).pipe(
    Effect.mapError(() => Error(`${url.host} has no state for block ${block}. Use an archive endpoint or a recent block.`)))
  return { url: url.href, host: url.host, block, chainId }
})

// The development keys are public, so live networks hold state for them.
// ZEVM funds these accounts but restarts their nonces at zero. A deployment
// would then target an address the same account already used upstream. Others
// have also delegated them to code that forwards any ETH they receive.
export const prepareFork = (fork: Fork) => Effect.gen(function* () {
  const url = new URL(fork.url)
  const tag = "0x" + fork.block.toString(16)
  yield* Effect.forEach(yield* getAccounts(), address => Effect.gen(function* () {
    yield* tevmSetNonce(address, yield* call(url, "eth_getTransactionCount", [address, tag]))
    if ((yield* getCode(address)) !== "0x") yield* tevmSetCode(address, "0x")
  }), { concurrency: 5 })
})

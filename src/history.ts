import {
  AbiCodec, getBalance, getBlockByNumber, getBlockNumber, getCode, getTransactionByHash,
  getTransactionCount, getTransactionReceipt, type Address, type Hex
} from "@tevm/effect"
import { Effect } from "effect"
import type { Deployment } from "./deploy.ts"
import { account, invalid, validate } from "./inputs.ts"

export const transaction = (hash: Hex, contracts: readonly Deployment[]) => Effect.gen(function* () {
  const receipt = yield* getTransactionReceipt(hash)
  if (!receipt) return yield* Effect.fail(invalid("Transaction not found"))
  const target = receipt.contractAddress ?? receipt.to
  const contract = contracts.find(c => c.address === target)
  const codec = yield* AbiCodec
  const events = yield* Effect.forEach(receipt.logs, log => {
    const emitter = contracts.find(c => c.address === log.address)
    if (!emitter) return Effect.succeed({ eventName: "Log", args: log })
    return codec.decodeEventLog(emitter.abi, log).pipe(
      Effect.map(({ eventName, args }) => ({ eventName, args })),
      Effect.orElseSucceed(() => ({ eventName: "Log", args: log }))
    )
  })
  return {
    hash, block: Number(receipt.blockNumber), gas: Number(receipt.gasUsed),
    ok: receipt.status === "0x1", from: receipt.from, to: target, contract: contract?.name,
    kind: receipt.contractAddress ? "Deploy" : contract ? "Call" : "Transfer", events
  }
})

export const recent = (contracts: readonly Deployment[], limit = 30) => Effect.gen(function* () {
  const head = Number(yield* getBlockNumber())
  const heights = Array.from({ length: Math.min(head + 1, limit) }, (_, i) => BigInt(head - i))
  return yield* Effect.forEach(heights, height => Effect.gen(function* () {
    const block = yield* getBlockByNumber(height)
    if (!block) return yield* Effect.fail(invalid("Missing block " + height))
    return {
      height: Number(height), hash: block.hash, gas: Number(block.gasUsed), timestamp: Number(block.timestamp),
      transactions: yield* Effect.forEach(block.transactions, hash => transaction(hash, contracts))
    }
  }))
})

export const inspect = (query: string, contracts: readonly Deployment[]) => Effect.gen(function* () {
  if (/^0x[0-9a-f]{64}$/i.test(query)) {
    const hash = query as Hex
    return { decoded: yield* transaction(hash, contracts), transaction: yield* getTransactionByHash(hash), receipt: yield* getTransactionReceipt(hash) }
  }
  if (/^\d{1,15}$/.test(query)) {
    const block = yield* getBlockByNumber(BigInt(query), true)
    if (!block) return yield* Effect.fail(invalid("Block not found"))
    return block
  }
  const address: Address = yield* validate(() => account(query))
  return { address, balanceWei: yield* getBalance(address), nonce: yield* getTransactionCount(address), code: yield* getCode(address) }
})

export type Inspection = Effect.Success<ReturnType<typeof inspect>>

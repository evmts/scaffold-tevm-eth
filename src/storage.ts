import { getBlockNumber, getStorageAt, type Bytes32 } from "@tevm/effect"
import { Hex } from "@tevm/voltaire/Hex"
import { Keccak256 } from "@tevm/voltaire/Keccak256"
import { Effect } from "effect"
import { account, invalid, validate, type Command } from "./inputs.ts"

const limit = 1n << 256n
const word = (slot: bigint) => "0x" + slot.toString(16).padStart(64, "0") as Bytes32
type Request = Extract<Command, { _tag: "Storage" }>

function offset(raw: string) {
  if (!/^(?:[0-9]{1,78}|0x[0-9a-fA-F]{1,64})$/.test(raw) || BigInt(raw) >= limit) {
    throw invalid("Enter a slot between 0 and 2²⁵⁶ − 1 in decimal or hex.")
  }
  return BigInt(raw)
}

// Solidity stores dynamic array data at keccak256(slot) and address mapping
// values at keccak256(padded address || slot). Never truncate large slots.
function resolve(req: Request) {
  const base = offset(req.slot)
  if (req.layout === "direct") return base
  const key = req.layout === "address" ? account(req.key).slice(2).padStart(64, "0") : ""
  const bytes = Hex.toBytes(`0x${key}${word(base).slice(2)}`)
  return BigInt(Hex.fromBytes(Keccak256.hash(bytes)))
}

// Runs inside the studio lock. Read past zeroes and stop at the last word
// instead of wrapping the index around to the first slot.
export const readStorage = (req: Request, epoch: number) => Effect.gen(function* () {
  if (req.epoch !== epoch) return yield* Effect.fail(invalid("Snapshot restored. Reopen the contract."))
  const address = yield* validate(() => account(req.address))
  const start = yield* validate(() => resolve(req))
  const count = start > limit - 8n ? Number(limit - start) : 8
  const block = Number(yield* getBlockNumber())
  const words = yield* Effect.forEach(Array.from({ length: count }, (_, n) => start + BigInt(n)), slot =>
    getStorageAt(address, word(slot)).pipe(Effect.map(value => ({ slot: String(slot), value }))))
  return { address, block, words, start: String(start),
    previous: start > 0n ? String(start > 8n ? start - 8n : 0n) : undefined,
    next: start + 8n < limit ? String(start + 8n) : undefined }
})

export type StoragePage = Effect.Success<ReturnType<typeof readStorage>>

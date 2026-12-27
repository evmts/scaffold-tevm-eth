import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { getBlockNumber, getBalance, type Address } from "@tevm/effect"
import { LocalChain } from "../src/stack.ts"
import { makeStudio, type State } from "../src/studio.ts"

function call(s: State, contract: string, name: string, args: string[], mode = "read", value = "0") {
  const c = s.contracts.find(c => c.name === contract)!
  const index = c.abi.findIndex(item => item.type === "function" && item.name === name)
  return { _tag: "Call", from: s.accounts[1].address, contract, index, args, mode, value }
}

describe("native ZEVM with Tevm Effect and Voltaire", () => {
  test("simulate, mine, decode a log, and restore a snapshot", () => Effect.runPromise(Effect.gen(function* () {
    const studio = yield* makeStudio
    const before = yield* studio.state
    expect(before.chainId).toBe(900)
    expect(before.pixels.length).toBe(before.width * before.height)
    expect(before.edits).toBe(0)
    const paint = call(before, "PixelBoard", "paint", ["0","0","7"], "simulate")
    const sim = yield* studio.run(paint)
    expect(sim).toMatchObject({ trace: { type: "CALL" } })
    expect((yield* studio.state).pixels).toEqual(before.pixels)
    expect(Number(yield* getBlockNumber())).toBe(before.blocks[0].height)
    yield* studio.run({ _tag: "Snapshot" })
    yield* studio.run({ ...paint, mode: "write" })
    const after = yield* studio.state
    expect(after.edits).toBe(1)
    expect(after.pixels[0]).toBe(7)
    const tx = after.blocks[0].transactions[0]
    expect(tx.events[0]).toMatchObject({ eventName: "Painted", args: { x: 0n, y: 0n, color: 7n, artist: paint.from } })
    expect(yield* studio.run({ _tag: "Inspect", query: tx.hash })).toMatchObject({ result: { receipt: { status: "0x1" } } })
    yield* studio.run({ _tag: "Revert" })
    const restored = yield* studio.state
    expect(restored.snapshot).toBeNull()
    expect(restored.blocks).toEqual(before.blocks)
    expect(restored.pixels).toEqual(before.pixels)
    expect((yield* Effect.flip(studio.run({ _tag: "Revert" }))).message).toContain("No snapshot")
  }).pipe(Effect.provide(LocalChain))))

  test("a stroke simulates, reverts atomically on error and mines once", () => Effect.runPromise(Effect.gen(function* () {
    const { state, run } = yield* makeStudio
    const s = yield* state
    const stroke = call(s, "PixelBoard", "paintBatch", ["[0,28,447]", "[7,3,12]"], "simulate")
    yield* run(stroke)
    for (const [cells, colors, reason] of [
      ["[]", "[]", "Invalid batch size"], ["[0,1]", "[2]", "Missing colors"],
      ["[0,448]", "[2,1]", "Outside the board"], ["[0,1]", "[1,16]", "Unknown color"]
    ]) {
      const error = yield* Effect.flip(run({ ...stroke, mode: "write", args: [cells, colors] }))
      expect(error.message).toContain(reason)
    }
    expect((yield* state).pixels).toEqual(s.pixels)
    yield* run({ ...stroke, mode: "write" })
    const after = yield* state
    expect(after.blocks[0].height).toEqual(s.blocks[0].height + 1)
    expect(after.edits).toBe(3)
    expect([0,28,447].map(i => after.pixels[i])).toEqual([7,3,12])
    const logs = after.blocks[0].transactions[0].events
    expect(logs.length).toBe(3)
    expect(logs[2]).toMatchObject({ eventName: "Painted", args: { x: 27n, y: 15n, color: 12n } })
  }).pipe(Effect.provide(LocalChain))))

  test("payable write preserves exact wei and returns dynamic strings", () => Effect.runPromise(Effect.gen(function* () {
    const { state, run } = yield* makeStudio
    const s = yield* state
    const sign = call(s, "Guestbook", "sign", ["hello ∆"], "write", "0.010000000000000001")
    const block = s.blocks[0].height + 1
    expect(yield* run(sign)).toMatchObject({ block })
    expect(yield* run(call(s, "Guestbook", "message", []))).toEqual({ result: "hello ∆", block })
    expect(yield* run(call(s, "Guestbook", "contributions", [sign.from]))).toEqual({ result: 10000000000000001n, block })
    expect((yield* state).blocks[0].transactions[0].events[0].eventName).toBe("Signed")
  }).pipe(Effect.provide(LocalChain))))

  test("invalid ABI arguments and Solidity reverts fail before mining", () => Effect.runPromise(Effect.gen(function* () {
    const { state, run } = yield* makeStudio
    const s = yield* state
    const paint = call(s, "PixelBoard", "paint", ["28","0","0"], "write")
    expect((yield* Effect.flip(run(paint))).message).toContain("Outside the board")
    expect((yield* Effect.flip(run({ ...paint, args: ["0","0","256"] }))).message).toContain("uint8")
    expect((yield* Effect.flip(run({ ...paint, index: -1 }))).message).toContain("Unknown")
    expect((yield* Effect.flip(run({ ...paint, value: "0.2" }))).message).toContain("payable")
    yield* Effect.flip(run({ _tag: "Advance", seconds: -1 }))
    yield* Effect.flip(run({ _tag: "Unknown" }))
    expect((yield* state).blocks).toEqual(s.blocks)
  }).pipe(Effect.provide(LocalChain))))

  test("faucet, local impersonation, transfers, mining and time travel", () => Effect.runPromise(Effect.gen(function* () {
    const { state, run } = yield* makeStudio
    const s = yield* state
    const alias: Address = "0x1111111111111111111111111111111111111111"
    yield* run({ _tag: "Fund", to: alias })
    expect(yield* getBalance(alias)).toBe(10n ** 18n)
    const { address, balance } = s.accounts[2]
    yield* run({ _tag: "Transfer", from: alias, to: address, value: "0.1" })
    expect(yield* getBalance(address)).toBe(BigInt(balance) + 10n ** 17n)
    yield* run({ _tag: "Mine" })
    const prior = (yield* state).blocks[0]
    yield* run({ _tag: "Advance", seconds: 3600 })
    const now = (yield* state).blocks[0]
    expect(now.height).toBe(s.blocks[0].height + 3)
    expect(now.timestamp).toBe(prior.timestamp + 3600)
    yield* run({ _tag: "Advance", seconds: 1 })
    expect((yield* state).blocks[0].timestamp).toBe(now.timestamp + 1)
  }).pipe(Effect.provide(LocalChain))))

  test("concurrent writes are serialized on a single node", () => Effect.runPromise(Effect.gen(function* () {
    const { state, run } = yield* makeStudio
    const s = yield* state
    yield* Effect.forEach([1,2,3,4], x => run(call(s, "PixelBoard", "paint", [String(x),"0","6"], "write")), { concurrency: "unbounded" })
    const result = yield* state
    expect(result.pixels.slice(1,5)).toEqual([6,6,6,6])
    expect(result.edits).toBe(4)
  }).pipe(Effect.provide(LocalChain))))
})

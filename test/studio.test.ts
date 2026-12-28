import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { getBlockNumber, getBalance, type Address } from "@tevm/effect"
import { orderedLogs } from "../src/simulation.ts"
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
    expect(sim).toMatchObject({ block: before.blocks[0].height, trace: { type: "CALL" }, simulation: {
      method: "PixelBoard.paint", events: [{ eventName: "Painted", emitter: "PixelBoard", args: { color: 7n } }]
    } })
    if (!("simulation" in sim)) throw Error("Missing simulation")
    expect(sim.simulation.changes.find(c => c.labels?.includes("edits"))).toMatchObject({
      before: "0x0", after: "0x" + "1".padStart(64, "0")
    })
    expect(BigInt(sim.simulation.fee)).toBeGreaterThan(0n)
    expect((yield* studio.state).pixels).toEqual(before.pixels)
    expect(Number(yield* getBlockNumber())).toBe(before.blocks[0].height)
    yield* studio.run({ _tag: "Snapshot" })
    yield* studio.run({ ...paint, mode: "write" })
    const after = yield* studio.state
    expect(after.edits).toBe(1)
    expect(after.pixels[0]).toBe(7)
    const erase = yield* studio.run({ ...paint, args: ["0","0","0"] })
    if (!("simulation" in erase)) throw Error("Missing simulation")
    expect(erase.simulation.changes.some(change => change.slot && change.after === "0x0")).toBe(true)
    expect((yield* studio.state).pixels[0]).toBe(7)
    const tx = after.transactions.items[0]
    expect(after.logs.PixelBoard.items[0]).toMatchObject({ eventName: "Painted", args: { x: 0n, y: 0n, color: 7n, artist: paint.from } })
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
    const logs = after.logs.PixelBoard.items.slice().reverse()
    expect(logs.length).toBe(3)
    expect(logs[2]).toMatchObject({ eventName: "Painted", args: { x: 27n, y: 15n, color: 12n } })
  }).pipe(Effect.provide(LocalChain))))

  test("payable write preserves exact wei and returns dynamic strings", () => Effect.runPromise(Effect.gen(function* () {
    const { state, run } = yield* makeStudio
    const s = yield* state
    const sign = call(s, "Guestbook", "sign", ["hello ∆"], "write", "0.010000000000000001")
    const block = s.blocks[0].height + 1
    const sim = yield* run({ ...sign, mode: "simulate" })
    if (!("simulation" in sim)) throw Error("Missing simulation")
    const change = sim.simulation.changes.find(c => !c.slot && c.name === "Guestbook")!
    expect(BigInt(change.after) - BigInt(change.before)).toBe(10000000000000001n)
    expect(sim.simulation.events).toMatchObject([{ eventName: "Signed", args: { message: "hello ∆" } }])
    expect((yield* state).revision).toBe(s.revision)
    expect(yield* run(sign)).toMatchObject({ block })
    expect(yield* run(call(s, "Guestbook", "message", []))).toEqual({ result: "hello ∆", block })
    expect(yield* run(call(s, "Guestbook", "contributions", [sign.from]))).toEqual({ result: 10000000000000001n, block })
    expect((yield* state).transactions.items[0].eventName).toBe("Signed")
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

  test("a quote reserves max gas and checks alias balances without leaking them to other clients", () => Effect.runPromise(Effect.gen(function* () {
    const { state, stateFor, run } = yield* makeStudio
    const s = yield* state
    const alias: Address = "0x2222222222222222222222222222222222222222"
    const payment = { from: alias, to: s.accounts[3].address }
    yield* run({ _tag: "Fund", to: alias })
    const wallet = yield* stateFor(alias)
    expect(wallet.accounts.at(-1)).toMatchObject({ address: alias, checksum: alias, alias: true, balance: "1000000000000000000" })
    expect((yield* state).accounts).toHaveLength(s.accounts.length)
    const preview = yield* run({ _tag: "Quote", ...payment, value: "max" })
    const { value, fee } = (preview as { result: { value: bigint, fee: bigint } }).result
    expect(fee + value).toBe(10n ** 18n)
    expect(fee).toBeGreaterThan(0n)
    expect((yield* state).revision).toBe(wallet.revision)
    const send = { _tag: "Transfer", ...payment, value: "0." + String(value).padStart(18, "0") }
    const stale = yield* Effect.flip(run({ ...send, feeCap: "0" }))
    expect(stale.message).toContain("Gas price")
    expect(yield* getBalance(alias)).toBe(10n ** 18n)
    yield* run({ ...send, feeCap: String(fee) })
    expect(yield* getBalance(alias)).toBe(0n)
    expect(yield* getBalance(payment.to)).toBe(BigInt(s.accounts[3].balance) + value)
    const empty = yield* Effect.flip(run({ _tag: "Quote", ...payment, value: "max" }))
    expect(empty.message).toContain("faucet")
  }).pipe(Effect.provide(LocalChain))))

  test("page through transactions and events across empty blocks and discard an old fork", () => Effect.runPromise(Effect.gen(function* () {
    const { state, run } = yield* makeStudio
    const s = yield* state
    const stroke = (n: number) => call(s, "PixelBoard", "paintBatch", [
      JSON.stringify(Array.from({ length: n }, (_, i) => i)),
      JSON.stringify(Array.from({ length: n }, (_, i) => i % 16))
    ], "write")
    yield* run(stroke(25))
    yield* run({ _tag: "Snapshot" })
    for (let i = 0; i < 14; i++) yield* run(call(s, "Guestbook", "sign", [String(i)], "write"))
    for (let i = 0; i < 35; i++) yield* run({ _tag: "Mine" })
    const latest = yield* state
    expect(latest.blocks.every(b => b.transactionCount === 0)).toBe(true)
    expect(latest.transactions.total).toBe(s.transactions.total + 15)
    expect(latest.transactions.items).toHaveLength(12)
    expect(latest.logs.PixelBoard.total).toBe(25)
    const history = (list: string, cursor: string, epoch = latest.epoch) =>
      ({ _tag: "History", list, cursor, epoch, contract: "PixelBoard" })
    const address = s.contracts.find(c => c.name === "Guestbook")!.address
    const calls = { ...history("transactions", ""), address, kind: "Call" }
    const filtered = yield* run(calls)
    const cursor = (filtered as { result: { page: { next: string } } }).result.page.next
    expect(typeof cursor).toBe("string")
    expect(filtered).toMatchObject({ result: { page: { total: 14 } } })
    const older = yield* run({ ...calls, cursor })
    expect(older).toMatchObject({ result: { page: { items: [
      { contract: "Guestbook", timestamp: expect.any(Number) }, { contract: "Guestbook" }
    ], next: null } } })
    expect(yield* run({ ...calls, kind: "Deploy" })).toMatchObject({ result: { page: { total: 1 } } })
    expect(yield* run({ ...calls, kind: "Transfer" })).toMatchObject({ result: { page: { total: 0 } } })
    yield* Effect.flip(run({ ...calls, address: "0x123" }))
    yield* Effect.flip(run({ ...calls, kind: "Destruct" }))
    const logs = latest.logs.PixelBoard
    const paint = { ...history("events", ""), event: "Painted" }
    expect(yield* run(paint)).toMatchObject({ result: { page: logs } })
    const indexed = { ...paint, field: "artist", match: s.accounts[1].checksum }
    expect(yield* run(indexed)).toMatchObject({ result: { page: logs } })
    expect(yield* run({ ...indexed, match: s.accounts[0].address })).toMatchObject({ result: { page: { total: 0 } } })
    for (const bad of [{ field: "color" }, { match: "0x123" }, { field: undefined }, { match: undefined }]) {
      yield* Effect.flip(run({ ...indexed, ...bad }))
    }
    const feed = { ...indexed, _tag: "Feed", offset: 24 }
    for (const bad of [{ offset: -1 }, { offset: 26 }, { through: 23 }, { through: 26 }]) {
      yield* Effect.flip(run({ ...feed, ...bad }))
    }
    expect(yield* run(feed)).toMatchObject({ result: { reset: false, offset: 25, items: [{ index: 24 }] } })
    expect(yield* run({ ...paint, event: "Restored" })).toMatchObject({ result: { page: { total: 0 } } })
    const page2 = yield* run(history("events", logs.next!))
    expect(page2).toMatchObject({ result: { page: { items: Array.from({ length: 12 }, (_, i) => ({ index: 12 - i })) } } })
    expect(yield* run(history("blocks", latest.nextBlock!))).toMatchObject({ result: { list: "blocks" } })
    expect((yield* state).revision).toBe(latest.revision)
    const earlier = history("transactions", latest.transactions.next!)
    const end = s.blocks[0].height + 3
    const items = Array.from({ length: Math.min(12, end) }, (_, i) => ({ block: end - i }))
    const old = yield* run(earlier)
    expect(old).toMatchObject({ result: { page: { items, next: end > 12 ? expect.any(String) : null } } })
    yield* run(stroke(1))
    expect(yield* run(earlier)).toMatchObject({ result: { page: { items } } })
    expect(yield* run({ ...feed, through: 25 })).toMatchObject({ result: { through: 25, items: [{ index: 24 }] } })
    expect(yield* run({ ...feed, offset: 25 })).toMatchObject({ result: { through: 26, items: [{ index: 0 }] } })
    yield* Effect.flip(run(history("transactions", "0.invalid")))
    yield* run({ _tag: "Revert" })
    yield* run(stroke(1))
    const restored = yield* state
    expect(restored.transactions.total).toBe(s.transactions.total + 2)
    expect(restored.logs.Guestbook.total).toBe(0)
    expect(restored.logs.PixelBoard.total).toBe(26)
    expect(yield* run({ ...feed, through: 25 })).toMatchObject({ result: { reset: true, through: 26, offset: 26 } })
    expect(yield* run({ ...feed, event: "Signed", contract: "Guestbook", field: "author" }))
      .toMatchObject({ result: { reset: true, through: 0, items: [] } })
    expect(restored.transactions.items[0].contract).toBe("PixelBoard")
    expect(yield* run({ ...calls, epoch: restored.epoch })).toMatchObject({ result: { page: { total: 0 } } })
    expect(yield* run({ ...paint, epoch: restored.epoch })).toMatchObject({ result: { page: { total: 26 } } })
    const own = s.accounts[0].address
    yield* run({ _tag: "Transfer", from: own, to: own, value: "0.01" })
    expect(yield* run({ ...calls, epoch: restored.epoch, address: own, kind: "Transfer" }))
      .toMatchObject({ result: { page: { total: 1 } } })
    expect((yield* Effect.flip(run(earlier))).message).toContain("Snapshot restored")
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

test("nested simulation logs retain execution order and omit reverted calls", () => {
  const log = (data: `0x${string}`, position: `0x${string}`) =>
    ({ address: "0x00" as const, data, position, topics: [] })
  const frame = {
    logs: [log("0x01", "0x0"), log("0x03", "0x1"), log("0x04", "0x2")],
    calls: [{ logs: [log("0x02", "0x0")] }, { error: "reverted", logs: [log("0xff", "0x0")] }]
  }
  expect(orderedLogs(frame).map(l => l.data)).toEqual(["0x01", "0x02", "0x03", "0x04"])
})

test("storage pages cross empty slots, follow mappings and reject a discarded branch at the same height", () =>
  Effect.runPromise(Effect.gen(function* () {
    const app = yield* makeStudio
    const state = yield* app.state
    const board = app.contracts.find(c => c.name === "PixelBoard")!
    const guest = app.contracts.find(c => c.name === "Guestbook")!
    const request = { _tag: "Storage", address: board.address, slot: "0x0", key: "", epoch: state.epoch, layout: "direct" }
    const page = (args = {}) => app.run({ ...request, ...args }).pipe(Effect.map(out => {
      if (!("result" in out) || typeof out.result !== "object" || !out.result || !("words" in out.result)) throw Error("No storage page")
      return out.result as import("../src/storage.ts").StoragePage
    }))
    const before = yield* page()
    expect(before.words).toHaveLength(8)
    expect(BigInt(before.words[0].value)).toBe(0n)
    expect(BigInt(before.words[1].value)).toBe(897n)
    expect(before.next).toBe("8")
    const last = yield* page({ slot: "0x" + "ff".repeat(32) })
    expect(last.words).toHaveLength(1)
    expect(last.next).toBeUndefined()
    for (const slot of ["-1", "1.5", "0x", String(1n << 256n)]) {
      expect((yield* Effect.flip(page({ slot }))).message).toContain("Enter a slot")
    }
    const pixels = yield* page({ layout: "dynamic", slot: "1" })
    expect(pixels.words[0].value.slice(2)).toBe(state.pixels.slice(0,32).map(n => n.toString(16).padStart(2,"0")).join(""))
    expect(yield* app.revision).toBe(state.revision)
    const sign = call(state, "Guestbook", "sign", ["Storage"], "write", "0.000000000000000007")
    const mapping = { layout: "address", address: guest.address, slot: "1", key: sign.from }
    yield* app.run({ _tag: "Snapshot" })
    yield* app.run(sign)
    const saved = yield* page(mapping)
    expect(BigInt(saved.words[0].value)).toBe(7n)
    expect(BigInt((yield* page({ slot: saved.start, address: guest.address })).words[0].value)).toBe(7n)
    yield* app.run({ _tag: "Revert" })
    yield* app.run({ _tag: "Mine" })
    expect((yield* Effect.flip(page(mapping))).message).toContain("Snapshot restored")
    const current = yield* page({ ...mapping, epoch: (yield* app.state).epoch })
    expect(current.block).toBe(saved.block)
    expect(BigInt(current.words[0].value)).toBe(0n)
  }).pipe(Effect.provide(LocalChain))))

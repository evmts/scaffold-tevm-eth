import { expect, test } from "bun:test"
import { Effect } from "effect"
import { makeProject } from "../src/client.ts"
import { demo } from "../src/demo.ts"
import { LocalChain } from "../src/stack.ts"

test("the standalone Effect script simulates and pays exactly one wei", async () => {
  const result = await Effect.runPromise(demo.pipe(Effect.provide(LocalChain)))
  expect(result).toMatchObject({ event: "Signed", tipWei: "1", message: "Hello from a Tevm script" })
  expect(result.hash).toMatch(/^0x[0-9a-f]{64}$/)
  expect(BigInt(result.gasEstimate)).toBeGreaterThan(0n)
})

test("a typed client shares the studio chain, validation and snapshot lifecycle", () =>
  Effect.runPromise(Effect.gen(function* () {
    const app = yield* makeProject
    const from = app.accounts[2]
    const board = app.contract("PixelBoard", from)
    const before: Uint8Array = yield* board.read("board")
    const preview = yield* board.simulate("paintBatch", [[0,1], [7n,5n]])
    expect(preview.simulation.events).toHaveLength(2)
    expect(preview.result).toBeUndefined()
    const initial: bigint = yield* board.read("edits")
    expect(initial).toBe(0n)
    yield* app.run({ _tag: "Snapshot" })
    const receipt = yield* board.write("paintBatch(uint16[],uint8[])", [[0,1], [7,5]])
    const color: bigint = yield* board.read("pixel", [0,0])
    expect(color).toBe(7n)
    const state = yield* app.state
    expect(state.transactions.items[0]).toMatchObject({ ...receipt, from, to: board.address })
    expect(state.logs.PixelBoard.total).toBe(2)
    yield* app.run({ _tag: "Revert" })
    expect(yield* board.read("board")).toEqual(before)
    expect((yield* Effect.flip(board.write("paint", [0,0,256]))).message).toContain("uint8")
    expect((yield* Effect.flip(board.write("paintBatch", [[Number.MAX_SAFE_INTEGER + 1], [0]]))).message).toContain("bigint")
    const book = app.contract("Guestbook")
    expect((yield* Effect.flip(book.write("sign", ["invalid"], { value: -1n }))).message).toContain("wei")
    expect(yield* board.read("edits")).toBe(initial)
  }).pipe(Effect.provide(LocalChain))))

test("a rejected batch preserves the last receipt and leaves the next paint independent", () =>
  Effect.runPromise(Effect.gen(function* () {
    const app = yield* makeProject
    const board = app.contract("PixelBoard", app.accounts[1])
    const first = yield* board.write("paintBatch", [[1,29], [4,5]])
    yield* app.run({ _tag: "Snapshot" })
    const before = yield* app.state
    const inspect = app.run({ _tag: "Inspect", query: first.hash })
    const receipt = yield* inspect

    // The final color is invalid after two provisional updates and events.
    const error = yield* Effect.flip(board.write("paintBatch", [[1,447,29], [11,9,16]]))
    expect(error.message).toContain("Unknown color")
    const after = yield* app.state
    expect(after.pixels).toEqual(before.pixels)
    expect(after.edits).toBe(before.edits)
    expect(after.blocks).toEqual(before.blocks)
    expect(after.transactions).toEqual(before.transactions)
    expect(after.logs.PixelBoard).toEqual(before.logs.PixelBoard)
    expect(yield* inspect).toEqual(receipt)

    const next = yield* board.write("paint", [7,3,13])
    const later = yield* app.state
    const expected = before.pixels.slice()
    expected[3 * before.width + 7] = 13
    expect(later.pixels).toEqual(expected)
    expect(later.edits).toBe(before.edits + 1)
    expect(later.transactions.total).toBe(before.transactions.total + 1)
    expect(later.logs.PixelBoard.total).toBe(before.logs.PixelBoard.total + 1)
    expect(later.logs.PixelBoard.items[0]).toMatchObject({ hash: next.hash, args: { x: 7n, y: 3n, color: 13n } })
    expect(next.block).toBe(first.block + 1)
  }).pipe(Effect.provide(LocalChain))))

// These examples are checked by tsc and never run.
function checkTypes(app: Effect.Success<typeof makeProject>) {
  const board = app.contract("PixelBoard")
  // @ts-expect-error unknown contract
  app.contract("missing-contract")
  // @ts-expect-error reads cannot send transactions
  board.write("width")
  // @ts-expect-error writes cannot be invoked as reads
  board.read("paint", [1,2,3])
  // @ts-expect-error required ABI arguments
  board.read("pixel")
  // @ts-expect-error wrong array element type
  board.simulate("paintBatch", [[1], ["2"]])
  // @ts-expect-error nonpayable methods take no ETH
  board.write("paint", [1,2,3], { value: 1n })
  // @ts-expect-error integer precision for payments is mandatory
  app.contract("Guestbook").write("sign", ["Hi"], { value: 0.1 })
}

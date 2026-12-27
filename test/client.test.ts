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

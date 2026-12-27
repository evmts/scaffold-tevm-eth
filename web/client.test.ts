import { expect, test } from "bun:test"
import { Effect } from "effect"
import { artifacts } from "../src/generated.ts"
import { checksum, decodeInput } from "./client.ts"
import { Editor } from "./editor.ts"
import { esc, balance } from "./views.ts"

test("Voltaire Effect produces the EIP-55 address displayed by the wallet", async () => {
  const address = await Effect.runPromise(checksum("0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266"))
  expect(address).toBe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266")
  expect(await Effect.runPromise(Effect.isFailure(checksum("bad address")))).toBe(true)
})

test("escape contract output and format balances without floating point", () => {
  expect(esc('<b title="&">')).toBe("&lt;b title=&quot;&amp;&quot;&gt;")
  expect(balance("1000000000000000000000")).toBe("1,000 ETH")
})

test("decode mined paint calldata with Voltaire Effect", async () => {
  const result = await Effect.runPromise(decodeInput(artifacts.PixelBoard.abi,
    "0x3807467f000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000030000000000000000000000000000000000000000000000000000000000000001"))
  expect(result).toEqual({ method: "paint", params: [2n, 3n, 1n] })
})

test("interpolate a stroke, overwrite one cell, then undo and redo by stroke", () => {
  const e = new Editor()
  e.begin(0, 0, 2, 28)
  e.extend(3, 3, 28)
  e.finish()
  expect([...e.cells.keys()]).toEqual([0,29,58,87])
  e.begin(2, 2, 0, 28)
  e.finish()
  expect(e.transaction(0, 0, 5, 28)).toEqual({ method: "paintBatch", args: ["[0,29,58,87]", "[2,2,0,2]"] })
  e.undo()
  expect(e.cells.get(58)).toBe(2)
  e.redo()
  expect(e.cells.get(58)).toBe(0)
  e.clear()
  expect(e.cells.size).toBe(0)
  e.undo()
  expect(e.cells.size).toBe(4)
  e.reset()
  expect(e.canUndo || e.canRedo).toBe(false)
})

test("cancellation discards just the current stroke and retains single-cell coordinates", () => {
  const e = new Editor()
  expect(e.transaction(1, 2, 3, 28).args).toEqual(["1","2","3"])
  e.begin(27, 15, 0, 28)
  e.finish()
  e.begin(0, 0, 3, 28)
  e.finish(true)
  expect(e.transaction(0, 0, 3, 28)).toEqual({ method: "paint", args: ["27","15","0"] })
  e.undo()
  expect(e.cells.size).toBe(0)
  e.begin(3, 4, 1, 28)
  e.finish()
  expect(e.canRedo).toBe(false)
})

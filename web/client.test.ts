import { expect, test } from "bun:test"
import { Effect } from "effect"
import { artifacts } from "../src/generated.ts"
import { checksum, decodeInput } from "./client.ts"
import { choices } from "./commands.ts"
import { methodIndex, signature } from "../src/signature.ts"
import { units } from "../src/units.ts"
import { convert } from "./wallet.ts"
import { historyFilter } from "./history.ts"
import { Editor } from "./editor.ts"
import { esc, balance, filterSelect, utc } from "./views.ts"

test("Voltaire Effect produces the EIP-55 address displayed by the wallet", async () => {
  const address = await Effect.runPromise(checksum("0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266"))
  expect(address).toBe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266")
  expect(await Effect.runPromise(Effect.isFailure(checksum("bad address")))).toBe(true)
  expect(await Effect.runPromise(Effect.isFailure(checksum("0xF39Fd6e51aad88F6F4ce6aB8827279cffFb92266")))).toBe(true)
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

test("compiler selectors, nested tuple signatures and overload selection agree", () => {
  const { abi, selectors, notices } = artifacts.PixelBoard
  expect(selectors["paint(uint8,uint8,uint8)"]).toBe("0x3807467f")
  expect(notices["paint(uint8,uint8,uint8)"]).toContain("palette")
  expect(methodIndex(abi, "paint")).toBe(methodIndex(abi, "paint(uint8,uint8,uint8)"))
  const paint = abi.find(item => item.type === "function" && item.name === "paint")!
  const alternate = { ...paint, inputs: [{ name: "count", type: "uint256" }] } as const
  expect(() => methodIndex([paint, alternate], "paint")).toThrow("full Solidity signature")
  expect(methodIndex([paint, alternate], "paint(uint256)")).toBe(1)
  expect(signature({ name: "mix", inputs: [{ name: "entries", type: "tuple[]", components: [
    { name: "a", type: "address" }, { name: "p", type: "tuple[2]", components: [{ name: "x", type: "bytes" }] }
  ] }] })).toBe("mix((address,(bytes)[2])[])")
})

test("show exact transaction values and gas prices without rounding", () => {
  expect(units("0x1")).toBe("0.000000000000000001")
  expect(units("0x77359400", 9)).toBe("2")
  expect(units("0")).toBe("0")
  expect(units(10000000000000000000001n)).toBe("10000.000000000000000001")
})

test("ETH and wei round-trip exactly, and dust never looks empty", () => {
  const amount = "999999.123456789012345678"
  expect(convert(convert(amount, "ETH"), "wei")).toBe(amount)
  expect(convert("1", "wei")).toBe("0.000000000000000001")
  expect(convert("1.0", "ETH")).toBe("1000000000000000000")
  expect(balance("1")).toBe("1 wei")
  for (const input of ["-1","1.1","1e6","hello"]) expect(() => convert(input, "wei")).toThrow()
  expect(() => convert("1.0000000000000000001", "ETH")).toThrow()
})

test("quick search recognizes typed selectors, complete hashes and exact addresses", () => {
  const address = "0x1111111111111111111111111111111111111111" as const
  const hash = "0x" + "ab".repeat(32) as `0x${string}`
  const data = { contracts: [{ ...artifacts.PixelBoard, name: "PixelBoard" as const, address, hash }] }
  expect(choices(data, "#0")[0].destination).toEqual({ query: "0" })
  expect(choices(data, "  " + hash + " ")[0].destination).toEqual({ query: hash })
  expect(choices(data, address)[0].destination).toEqual({ query: address })
  expect(choices(data, "0x3807467F")[0].destination).toEqual({ route: "code/PixelBoard/write/0x3807467f" })
  expect(choices(data, "board write paintbatch")[0].title).toContain("paintBatch")
  expect(choices(data, "paint")[0].title).toBe("PixelBoard.paint(uint8,uint8,uint8)")
  expect(choices(data, "<input>")).toEqual([])
})

test("history routes separate actions, events and inspected accounts", () => {
  const address = "0x" + "11".repeat(20)
  expect(historyFilter("#search?kind=Deploy&address=" + address)).toEqual({
    list: "transactions", contract: "", address, kind: "Deploy"
  })
  expect(historyFilter("#search/" + address)).toBeUndefined()
  expect(historyFilter("#code/PixelBoard/events?event=Painted")).toEqual({
    list: "events", contract: "PixelBoard", event: "Painted"
  })
  expect(filterSelect("event", "All events", new Map(), "<input>")).not.toContain("<input>")
  expect(utc(0)).toContain("1970-01-01 00:00:00 UTC")
})

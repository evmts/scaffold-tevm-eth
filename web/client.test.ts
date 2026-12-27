import { expect, test } from "bun:test"
import { Effect } from "effect"
import { artifacts } from "../src/generated.ts"
import { checksum, decodeInput } from "./client.ts"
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

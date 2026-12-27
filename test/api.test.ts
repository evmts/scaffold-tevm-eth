import { expect, test } from "bun:test"
import { Effect } from "effect"
import { serve } from "../src/server.ts"
import { LocalChain } from "../src/stack.ts"
import { ether, account } from "../src/inputs.ts"

test("loopback API, read-only JSON-RPC, origin and schema boundaries", () =>
  Effect.runPromise(Effect.gen(function* () {
    const { server } = yield* serve(0)
    yield* Effect.promise(async () => {
      const send = (path: string, data: unknown, headers: Record<string, string> = {}) =>
        fetch(new URL(path, server.url), {
          method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data)
        })
      const rpc = (method: string) => send("/rpc", { jsonrpc: "2.0", id: 1, method, params: [] })
      expect(await (await rpc("eth_chainId")).json()).toMatchObject({ result: "0x384" })
      expect(await (await rpc("zevm_mine")).json()).toMatchObject({ error: { code: -32601 } })
      expect((await send("/api", { _tag: "Mine" }, { origin: "https://example.com" })).status).toBe(403)
      expect((await send("/api", {}, { "content-type": "text/plain" })).status).toBe(415)
      expect((await send("/api", { _tag: "Advance", seconds: "oops" })).status).toBe(400)
      expect((await send("/api", { _tag: "Mine" })).status).toBe(200)
      const state = await (await fetch(new URL("/api/state", server.url))).json() as { blocks: { height: number }[] }
      expect(state.blocks[0].height).toBe(3)
    })
  }).pipe(Effect.scoped, Effect.provide(LocalChain))))

test("exact decimal units and address checks", () => {
  expect(ether("0.000000000000000001")).toBe(1n)
  for (const bad of ["1.0000000000000000001", "-1", "1e18", ".", "0x01", "1.0.1"]) {
    expect(() => ether(bad)).toThrow()
  }
  expect(() => account("0x123")).toThrow()
  expect(() => account("0xF39Fd6e51aad88F6F4ce6aB8827279cffFb92266")).toThrow()
})

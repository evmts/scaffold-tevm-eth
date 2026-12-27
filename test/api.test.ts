import { expect, test } from "bun:test"
import { Effect } from "effect"
import { application } from "../src/server.ts"
import { exercise } from "./http.ts"
import { LocalChain } from "../src/stack.ts"
import { ether, account } from "../src/inputs.ts"

test("HTTP commands, read-only JSON-RPC, origin and schema boundaries without a network", () =>
  Effect.runPromise(Effect.gen(function* () {
    const { fetch, refresh } = yield* application
    yield* Effect.promise(() => exercise(new URL("http://127.0.0.1:5173"), fetch, refresh))
  }).pipe(Effect.scoped, Effect.provide(LocalChain))))

test("build diagnostics clear independently and keep a working session", () =>
  Effect.runPromise(Effect.gen(function* () {
    const { fetch, report } = yield* application
    yield* Effect.promise(async () => {
      const version = async () => await (await fetch(new Request("http://127.0.0.1/api/version"))).json() as {
        session: string, issues: { source: string, message: string }[]
      }
      const before = await version()
      report("Solidity", "Parser error")
      report("Browser", "x".repeat(20_000))
      expect((await version()).issues[1].message).toHaveLength(4096)
      report("Browser")
      expect(await version()).toMatchObject({ session: before.session, issues: [{ source: "Solidity", message: "Parser error" }] })
      report("Solidity")
      expect(await version()).toEqual(before)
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

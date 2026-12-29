import { expect, test } from "bun:test"
import { Effect } from "effect"
import { serve, type RequestSummary } from "../src/server.ts"
import { LocalChain } from "../src/stack.ts"
import { exercise } from "./http.ts"

test("exercise the same API through a real loopback socket", () =>
  Effect.runPromise(Effect.gen(function* () {
    const { server, refresh } = yield* serve(0)
    yield* Effect.promise(() => exercise(server.url, req => fetch(req), refresh))
  }).pipe(Effect.scoped, Effect.provide(LocalChain))))

test("a mixed RPC batch emits one HTTP event that matches the response header", () =>
  Effect.runPromise(Effect.gen(function* () {
    const events: RequestSummary[] = []
    const { server } = yield* serve(0, undefined, undefined, event => { events.push(event) })
    yield* Effect.promise(async () => {
      const response = await fetch(new URL("/rpc", server.url), {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify([
          { jsonrpc: "2.0", method: "eth_chainId", id: 1 },
          { jsonrpc: "2.0", method: "zevm_mine", id: 2 },
          { jsonrpc: "2.0", method: "eth_chainId" }
        ])
      })
      expect(await response.json()).toMatchObject([{ result: "0x384" }, { error: { code: -32601 } }])
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({
        requestId: response.headers.get("x-request-id"), route: "/rpc", status: 200,
        rpcReplies: 2, rpcErrors: 1, outcome: "rpc_error"
      })
    })
  }).pipe(Effect.scoped, Effect.provide(LocalChain))))

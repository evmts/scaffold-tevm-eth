import { test } from "bun:test"
import { Effect } from "effect"
import { serve } from "../src/server.ts"
import { LocalChain } from "../src/stack.ts"
import { exercise } from "./http.ts"

test("exercise the same API through a real loopback socket", () =>
  Effect.runPromise(Effect.gen(function* () {
    const { server, refresh } = yield* serve(0)
    yield* Effect.promise(() => exercise(server.url, req => fetch(req), refresh))
  }).pipe(Effect.scoped, Effect.provide(LocalChain))))

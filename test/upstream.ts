import { Effect } from "effect"

// ZEVM reads its upstream synchronously, so an upstream needs its own process.
// This one is another copy of the starter, posing as chain 1. No test here contacts a public RPC.
const source = `
import { Effect } from "effect"
import { serve } from "./src/server.ts"
import { chain } from "./src/stack.ts"
await Effect.runPromise(Effect.gen(function* () {
  const { server } = yield* serve(0)
  console.log(server.url.href)
  yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(chain(undefined, 1))))`

export async function startUpstream() {
  const child = Bun.spawn([process.execPath, "-e", source], { stdout: "pipe", stderr: "inherit", stdin: "ignore" })
  let base = ""
  for await (const chunk of child.stdout) {
    base = new TextDecoder().decode(chunk).trim()
    break
  }
  if (!base) throw Error("The upstream node did not start")
  const send = async (command: unknown) => (await fetch(base + "api", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(command)
  })).json()
  const state = async () => (await fetch(base + "api/state")).json()
  const stop = async () => { child.kill(); await child.exited }
  return { base, send, state, stop }
}

export const upstream = Effect.acquireRelease(
  Effect.promise(startUpstream), node => Effect.promise(node.stop))

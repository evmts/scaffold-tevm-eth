import { Effect } from "effect"
import { makeProject } from "./client.ts"
import { LocalChain } from "./stack.ts"

export const demo = Effect.gen(function* () {
  const app = yield* makeProject
  const sender = app.accounts[1]
  const guestbook = app.contract("Guestbook", sender)
  const note = ["Hello from a Tevm script"] as const
  const tip = { value: 1n }
  const preview = yield* guestbook.simulate("sign", note, tip)
  const receipt = yield* guestbook.write("sign", note, tip)
  const message = yield* guestbook.read("message")
  const paid = yield* guestbook.read("contributions", [sender])
  return {
    address: guestbook.address, sender, message, tipWei: String(paid),
    gasEstimate: String(preview.gas), ...receipt,
    event: (yield* app.state).logs.Guestbook.items[0].eventName
  }
})

if (import.meta.main) await Effect.runPromise(demo.pipe(
  Effect.provide(LocalChain),
  Effect.tap(result => Effect.sync(() => console.log(JSON.stringify(result, null, 2))))
))

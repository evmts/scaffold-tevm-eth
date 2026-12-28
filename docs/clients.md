# Call contracts from Effect

Both clients infer their types from the compiled ABI. Use the native client for scripts and tests, and the browser client in your app.

## Run a native script

Run `bun run demo` to deploy into a fresh in-memory ZEVM, simulate a guestbook entry, send one wei and read back the message. The command prints JSON with the sender, transaction hash, confirmed block, gas estimate, gas used and decoded event. It requires no running server or wallet keys. The browser's local session stays separate.

Use [src/demo.ts](../src/demo.ts) as a starting point or save a file alongside it.

```ts
import { Effect } from "effect"
import { makeProject } from "./client.ts"
import { LocalChain } from "./stack.ts"

const program = Effect.gen(function* () {
  const app = yield* makeProject
  const board = app.contract("PixelBoard", app.accounts[1])
  const preview = yield* board.simulate("paint", [0, 0, 7])
  const receipt = yield* board.write("paint", [0, 0, 7])
  const color = yield* board.read("pixel", [0, 0])
  return { estimate: preview.gas, hash: receipt.hash, color }
})

console.log(await Effect.runPromise(program.pipe(Effect.provide(LocalChain))))
```

The generated ABI determines available methods, arguments, payable options and results. Use the full Solidity signature for overloads. The native client accepts safe integer numbers or `bigint`, addresses and byte strings as 0x hex, and arrays or structs as positional arrays. Integer reads return `bigint`, bytes return `Uint8Array`. Multiple results keep ABI order. For a payable method, pass `{ value: 1n }` **in wei** after the argument array.

For integration tests, keep one project per chain. You can also wrap an existing studio with `project(studio)` from [src/client.ts](../src/client.ts). Calls go through the same queue, validation, snapshots and simulation as browser commands. [The native tests](../test/client.test.ts) show a multi-cell update and rollback.

## Write a browser app

In **Debug contracts**, fill in the arguments and choose **Effect TS** on any method. The generated handler uses the full Solidity signature, the current sender, exact typed arguments and bigint wei. Run the read or simulation in the dialog. Copy the code into a local web entry point with `<button id="run">Run</button><pre id="output"></pre>`. The browser runs the call through the SDK without evaluating the generated source.

Both clients infer method names, argument counts, tuples, fixed array lengths and results from the compiled ABI. Pass integers as safe numbers or bigints, byte strings as hex and tuples positionally. Only payable methods accept a final `{ value: 1n }` option in wei. The browser receives integers as decimal strings and bytes as hex over HTTP. The native client returns bigints and byte arrays. For a dynamically discovered method or raw form strings, use `methodCall` instead.

For a local app that sends a transaction on click, add `<button id="paint">Paint</button><pre id="result"></pre>` to the page and use [the browser client](../web/client.ts) from the web workspace.

```ts
import { Effect } from "effect"
import { contract, state } from "./client.ts"

const paint = Effect.gen(function* () {
  const session = yield* state
  const board = contract(session, "PixelBoard", session.accounts[0].address)
  const args = [0, 0, 7] as const
  const preview = yield* board.simulate("paint", args)
  const receipt = yield* board.write("paint", args)
  const pixel = yield* board.read("pixel", [0, 0])
  return { gas: preview.gas, hash: receipt.hash, color: pixel.result }
})

const button = document.querySelector<HTMLButtonElement>("#paint")!
const output = document.querySelector<HTMLElement>("#result")!
button.onclick = () => {
  button.disabled = true
  Effect.runFork(paint.pipe(
    Effect.tap(result => Effect.sync(() => { output.textContent = JSON.stringify(result) })),
    Effect.catchAllCause(error => Effect.sync(() => { output.textContent = String(error) })),
    Effect.ensuring(Effect.sync(() => { button.disabled = false }))
  ))
}
```

An overloaded method needs its full canonical signature, as in `board.write("paint(uint8,uint8,uint8)", args)`. A fresh state read provides the new event list.

## Follow events

Use [the browser feed](../web/feed.ts) from an Effect in your web app. This example rebuilds its list on initial subscription or restore, then appends new logs in order. It reads at most 64 events per request and checks once a second when caught up.

```ts
import { Effect, Fiber, Stream } from "effect"
import { state } from "./client.ts"
import { events } from "./feed.ts"

const follow = Effect.gen(function* () {
  const session = yield* state
  const signed = events(session, "Guestbook", "Signed", {
    field: "author", match: session.accounts[0].address
  })
  const log = document.querySelector("ol")!
  yield* signed.stream.pipe(Stream.runForEach(page => Effect.sync(() => {
    if (page.reset) log.replaceChildren()
    for (const item of page.items) {
      const row = document.createElement("li")
      row.textContent = "#" + item.block + " " + item.args.message + " · " + item.args.tip + " wei"
      log.append(row)
    }
  })))
})

const subscription = Effect.runFork(follow)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(subscription)), { once: true })
```

The snippet expects an `<ol></ol>`. In a component, interrupt the subscription on unmount. A server restart changes the session and ends the stream. Read a fresh session to start over. For a one-time list use `yield* signed.history`. The generated types check the contract, event, indexed field and decoded arguments. For dynamic contracts use `watchEvents(session, filter)` or `eventHistory(session, filter)` from the same module.

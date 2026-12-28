import { expect, test } from "bun:test"
import { Effect } from "effect"
import { readFileSync } from "node:fs"
import { resolveFork } from "../src/fork.ts"
import { replay } from "../src/replay.ts"
import { makeStudio } from "../src/studio.ts"
import { LocalChain } from "../src/stack.ts"
import { methodIndex } from "../src/signature.ts"

const paths = Array.from(new Bun.Glob("scenarios/*.json").scanSync()).sort()
test("the baseline scenario is present in this test environment", () => {
  expect(paths).toContain("scenarios/clock.json")
})

for (const file of paths) {
  const input = JSON.parse(readFileSync(file, "utf8"))
  // A forked case needs its upstream. Keep the default run offline without one.
  const { FORK_URL } = process.env
  test.skipIf(!!input.fork && !FORK_URL)("replay " + file, async () => {
    const fork = input.fork && await Effect.runPromise(resolveFork({ FORK_URL, FORK_BLOCK: String(input.fork.block) }))
    expect(await Effect.runPromise(replay(input, fork))).toEqual({ passed: input.steps.length })
  }, 30_000)
}

test("replay an isolated copy through a rejected call and snapshot restore", () => Effect.runPromise(Effect.gen(function* () {
  const app = yield* makeStudio
  const state = yield* app.state
  const from = state.accounts[0].address
  const target = state.contracts.find(c => String(c.name) === "Guestbook" || String(c.name) === "Counter")
  if (!target) return
  const counter = String(target.name) === "Counter"
  const address = "0x" + "11".repeat(20)
  const write = {
    _tag: "Call", contract: target.name, from, value: counter ? "0" : "0.000000000000000001",
    index: methodIndex(target.abi, counter ? "increase(uint256)" : "sign(string)"),
    args: [counter ? "7" : "One wei ∆"]
  }
  yield* app.run({ _tag: "Fund", to: address })
  yield* app.run({ _tag: "Snapshot" })
  yield* app.run({ ...write, mode: "simulate" })
  yield* app.run({ ...write, mode: "write" })
  yield* app.run({ ...write, mode: "read", value: "0", args: [],
    index: methodIndex(target.abi, counter ? "count()" : "message()") })
  yield* Effect.flip(app.run({ ...write, mode: "write", args: [counter ? "0" : ""] }))
  yield* app.run({ _tag: "Revert" })
  yield* app.run({ _tag: "Transfer", from: address, to: from, value: "0.1" })
  const recorded = JSON.parse(JSON.stringify(yield* app.recording))
  expect(recorded.steps.map((step: any) => step.expect.status)).toEqual([
    "applied", "applied", "simulated", "confirmed", "returned", "rejected", "applied", "confirmed"
  ])
  expect(recorded.steps[3].expect.events[0].eventName).toBe(counter ? "Increased" : "Signed")
  expect(recorded.steps[3].action.index).toBeUndefined()
  const before = yield* app.state
  expect(yield* replay(recorded)).toEqual({ passed: 8 })
  expect(yield* app.state).toEqual(before)
  recorded.steps[3].expect.events[0].eventName = "Unexpected"
  recorded.steps[4].expect.result = "Unreachable"
  expect((yield* Effect.flip(replay(recorded))).message).toContain("Step 4")
  expect((yield* Effect.flip(replay(recorded))).message).toContain("expect.events[0].eventName")
  recorded.steps[2].action.method = "missing(uint256)"
  expect((yield* Effect.flip(replay(recorded))).message).toContain("Step 3")
}).pipe(Effect.provide(LocalChain))))

test("reject unsafe, empty or oversized scenario data", async () => {
  const step = { action: { _tag: "Mine" }, expect: {} }
  for (const input of [{ version: 2 }, { version: 1, steps: [] }, { version: 1, steps: Array(129).fill(step) },
    { version: 1, steps: [{ ...step, action: { _tag: "Unsupported" } }] },
    { version: 1, steps: [{ ...step, action: { _tag: "Call", contract: "A", index: 1 } }] },
    { version: 1, steps: [{ ...step, action: { _tag: "Mine", other: "unknown" } }] }]) {
    expect((await Effect.runPromise(Effect.flip(replay(input)))).message).toBeTruthy()
  }
})

test("a long session preserves the replayable prefix", () => Effect.runPromise(Effect.gen(function* () {
  const app = yield* makeStudio
  for (let i = 0; i < 129; i++) yield* app.run({ _tag: "Mine" })
  const result = yield* app.recording
  expect(result.steps).toHaveLength(128)
  expect(result.stopped).toContain("limit")
  expect(yield* app.revision).toBe(129)
}).pipe(Effect.provide(LocalChain))))

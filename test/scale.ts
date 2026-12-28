import { copyFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs"
import { strict as assert } from "node:assert"
import { join } from "node:path"
import { Effect } from "effect"
import { LocalChain } from "../src/stack.ts"
import { serve } from "../src/server.ts"
import type { Deployment } from "../src/deploy.ts"
import type { State } from "../src/studio.ts"
import { workspace } from "./workspace.ts"

const deployments = 24, writes = 40, batch = 64, samples = 25
const name: string = "LogSource0"
const source = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

abstract contract LogSource {
    event Sample(address indexed sender, uint256 indexed group, uint256 serial);
    uint256 public total;
    function append(uint256 group) external {
        for (uint256 i = 0; i < ${batch}; ++i) emit Sample(msg.sender, group, total + i);
        total += ${batch};
    }
}

${Array.from({ length: deployments }, (_, i) => "contract LogSource" + i + " is LogSource {}").join("\n")}
`

// Use a real loopback socket. Measure complete responses including the body,
// excluding JSON parsing and the first pass through the lazy receipt index.
async function exercise(url: URL) {
  const post = (input: unknown) => () => fetch(new URL("/api", url), {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input)
  })
  const get = (path: string, headers = {}) => () => fetch(new URL(path, url), { headers })
  const full = get("/api/state")
  const initial = await (await full()).json() as Omit<State, "contracts"> & { session: string, contracts: Deployment[] }
  assert.equal(initial.contracts.length, deployments)
  const index = initial.contracts.find(c => c.name === name)!.abi.findIndex(x => x.type === "function" && x.name === "append")
  const compact = get("/api/state", { "x-scaffold-contracts": initial.session })
  for (let i = 0; i < writes; ++i) {
    const response = await post({ _tag: "Call", from: initial.accounts[0].address, index, contract: name,
      mode: "write", args: [String(i % 4)], value: "0" })()
    const result = await response.json() as { hash?: string }
    assert.equal(response.status, 200)
    assert.ok(result.hash)
  }
  const start = performance.now()
  const canonical = await (await full()).json() as State
  const catchUpMs = Math.round((performance.now() - start) * 100) / 100
  assert.equal(canonical.logs[name].total, writes * batch)
  const partial = await (await compact()).json() as Partial<State>
  assert.equal(partial.contracts, undefined)
  assert.deepEqual({ ...partial, contracts: initial.contracts }, canonical)
  const page = post({ _tag: "History", list: "events", event: "Sample", field: "group", match: "3",
    contract: name, cursor: "", epoch: initial.epoch })
  const rows = await (await page()).json() as { result: { page: { total: number, items: unknown[] } } }
  assert.equal(rows.result.page.total, writes * batch / 4)
  assert.equal(rows.result.page.items.length, 12)
  const measure = async (request: () => Promise<Response>) => {
    const times: number[] = []
    let bytes = 0
    for (let i = 0; i < samples; ++i) {
      const start = performance.now()
      const result = await request()
      const body = await result.arrayBuffer()
      times.push(performance.now() - start)
      assert.equal(result.status, 200)
      bytes = body.byteLength
    }
    times.sort((a, b) => a - b)
    const ms = (p: number) => Math.round(100 * times[Math.ceil(times.length * p) - 1]) / 100
    return { bytes, p50Ms: ms(.5), p95Ms: ms(.95) }
  }
  const initialState = await measure(full), refresh = await measure(compact)
  const filteredEvents = await measure(page), version = await measure(get("/api/version"))
  // Bound only deterministic payload sizes. Shared CI timing is diagnostic.
  assert.ok(refresh.bytes * 2 < initialState.bytes, "Refresh resent deployment metadata")
  assert.ok(filteredEvents.bytes < 8192 && version.bytes < 256, "Unbounded page or poll")
  return { deployments, writes, logs: writes * batch, samples, catchUpMs, initialState, refresh, filteredEvents, version }
}

const measure = Effect.gen(function* () {
  const { server } = yield* serve(0)
  const result = yield* Effect.tryPromise(() => exercise(server.url))
  yield* Effect.sync(() => console.log(JSON.stringify(result, null, 2)))
})

const prepare = Effect.gen(function* () {
  const cwd = yield* workspace
  renameSync(join(cwd, "contracts"), join(cwd, "original"))
  mkdirSync(join(cwd, "contracts"))
  writeFileSync(join(cwd, "contracts/Bench.sol"), source)
  writeFileSync(join(cwd, "contracts/deploy.json"), JSON.stringify({ steps: [], includeRemaining: true }))
  mkdirSync(join(cwd, "test"))
  for (const file of ["test/workspace.ts", "test/scale.ts"]) copyFileSync(file, join(cwd, file))
  for (const args of [["run", "compile"], ["test/scale.ts", "--measure"]]) {
    const code = yield* Effect.tryPromise(() => Bun.spawn([process.execPath, ...args], {
      cwd, stdout: args[0] === "run" ? "ignore" : "inherit", stderr: "inherit"
    }).exited)
    if (code !== 0) return yield* Effect.fail(Error("Scale check failed at " + args.join(" ")))
  }
})

if (Bun.argv.includes("--measure")) await Effect.runPromise(measure.pipe(Effect.scoped, Effect.provide(LocalChain)))
else await Effect.runPromise(Effect.scoped(prepare))

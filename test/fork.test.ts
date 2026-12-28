import { afterAll, beforeAll, expect, test } from "bun:test"
import { getAccounts, getCode, getTransactionCount, tevmSetCode } from "@tevm/effect"
import { Effect } from "effect"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { deployProject, type Deployment } from "../src/deploy.ts"
import { parseExternal } from "../src/external.ts"
import { resolveFork, type Fork } from "../src/fork.ts"
import { inspect } from "../src/history.ts"
import { replay } from "../src/replay.ts"
import { createApplication } from "../src/server.ts"
import { chain, LocalChain } from "../src/stack.ts"
import { createStudio } from "../src/studio.ts"
import { startUpstream } from "./upstream.ts"
import { projectCopy } from "./workspace.ts"

const friend = "0x" + "42".repeat(20)
let node: Awaited<ReturnType<typeof startUpstream>>
let base = ""
const send = (command: unknown) => node.send(command)
const state = () => node.state()
const fork = async (block?: number) => (await Effect.runPromise(resolveFork({
  FORK_URL: base + "rpc?key=secret", FORK_BLOCK: block === undefined ? undefined : String(block)
})))!

beforeAll(async () => {
  node = await startUpstream()
  base = node.base
  const { accounts } = await state()
  await send({ _tag: "Transfer", from: accounts[0].address, to: friend, value: "2.5" })
}, 30_000)
afterAll(() => node.stop())

// Creation code that returns its own constructor argument as runtime code.
const constructor = [{ type: "constructor", inputs: [{ name: "peer", type: "address" }], stateMutability: "nonpayable" }] as const
const Peer = { abi: constructor, source: "contracts/Peer.sol", bytecode: "0x60206012600039602060006000f3000000000000" as const,
  selectors: {}, slots: {}, notices: {} }

const run = <A, E>(origin: Fork, program: Effect.Effect<A, E, any>) =>
  Effect.runPromise(program.pipe(Effect.provide(chain(origin))) as Effect.Effect<A, E>)

test("deploy on top of upstream state without writing back or walking its history", async () => {
  const before = await state()
  const origin = await fork()
  expect(origin).toMatchObject({ block: before.blocks[0].height, chainId: 1 })
  await run(origin, Effect.gen(function* () {
    const app = yield* createStudio(origin)
    const initial = yield* app.stateFor(friend)
    expect(initial).toMatchObject({ first: origin.block, fork: { host: origin.host, block: origin.block } })
    expect(initial.accounts.at(-1)!.balance).toBe("2500000000000000000")
    // Permits name the network, so contracts here must see the upstream ID.
    // This code returns CHAINID.
    const reader = "0x" + "46".repeat(20)
    yield* tevmSetCode(reader as `0x${string}`, "0x4660005260206000f3")
    const call = yield* app.rpc({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: reader }, "latest"] })
    expect(call).toMatchObject({ result: "0x" + "1".padStart(64, "0") })
    expect(initial.chainId).toBe(1)
    // ZEVM omits the transactions of the forked block. Never report that as zero.
    const [starting] = initial.blocks.slice(-1)
    expect(starting).toMatchObject({ height: origin.block, hash: before.blocks[0].hash, upstream: true })
    expect(initial.blocks.filter(b => b.upstream)).toHaveLength(1)
    expect(initial.transactions.total).toBe(initial.contracts.length)
    expect(initial.blocks[0].height).toBe(origin.block + initial.contracts.length)
    for (const { address } of before.contracts) {
      expect(yield* getCode(address)).not.toBe("0x")
      expect(initial.contracts.map(c => c.address)).not.toContain(address)
    }

    yield* app.run({ _tag: "Snapshot" })
    yield* app.run({ _tag: "Transfer", from: friend, to: app.accounts[1], value: "1" })
    const sent = yield* app.stateFor(friend)
    expect(sent.transactions.items[0]).toMatchObject({ kind: "Transfer", from: friend, ok: true })
    expect(sent.blocks[0].height).toBe(initial.blocks[0].height + 1)
    yield* app.run({ _tag: "Revert" })
    const restored = yield* app.stateFor(friend)
    expect(restored.blocks).toEqual(initial.blocks)
    expect(restored.accounts).toEqual(initial.accounts)
    expect(restored.transactions).toEqual(initial.transactions)

    const missing = yield* Effect.flip(inspect("0", app.contracts, origin))
    expect(missing.message).toContain("starts at block #" + origin.block)
  }))
  expect(await state()).toEqual(before)
}, 30_000)

test("page through a long fork by block number, starting from the forked block", async () => {
  const origin = await fork()
  await run(origin, Effect.gen(function* () {
    const app = yield* createStudio(origin)
    for (let i = 0; i < 14; i++) yield* app.run({ _tag: "Mine" })
    const latest = yield* app.state
    const heights = latest.blocks.map(b => b.height)
    let cursor = latest.nextBlock
    while (cursor) {
      const { page } = yield* app.run({ _tag: "History", list: "blocks", contract: "", cursor, epoch: latest.epoch }).pipe(
        Effect.map(reply => reply.result as { page: { items: { height: number }[], next: string | null, total: number } }))
      expect(page.total).toBe(latest.blocks[0].height - origin.block + 1)
      heights.push(...page.items.map(b => b.height))
      cursor = page.next
    }
    expect(heights).toEqual(Array.from({ length: heights.length }, (_, i) => latest.blocks[0].height - i))
    expect(heights.at(-1)).toBe(origin.block)
  }))
}, 30_000)

test("start the public development accounts from upstream nonces and without upstream code", async () => {
  // Reproduce mainnet, where others have delegated these well-known accounts.
  const origin = await fork()
  await run(origin, Effect.gen(function* () {
    const accounts = yield* getAccounts()
    yield* tevmSetCode(accounts[0], "0xef01008a67b5020ee254ef48e3b6a04927f39baf7e408a")
    const app = yield* createStudio(origin)
    expect(yield* getCode(accounts[0])).toBe("0x")
    // The upstream deployed its own contracts and sent one transfer.
    const deployed = app.contracts.length
    expect(Number(yield* getTransactionCount(accounts[0]))).toBe(2 * deployed + 1)
    const { result } = yield* app.run({ _tag: "Quote", from: accounts[1], to: accounts[0], value: "max" })
    expect(result).toMatchObject({ gas: 21000n })
  }))
}, 30_000)

test("read, simulate and write an upstream contract, and pass its address to a constructor", async () => {
  const before = await state()
  const [target] = before.contracts as Deployment[]
  const origin = await fork()
  // The fork sees the upstream deployment. An empty local chain does not.
  const imports = parseExternal({ Upstream: { address: target.address, abi: target.abi } })
  expect(imports.Upstream.selectors).toEqual({ ...target.selectors })
  const plan = { steps: [{ name: "Peer", args: [{ contract: "Upstream" }] }], includeRemaining: false }
  await run(origin, Effect.gen(function* () {
    const app = yield* createStudio(origin, imports)
    const found = (yield* app.state).contracts.find(c => String(c.name) === "Upstream")!
    expect(found).toMatchObject({ address: target.address, source: "contracts/external.json" })
    expect(found.hash).toBeUndefined()
    const from = app.accounts[0]
    const paid = found.abi.findIndex(entry => entry.type === "function" && ["sign", "increase", "vote"].includes(entry.name))
    if (paid >= 0) {
      const text = found.abi[paid] as { inputs: readonly { type: string }[] }
      const call = { _tag: "Call", contract: "Upstream", from, index: paid, value: "0",
        args: text.inputs.map(p => p.type === "string" ? "Fork" : "1") }
      const preview = yield* app.run({ ...call, mode: "simulate" })
      expect(preview).toHaveProperty("simulation")
      const receipt = yield* app.run({ ...call, mode: "write" })
      expect(receipt).toHaveProperty("hash")
      const { transactions, logs } = yield* app.state
      expect(transactions.items[0]).toMatchObject({ contract: "Upstream", kind: "Call", ok: true })
      expect((logs as Record<string, { total: number }>).Upstream.total).toBe(1)
    }
    const { contracts } = yield* deployProject({ Peer }, plan, imports)
    expect(contracts.map(c => c.name)).toEqual(["Peer", "Upstream"])
  }))
  expect(await state()).toEqual(before)
  await Effect.runPromise(Effect.gen(function* () {
    // Use an address no local deployment can occupy.
    const elsewhere = { Upstream: { ...imports.Upstream, address: friend as `0x${string}` } }
    const app = yield* createStudio(undefined, elsewhere)
    const local = yield* app.state
    expect(local.absent).toEqual(["Upstream"])
    expect(local.contracts.map(c => String(c.name))).not.toContain("Upstream")
    // Leave out a contract that needs it, and one that needs that in turn. Keep the others.
    const chained = { steps: [...plan.steps, { name: "Next", args: [{ contract: "Peer" }] }], includeRemaining: true }
    const project = yield* deployProject({ Peer, Next: Peer, Free: { ...Peer, abi: [] } }, chained, elsewhere)
    expect(project.contracts.map(c => c.name)).toEqual(["Free"])
    expect(project.absent).toEqual(["Upstream", "Peer", "Next"])
    // A malformed reference fails here too, as it would on a fork.
    for (const arg of [{ contract: ["Upstream"] }, { contract: "Upstream", account: 0 }]) {
      const error = yield* Effect.flip(deployProject({ Peer }, { ...plan, steps: [{ name: "Peer", args: [arg] }] }, elsewhere))
      expect(error.message).toContain("Use an address reference")
    }
  }).pipe(Effect.provide(LocalChain)))
}, 30_000)

test("accept explorer ABIs from old compilers and name the field to fix in a bad entry", () => {
  const address = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"
  const { WETH } = parseExternal({ WETH: { address, abi: [
    { constant: true, inputs: [{ name: "", type: "address" }], name: "balanceOf", outputs: [{ name: "", type: "uint256" }], type: "function" },
    { constant: false, name: "deposit", payable: true, type: "function" },
    { constant: false, inputs: [{ name: "wad", type: "uint256" }], name: "withdraw", outputs: [], payable: false, type: "function" },
    { inputs: [{ indexed: true, name: "dst", type: "address" }], name: "Deposit", type: "event" },
    { payable: true, stateMutability: "payable", type: "fallback" }
  ] } })
  expect(WETH.address).toBe(address.toLowerCase() as `0x${string}`)
  expect(WETH.selectors).toEqual({ "balanceOf(address)": "0x70a08231", "deposit()": "0xd0e30db0", "withdraw(uint256)": "0x2e1a7d4d" })
  expect(WETH.abi).toMatchObject([
    { stateMutability: "view" }, { stateMutability: "payable", inputs: [], outputs: [] },
    { stateMutability: "nonpayable" }, { anonymous: false }, { type: "fallback" }
  ])
  expect(() => parseExternal([])).toThrow("keyed by contract name")
  expect(() => parseExternal({ "my token": { address, abi: [] } })).toThrow('instead of "my token"')
  expect(() => parseExternal({ WETH: { address } })).toThrow("Give WETH an address and an ABI")
  expect(() => parseExternal({ WETH: { address: address.replace("C02a", "c02a"), abi: [] } })).toThrow("Check the address of WETH")
  expect(() => parseExternal({ WETH: { address, abi: ["deposit()"] } })).toThrow("Check the ABI of WETH")
  for (const entry of [{ type: "function" }, { type: "event", inputs: [] }, { type: "function", name: "f", inputs: [{ name: "x" }] },
    { type: "function", name: "f", inputs: null }, { type: "event", name: "E", inputs: null }, { type: "function", name: "f", inputs: {} }, { type: "function", name: "f", outputs: [{ type: "tuple" }] }]) {
    expect(() => parseExternal({ WETH: { address, abi: [entry] } })).toThrow("Check the ABI of WETH")
  }
  expect(() => parseExternal({ WETH: { address, abi: [] } }, ["WETH"])).toThrow("also a local contract")
})

test("replay a forked session at its original block after the upstream moves on", async () => {
  const origin = await fork()
  const recording = await run(origin, Effect.gen(function* () {
    const { fetch } = yield* createApplication(origin)
    return yield* Effect.promise(async () => {
      const local = "http://127.0.0.1:5173/"
      const api = async (path: string, body?: unknown, session = "") => (await fetch(new Request(local + path, body === undefined ? {} : {
        method: "POST", headers: { "content-type": "application/json", "if-match": '"' + session + '"' }, body: JSON.stringify(body)
      }))).json()
      const initial = await api("api/state")
      expect(JSON.stringify(initial)).not.toContain("secret")
      const { session, accounts } = initial
      await api("api", { _tag: "Transfer", from: friend, to: accounts[1].address, value: "2.4" }, session)
      // Spend an upstream balance twice. Only the original block can afford it.
      await send({ _tag: "Transfer", from: friend, to: accounts[2].address, value: "2.4" })
      expect(await api("api/replay", { through: 1 }, session)).toEqual({ passed: 1 })
      return api("api/replay", { through: 0 }, session)
    })
  }))
  expect(recording).toMatchObject({ version: 1, fork: { chainId: 1, block: origin.block }, steps: [{ expect: { status: "confirmed" } }] })
  expect(JSON.stringify(recording)).not.toContain("127.0.0.1")
  expect(await Effect.runPromise(replay(recording, await fork(origin.block)))).toEqual({ passed: 1 })
  for (const upstream of [undefined, await fork()]) {
    const error = await Effect.runPromise(Effect.flip(replay(recording, upstream)))
    expect(error.message).toContain("Recorded on a fork of chain 1 at block " + origin.block)
  }
}, 30_000)

test("explain a bad endpoint before starting an empty chain and never print its URL", async () => {
  const failure = async (settings: Parameters<typeof resolveFork>[0]) =>
    (await Effect.runPromise(Effect.flip(resolveFork(settings)))).message
  expect(await Effect.runPromise(resolveFork({}))).toBeUndefined()
  expect(await failure({ FORK_BLOCK: "1" })).toContain("Set FORK_URL")
  for (const url of ["ws://example.com/key-secret", "key-secret"]) {
    const message = await failure({ FORK_URL: url })
    expect(message).toContain("HTTP or HTTPS")
    expect(message).not.toContain("secret")
  }
  expect(await failure({ FORK_URL: base + "rpc", FORK_BLOCK: "latest" })).toContain("decimal block")
  expect(await failure({ FORK_URL: base + "rpc", FORK_BLOCK: "999999" })).toContain("is ahead of")
  for (const path of ["missing/key-secret", "api/state?key=secret"]) {
    const message = await failure({ FORK_URL: base + path })
    expect(message).toContain("did not answer eth_chainId")
    expect(message).not.toContain("secret")
  }
  const closed = await failure({ FORK_URL: "http://127.0.0.1:1/key-secret" })
  expect(closed).toBe("127.0.0.1:1 did not answer eth_chainId.")
})

test("the starter reports an occupied port and an unreachable upstream in one line", async () => {
  const start = async (env: Record<string, string>, ...flags: string[]) => {
    const child = Bun.spawn([process.execPath, "src/server.ts", ...flags], {
      env: { ...process.env, FORK_URL: "", FORK_BLOCK: "", ...env }, stdout: "ignore", stderr: "pipe"
    })
    const output = await new Response(child.stderr).text()
    expect(await child.exited).toBe(1)
    return output.trim().split("\n").at(-1)
  }
  const port = Number(new URL(base).port)
  expect(await start({ PORT: String(port) })).toBe(
    `Scaffold TEVM could not start. Port ${port} is in use. Choose another one, for example PORT=${port + 1} bun run dev.`)
  expect(await start({ PORT: "0", FORK_URL: "http://127.0.0.1:1/key-secret" })).toBe(
    "Scaffold TEVM could not start. 127.0.0.1:1 did not answer eth_chainId.")
  // `bun run fork <url>` wins over FORK_URL, and `bun run fork` alone uses it.
  const env = { PORT: "0", FORK_URL: "http://127.0.0.1:2/key-secret" }
  expect(await start(env, "--dev", "--fork", "http://127.0.0.1:1/key-secret")).toContain("start. 127.0.0.1:1 did not answer")
  expect(await start(env, "--dev", "--fork")).toContain("start. 127.0.0.1:2 did not answer")
}, 30_000)

test("keep the endpoint private when it fails during a session", async () => {
  const other = await startUpstream()
  try {
    const origin = (await Effect.runPromise(resolveFork({ FORK_URL: other.base + "rpc?key=secret" })))!
    await run(origin, Effect.gen(function* () {
      const { fetch } = yield* createApplication(origin)
      yield* Effect.promise(async () => {
        const request = async (path: string, body?: unknown, session = "") => (await fetch(new Request("http://127.0.0.1:5173/" + path,
          body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json", "if-match": '"' + session + '"' },
            body: JSON.stringify(body) }))).text()
        const { session, accounts } = JSON.parse(await request("api/state"))
        await other.stop()
        const from = accounts[0].address
        const replies = [
          await request("api", { _tag: "Transfer", from, to: "0x" + "77".repeat(20), value: "1" }, session),
          await request("api", { _tag: "Inspect", query: "0x" + "78".repeat(20) }, session),
          await request("rpc", { jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: ["0x" + "79".repeat(20), "latest"] }),
          await request("api/state?account=0x" + "80".repeat(20)),
          await request("api/replay", { through: 0 }, session)
        ]
        // At least one of these needed the upstream and reported the failure.
        expect(replies.join("\n")).toMatch(/error/i)
        for (const reply of replies) {
          expect(reply).not.toContain("secret")
          expect(reply).not.toContain(new URL(other.base).host + "/rpc")
        }
      })
    }))
  } finally { await other.stop() }
}, 30_000)

test("compile, script and test a project whose constructor needs an upstream contract", () => Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const cwd = yield* projectCopy
  const { contracts } = yield* Effect.promise(state)
  const [target] = contracts as Deployment[]
  const file = (name: string) => join(cwd, name)
  writeFileSync(file("contracts/external.json"), JSON.stringify({ Upstream: { address: target.address, abi: target.abi } }))
  writeFileSync(file("contracts/deploy.json"), JSON.stringify({ steps: [{ name: "Peer", args: [{ contract: "Upstream" }] }], includeRemaining: true }))
  // Add a compiled contract without needing solc.
  const code = readFileSync(file("src/generated.ts"), "utf8")
  writeFileSync(file("src/generated.ts"), code.replace("\nexport const artifacts = {", "$&\n  \"Peer\": " + JSON.stringify(Peer) + ","))
  // The same shape as the script in docs/fork.md.
  writeFileSync(file("src/script.ts"), `
    import { Effect } from "effect"
    import { createProject } from "./client.ts"
    import { resolveFork } from "./fork.ts"
    import { chain } from "./stack.ts"
    const fork = await Effect.runPromise(resolveFork(process.env))
    const names = createProject(fork).pipe(Effect.flatMap(app => app.state), Effect.map(s => [s.contracts.map(c => c.name), s.absent]))
    console.log(JSON.stringify(await Effect.runPromise(names.pipe(Effect.provide(chain(fork))))))`)
  const { FORK_BLOCK: _block, ...env } = process.env
  const execute = (script: string, url: string) => {
    const child = Bun.spawnSync([process.execPath, script, "--if-needed"], { cwd, env: { ...env, FORK_URL: url, PATH: "/nowhere" } })
    expect(child.stderr.toString()).toBe("")
    return child.stdout.toString()
  }
  for (const url of [base + "rpc?key=secret", ""]) {
    writeFileSync(file("src/generated.ts"), readFileSync(file("src/generated.ts"), "utf8").replace(/export const external = [^]*?(?=\nexport const artifacts)/, "export const external = {} as const"))
    const log = execute("src/compile.ts", url)
    expect(log).toContain("Updated deployments")
    expect(log.includes("no code on this chain: Upstream, Peer. Set FORK_URL")).toBe(!url)
    expect(/Updated deployments for .*Peer/.test(log)).toBe(!!url)
    const [names, absent] = JSON.parse(execute("src/script.ts", url))
    expect(names.includes("Peer")).toBe(!!url)
    expect(names.includes("Upstream")).toBe(!!url)
    expect(absent).toEqual(url ? [] : ["Upstream", "Peer"])
    // The other contracts always run.
    expect(names.length).toBe(contracts.length + (url ? 2 : 0))
  }
}))), 60_000)

test("a local studio stays local and starts at genesis", () => Effect.runPromise(Effect.gen(function* () {
  const app = yield* createStudio()
  expect(yield* app.state).toMatchObject({ first: 0, fork: undefined })
  expect((yield* Effect.flip(inspect("9999", app.contracts))).message).toBe("Block not found.")
}).pipe(Effect.provide(LocalChain))))

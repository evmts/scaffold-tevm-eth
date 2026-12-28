import { expect, test } from "bun:test"
import { Effect } from "effect"
import { inspectRuntime, connectWallet, publicReader, readContract, receipt, reviewTransaction, watchWallet, type Provider } from "./provider.ts"
import { encodeCall, parseAbi, type Call } from "./remote-abi.ts"

const from = "0x" + "10".repeat(20), address = "0x" + "20".repeat(20)
const hash = "0x" + "ab".repeat(32)
const word = (n: number) => n.toString(16).padStart(64, "0")
const [balance, transfer, payable, constructor] = parseAbi([
  { type: "function", stateMutability: "view", name: "balanceOf", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", stateMutability: "nonpayable", name: "transfer", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", stateMutability: "payable", name: "deposit", inputs: [], outputs: [] },
  { type: "constructor", stateMutability: "nonpayable", inputs: [{ type: "uint256" }] }
])
const call: Call = { fn: transfer, address, args: [from, "5"], eth: "0" }
const read: Call = { fn: balance, address, args: [from], eth: "0" }
const deploy: Call = { fn: constructor, bytecode: "0x6001", args: ["42"], eth: "0" }

function mock() {
  const state = { chain: "0x1", account: from, code: "0x6001", output: "0x" + word(1),
    fail: "", valid: true, now: 0, receipt: null as unknown }
  const calls: string[] = [], sends: unknown[] = []
  const events = new Map<string, () => void>()
  const provider: Provider = {
    on(name, fn) { events.set(name, fn) },
    removeListener(name, fn) { if (events.get(name) === fn) events.delete(name) },
    async request({ method, params }) {
      calls.push(method)
      if (state.fail === method) throw method === "eth_sendTransaction" ? { code: 4001 } : Error("reverted")
      switch (method) {
        case "eth_chainId": return state.chain
        case "eth_accounts": case "eth_requestAccounts": return [state.account]
        case "eth_getCode": return state.code
        case "eth_call": return state.output
        case "eth_estimateGas": return "0x5208"
        case "eth_sendTransaction": sends.push(params?.[0]); return hash
        case "eth_getTransactionReceipt": return state.receipt
        default: throw Error("Unexpected request " + method)
      }
    }
  }
  const review = (input = call) => reviewTransaction(provider, 1n, from, input, () => state.valid, () => state.now)
  return { provider, calls, sends, state, review, events }
}
const run = Effect.runPromise
const failure = async <A, E>(effect: Effect.Effect<A, E>) => String(await run(Effect.flip(effect)))

test("read with no account, no prompts, no wallet on a different chain", async () => {
  const { provider, state, calls } = mock()
  state.account = ""
  expect(await run(readContract(provider, 1n, read))).toEqual([1n])
  expect(calls).toEqual(["eth_chainId", "eth_getCode", "eth_call", "eth_chainId"])
  expect(await failure(connectWallet(provider, 5n))).toContain("Wrong network")
  expect(calls).not.toContain("eth_requestAccounts")
  state.code = "0x"
  expect(await failure(readContract(provider, 1n, read))).toContain("No contract code")
  expect(() => publicReader("http://example.org")).toThrow("HTTPS")
  expect(() => publicReader("https://user:pass@example.org")).toThrow("HTTPS")
  const reader = publicReader("https://example.invalid")
  await expect(reader.request({ method: "eth_sendTransaction" })).rejects.toThrow("Read-only")
})

test("Voltaire encodes exact amounts and constructor parameters, rejects invalid ABIs and value", async () => {
  expect((await run(encodeCall(call))).data).toBe("0xa9059cbb" + "0".repeat(24) + from.slice(2) + word(5))
  expect((await run(encodeCall(deploy))).data).toBe("0x6001" + word(42))
  expect((await run(encodeCall({ ...call, fn: payable, args: [], eth: "0.000000000000000001" }))).value).toBe("0x1")
  expect(await failure(encodeCall({ ...call, eth: "1" }))).toContain("payable")
  expect(await failure(encodeCall({ ...call, args: [from, "-1"] }))).toContain("uint256")
  expect(() => parseAbi([balance, balance])).toThrow("Duplicate")
  for (const type of ["uint257", "bytes33", "uint0", "tuple", "address[0]"]) {
    expect(() => parseAbi([{ ...balance, inputs: [{ type }] }])).toThrow()
  }
})

test("refuse a changed network, sender, code, simulation, target or expired review", async () => {
  for (const [key, value, reason] of [
    ["chain", "0x2", "Wrong network"], ["account", address, "Account changed"],
    ["code", "0x6002", "code changed"], ["output", "0x" + word(0), "Simulation changed"],
    ["valid", false, "Target changed"], ["now", 120000, "expired"]
  ] as const) {
    const { state, review, sends } = mock()
    const { submit } = await run(review())
    Object.assign(state, { [key]: value })
    expect(await failure(submit)).toContain(reason)
    expect(await failure(submit)).toContain("already used")
    expect(sends).toHaveLength(0)
  }
})

test("disallow sends after a failed simulation or estimate and never retry a declined wallet", async () => {
  const { state, review, sends, calls } = mock()
  for (const method of ["eth_call", "eth_estimateGas"]) {
    state.fail = method
    expect(await failure(review())).toContain("reverted")
  }
  state.fail = "eth_sendTransaction"
  const { submit } = await run(review())
  expect(await failure(submit)).toContain("declined")
  expect(await failure(submit)).toContain("already used")
  expect(calls.filter(name => name === "eth_sendTransaction")).toHaveLength(1)
  expect(sends).toHaveLength(0)
})

test("single-use review retains the hash independently of receipt errors, pending and reverted receipts", async () => {
  const { provider, state, sends, review } = mock()
  expect(await run(connectWallet(provider, 1n))).toBe(from)
  const quote = await run(review())
  expect(quote.gas).toBe(21000n)
  expect(quote.preview).toEqual([true])
  expect(sends).toHaveLength(0)
  const [submitted, duplicate] = await Promise.all([run(quote.submit), failure(quote.submit)])
  expect(duplicate).toContain("already used")
  expect(sends).toEqual([{ ...quote.transaction, chainId: "0x1" }])
  expect(submitted.hash).toBe(hash)
  state.fail = "eth_getTransactionReceipt"
  expect(await failure(receipt(provider, submitted))).toContain("failed")
  state.fail = ""
  expect(await run(receipt(provider, submitted))).toBeUndefined()
  const record = { transactionHash: hash, from, to: address, gasUsed: "0x5208", blockNumber: "0x5", status: "0x0" }
  state.receipt = { ...record, from: address }
  expect(await failure(receipt(provider, submitted))).toContain("does not match")
  state.receipt = record
  expect(await run(receipt(provider, submitted))).toMatchObject({ success: false, block: 5n, gas: 21000n })
  expect(sends).toHaveLength(1)
  const creation = await run((await run(review(deploy))).submit)
  expect(sends[1]).not.toHaveProperty("to")
  state.receipt = { ...record, status: "0x1", to: null, contractAddress: address }
  expect(await run(receipt(provider, creation))).toMatchObject({ success: true, address })
})

test("a wallet that switches away and back invalidates the preview and releases subscriptions", async () => {
  const { provider, state, events, review } = mock()
  const release = watchWallet(provider, () => { state.valid = false })
  const quote = await run(review())
  expect([...events.keys()].sort()).toEqual(["accountsChanged", "chainChanged", "disconnect"])
  events.get("chainChanged")!()
  expect(await failure(quote.submit)).toContain("Target changed")
  release()
  expect(events.size).toBe(0)
})

test("locate invalid nested values before asking a provider for anything", async () => {
  const { review, calls } = mock()
  const [fn] = parseAbi([{ ...transfer, inputs: [{ name: "orders", type: "tuple[]", components: [
    { name: "recipient", type: "address" }, { name: "amounts", type: "uint256[2]" }, { name: "tag", type: "bytes3" }
  ] }] }])
  const row = [from, [1, "9007199254740993"], "0xaa0000"]
  for (const [bad, location, hint] of [
    [["0x00", row[1], row[2]], ".recipient", "address"],
    [[from, [2, 9007199254740992], row[2]], ".amounts[1]", "double quotes"],
    [[from, [0, -1], row[2]], ".amounts[1]", "from 0"],
    [[from, [0], row[2]], ".amounts", "Expected 2"],
    [[from, row[1], "0xab"], ".tag", "Expected 3 bytes"],
    [[from], "", "recipient, amounts, tag"]
  ] as const) {
    const message = await failure(review({ ...call, fn, args: [JSON.stringify([row, bad])] }))
    expect(message).toContain("orders[1]" + location)
    expect(message).toContain(hint)
  }
  expect(await failure(review({ ...call, fn, args: ["["] }))).toContain("JSON array")
  expect(calls).toHaveLength(0)
})

test("compare the observed bytecode hash before reads, previews and approvals", async () => {
  const { provider, state, calls, review, sends } = mock()
  const current = await run(inspectRuntime(provider, 1n, address))
  expect(current.size).toBe(2)
  expect(current.hash).toMatch(/^0x[0-9a-f]{64}$/i)
  expect(calls).toEqual(["eth_chainId", "eth_getCode", "eth_chainId"])
  // Ethereum's Keccak-256 of the single byte 0x00.
  state.code = "0x00"
  const zero = await run(inspectRuntime(provider, 1n, address))
  expect(String(zero.hash)).toBe("0xbc36789e7a1e281436464229828f817d6612f7b477d66591ff96a9e064bcc98a")
  const runtimeHash = current.hash
  expect(await failure(readContract(provider, 1n, { ...read, runtimeHash }))).toContain("Runtime hash mismatch")
  expect(await failure(review({ ...call, runtimeHash }))).toContain("Runtime hash mismatch")
  expect(calls).not.toContain("eth_call")
  expect(await failure(inspectRuntime(provider, 1n, address, "0x1234"))).toContain("32-byte")
  state.code = "0x6001"
  expect(await run(readContract(provider, 1n, { ...read, runtimeHash }))).toEqual([1n])
  const quote = await run(review({ ...call, runtimeHash }))
  state.code = "0x00"
  expect(await failure(quote.submit)).toContain("code changed")
  expect(sends).toHaveLength(0)
})

import { expect, test } from "bun:test"
import { describeLayout } from "../src/compile.ts"
import { compareContracts, parseBaseline, parsePlan } from "../src/compatibility.ts"
import { contractTable, details } from "../src/report.ts"

const arg = { name: "n", type: "uint256" }
const tuple = { name: "entries", type: "tuple[][2]", components: [arg, { name: "who", type: "address" }] }
const method = { type: "function", name: "vote", stateMutability: "view", inputs: [tuple], outputs: [arg] }
const event = { type: "event", name: "Ballot", inputs: [{ ...arg, indexed: true }] }
const artifact = {
  bytecode: "0x6001", selectors: { "vote((uint256,address)[][2])": "0x12345678" },
  abi: [method, event], positions: { "0:0": "n uint256 (32 bytes, inplace)" }
}
const plan = { steps: [], includeRemaining: true }
const source = (contracts: unknown, local: unknown = plan) =>
  "// Generated\nexport const localPlan = " + JSON.stringify(local) + " as const\nexport const artifacts = " + JSON.stringify(contracts) + " as const\n"

test("flag changed results, mutability, event topics and errors even with identical selectors and byte counts", () => {
  const current = { ...artifact, bytecode: "0x6002", abi: [
    { ...method, stateMutability: "payable", outputs: [{ name: "ok", type: "bool" }] },
    { ...event, anonymous: true, inputs: [arg] }, { type: "error", name: "Rejected", inputs: [arg] },
    { type: "receive", stateMutability: "payable" },
    { type: "constructor", inputs: [tuple], stateMutability: "nonpayable" }
  ] }
  const result = compareContracts({ A: current }, { A: artifact }, plan, plan)
  expect(result.limits).toEqual([])
  expect(result.contracts[0]).toMatchObject({ bytecode: "Changed", creationBytes: 2, previousBytes: 2, added: [], removed: [] })
  expect(result.changes.map(item => item.key)).toEqual([
    "vote((uint256,address)[][2])", "Ballot(uint256)", "Rejected(uint256)", "constructor((uint256,address)[][2])", "receive()"
  ])
  const text = details(result)
  for (const term of ["view", "returns (uint256 n)", "payable", "returns (bool ok)", "uint256 indexed n", "anonymous"]) {
    expect(text).toContain(term)
  }
  expect(compareContracts({ A: artifact }, { A: { ...artifact, abi: [event, method] } }, plan, plan).changes).toEqual([])
})

test("packed fields, relative struct positions and a type change survive compiler ID renumbering", () => {
  const layout = (id: string, label: string) => describeLayout({
    storage: [{ label: "settings", slot: "99", offset: 0, type: "config" }],
    types: {
      [id]: { label, encoding: "inplace", numberOfBytes: "16" },
      config: { label: "struct Poll.Config", encoding: "inplace", numberOfBytes: "32", members: [
        { label: "high", slot: "0", offset: 16, type: id },
        { label: "low", slot: "0", offset: 0, type: "amount" }
      ] },
      amount: { label: "uint128", encoding: "inplace", numberOfBytes: "16" }
    }
  })
  const positions = layout("123", "uint128")
  expect(positions).toEqual(layout("400", "uint128"))
  const after = { A: { ...artifact, positions: layout("400", "int128") } }
  const result = compareContracts(after, { A: { ...artifact, positions } }, plan, plan)
  expect(result.changes).toEqual([{ contract: "A", kind: "storage", key: "struct Poll.Config 0:16",
    before: "high uint128 (16 bytes, inplace)", after: "high int128 (16 bytes, inplace)" }])
  const old = { ...artifact, positions: undefined, slots: { "3": ["votes"] } }
  const partial = compareContracts({ A: { ...old, slots: { "3": ["total"] } } }, { A: old }, plan, plan)
  expect(partial.changes[0].after).toBe("total")
  expect(partial.limits[0]).toContain("slot labels")
})

test("resolve implicit deployment order and suppress constructor values in both outputs", () => {
  const contracts = { A: artifact, B: artifact }
  const newPlan = parsePlan(source(contracts, { includeRemaining: true, steps: [
    { name: "B", from: 3, valueWei: "200000000004", args: ["private note"] }
  ] }))
  const result = compareContracts(contracts, contracts, newPlan, plan)
  expect(result.changes.map(change => change.key)).toEqual(["order", "order", "sender, value, arguments"])
  expect(result.changes[0]).toMatchObject({ contract: "A", before: "1", after: "2" })
  expect(JSON.stringify(result) + details(result)).not.toMatch(/private note|200000000004/)
  expect(compareContracts(contracts, contracts, { steps: [{ name: "B" }], includeRemaining: false }, plan)
    .changes[0].after).toBeUndefined()
  expect(parsePlan(source({}, { steps: [null], includeRemaining: false }))).toBeUndefined()
})

test("treat old and invalid revisions as data, bound GitHub output and retain all JSON rows", () => {
  for (const abi of [false, [null], [{ type: "event", inputs: [{ type: "tuple", components: "bad" }] }]]) {
    expect(parseBaseline(source({ A: { ...artifact, abi } }))).toBeUndefined()
  }
  expect(parseBaseline(source({ A: artifact }) + "run()")).toBeUndefined()
  // Helpers excluded from the plan can still have an unlinked library.
  const helper = { ...artifact, bytecode: "0x60__$" + "a".repeat(34) + "$__" }
  expect(parseBaseline(source({ Helper: helper }))).toEqual({ Helper: helper })
  const original = parseBaseline(source({ A: artifact }))
  expect(original).toEqual({ A: artifact })
  const many = Object.fromEntries(Array.from({ length: 135 }, (_, i) => ["<img>|" + i, artifact]))
  const result = compareContracts(many, original, plan, plan)
  const markdown = contractTable(many, original) + details(result)
  expect(markdown).not.toContain("<img>")
  expect(markdown).toContain("Showing 60")
  expect(markdown).toContain("Showing 100")
  expect(result.changes.length).toBeGreaterThan(135)
  expect(compareContracts(many).changes).toEqual([])
})

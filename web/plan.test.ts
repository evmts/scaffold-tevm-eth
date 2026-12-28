import { expect, test } from "bun:test"
import type { LivePlan } from "../src/export.ts"
import { canDeploy, isDevelopmentAccount, planAccounts, planExternals, planStatus, prepareStep, type Saved } from "./plan.ts"

const vault = "0x" + "11".repeat(20), token = "0x" + "22".repeat(20), owner = "0x" + "33".repeat(20), live = "0x" + "44".repeat(20)
const plan: LivePlan = {
  id: "test", external: { Token: token },
  steps: [
    { name: "Vault" },
    { name: "Router", from: 2, valueWei: "1", args: [{ contract: "Vault" }, [{ account: 1 }, { contract: "Token" }], "9007199254740993", true] }
  ]
}
const saved: Saved = { contract: "Vault", chainId: "5", address: vault, runtimeHash: "0x" + "ab".repeat(32) }
const ask = {
  account(index: number) { if (index !== 1) throw Error("Unexpected account"); return owner },
  external(name: string) { if (name !== "Token") throw Error("Unexpected contract"); return live }
}

test("a step takes saved addresses from its own chain and becomes form text", () => {
  expect(prepareStep(plan, plan.steps[1], [{ ...saved, chainId: "1", address: token }, saved], "5", ask)).toEqual({
    args: [vault, JSON.stringify([owner, live]), "9007199254740993", "true"],
    eth: "0.000000000000000001",
    uses: [{ name: "Vault", address: vault, runtimeHash: saved.runtimeHash }, { name: "Token", address: live, runtimeHash: undefined }]
  })
  expect(prepareStep(plan, plan.steps[0], [], "5", ask)).toEqual({ args: [], eth: "0", uses: [] })
})

test("a step waits for contracts deployed on another chain", () => {
  const [first, second] = planStatus(plan, [saved], "1")
  expect(first).toMatchObject({ deployed: undefined, missing: [] })
  expect(second).toMatchObject({ deployed: undefined, missing: ["Vault"] })
  expect(planStatus(plan, [saved], "5").map(s => [s.deployed?.address, s.missing])).toEqual([[vault, []], [undefined, []]])
  expect(() => prepareStep(plan, plan.steps[1], [saved], "1", ask)).toThrow("Deploy Vault on this chain first")
})

test("list each local account once, including nested ones", () => {
  expect(planAccounts(plan)).toEqual([1])
  expect(planAccounts({ ...plan, steps: [{ name: "Vault", args: [[[{ account: 3 }], { account: 0 }], { account: 3 }] }] })).toEqual([0, 3])
})

test("ask for an external address, because the saved one may belong to another chain", () => {
  expect(planExternals(plan)).toEqual(["Token"])
  expect(planExternals({ ...plan, steps: [{ name: "Vault" }] })).toEqual([])
  const unanswered = { ...ask, external(name: string): string { throw Error("Enter " + name) } }
  expect(() => prepareStep(plan, plan.steps[1], [saved], "5", unanswered)).toThrow("Enter Token")
})

test("recognize a development account in any letter case", () => {
  expect(isDevelopmentAccount("0x70997970C51812dc3A010C7d01b50e0d17dc79C8")).toBe(true)
  expect(isDevelopmentAccount(owner)).toBe(false)
  const wallet = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"
  expect(["1", "11155111", "900", "31337"].map(chain => canDeploy(wallet, chain))).toEqual([false, false, true, true])
  expect(canDeploy(owner, "1")).toBe(true)
})

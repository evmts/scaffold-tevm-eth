import type { LivePlan, PlanStep } from "../src/export.ts"
import { units } from "../src/units.ts"

export type Saved = { contract: string, address: string, chainId: string, runtimeHash?: string }
export type Dependency = { name: string, address: string, runtimeHash?: string }
type Reference = { contract: string } | { account: number }
export type Reviewed = { args: string[], eth: string, uses: Dependency[] }

const reference = (value: unknown): value is Reference => !!value && typeof value === "object" && !Array.isArray(value)
function* references(value: unknown): Generator<Reference> {
  if (Array.isArray(value)) for (const entry of value) yield* references(entry)
  else if (reference(value)) yield value
}
const refs = (step: PlanStep) => [...references(step.args ?? [])]

// Local plans name development accounts. Their keys are public, so a live
// deployment needs a real address for each one.
export const planAccounts = (plan: LivePlan) =>
  [...new Set(plan.steps.flatMap(refs).flatMap(ref => "account" in ref ? [ref.account] : []))].sort((a, b) => a - b)

// Addresses anyone can sign for. ZEVM and Anvil start with the same ten.
const development = new Set([
  "f39fd6e51aad88f6f4ce6ab8827279cfffb92266", "70997970c51812dc3a010c7d01b50e0d17dc79c8", "3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
  "90f79bf6eb2c4f870365e785982e1f101e93b906", "15d34aaf54267db7d7c367839aaf71a00a2c6a65", "9965507d1a55bcc2695c58ba16fb37d819b0a4dc",
  "976ea74026e726554db657fa54763abd0c3a0aa9", "14dc79964da2c08b23698b3d3cc7ca32193d9955", "23618e81e3f5cdf7f54c3d65f7fbc0abf5b21e8f",
  "a0ee7a142d267c1f36714e4a8f75612f20a79720"
].map(address => "0x" + address))
export const isDevelopmentAccount = (address: string) => development.has(address.toLowerCase())
// ZEVM here, then the defaults of Anvil, Hardhat and Geth.
const localChains = ["900", "31337", "1337"]
export const canDeploy = (address: string, chainId: string) => !isDevelopmentAccount(address) || localChains.includes(chainId)

// contracts/external.json does not say which network an address belongs to.
// The same address can hold other code elsewhere, so ask for each one.
export const planExternals = (plan: LivePlan) =>
  [...new Set(plan.steps.flatMap(refs).flatMap(ref => "contract" in ref && Object.hasOwn(plan.external, ref.contract) ? [ref.contract] : []))].sort()

const saved = (targets: readonly Saved[], chainId: string, name: string) =>
  targets.find(entry => entry.contract === name && entry.chainId === chainId)

export function planStatus(plan: LivePlan, targets: readonly Saved[], chainId: string) {
  return plan.steps.map(step => {
    const names = [...new Set(refs(step).flatMap(ref => "contract" in ref ? [ref.contract] : []))]
    return {
      step,
      deployed: saved(targets, chainId, step.name),
      missing: names.filter(name => !Object.hasOwn(plan.external, name) && !saved(targets, chainId, name))
    }
  })
}

// Turn one step into the text a person would type into the form, so a live
// deployment goes through the same parsing and review as a manual one.
export function prepareStep(plan: LivePlan, step: PlanStep, targets: readonly Saved[], chainId: string,
  ask: { account: (index: number) => string, external: (name: string) => string }): Reviewed {
  const uses = new Map<string, Dependency>()
  const resolve = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(resolve)
    if (!reference(value)) return value
    if ("account" in value) return ask.account(value.account)
    const name = value.contract
    const target = saved(targets, chainId, name)
    const address = target?.address ?? (Object.hasOwn(plan.external, name) ? ask.external(name) : undefined)
    if (!address) throw Error("Deploy " + name + " on this chain first.")
    uses.set(name, { name, address, runtimeHash: target?.runtimeHash })
    return address
  }
  const args = (step.args ?? []).map(resolve).map(value => Array.isArray(value) ? JSON.stringify(value) : String(value))
  return { args, eth: units(step.valueWei ?? "0"), uses: [...uses.values()] }
}

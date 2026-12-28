import { deployContract, getAccounts, type Abi, type Address, type Hex } from "@tevm/effect"
import { decodeRevertReason, formatRevertReason } from "@tevm/effect/voltaire"
import { Effect, Schema } from "effect"
import { externalSource, findExternal, type External } from "./external.ts"
import type { artifacts, external } from "./generated.ts"
import { invalid, parse, validate, type Parameter } from "./inputs.ts"

// Compiled contracts plus the ones declared in contracts/external.json.
export type Contracts = typeof artifacts & typeof external
export type ContractName = keyof Contracts & string
export type Artifact = {
  abi: Abi, source: string, bytecode: Hex
  selectors: Readonly<Record<string, string>>
  slots: Readonly<Record<string, readonly string[]>>
  positions?: Readonly<Record<string, string>>
  notices: Readonly<Record<string, string>>
}
type Instance<T extends Record<string, Artifact>> = Omit<Artifact, "bytecode" | "abi"> & {
  name: keyof T & string, abi: T[keyof T]["abi"], address: Address, hash: Hex
}
// An external contract was never deployed here, so it has no creation hash.
export type Deployment = Omit<Instance<typeof artifacts>, "abi" | "name" | "hash"> & { name: ContractName, abi: Abi, hash?: Hex }
// The studio and the browser keep the exact generated ABI.
export type ProjectContract = Omit<Deployment, "abi"> & { abi: Contracts[ContractName]["abi"] }

const Step = Schema.Struct({
  name: Schema.String,
  from: Schema.optional(Schema.Int),
  args: Schema.optional(Schema.Array(Schema.Unknown)),
  valueWei: Schema.optional(Schema.String)
})
const Plan = Schema.Struct({ steps: Schema.Array(Step), includeRemaining: Schema.Boolean })

function resolve(value: unknown, accounts: readonly Address[], deployed: Map<string, Address>): unknown {
  if (Array.isArray(value)) return value.map(v => resolve(v, accounts, deployed))
  if (!value || typeof value !== "object") return value
  if (Object.keys(value).length === 1) {
    if ("contract" in value && typeof value.contract === "string") {
      const address = deployed.get(value.contract)
      if (!address) throw invalid("Deploy " + value.contract + " before referencing its address")
      return address
    }
    if ("account" in value && typeof value.account === "number" && Number.isInteger(value.account)) {
      const address = accounts[value.account]
      if (!address) throw invalid("Unknown local account " + value.account)
      return address
    }
  }
  throw invalid('Use an address reference like {"contract":"Token"} or {"account":0}')
}

const references = (value: unknown, names: readonly string[]): boolean => Array.isArray(value)
  ? value.some(v => references(v, names))
  : !!value && typeof value === "object" && Object.keys(value).length === 1 &&
    "contract" in value && typeof value.contract === "string" && names.includes(value.contract)

// The order in which a plan deploys, including contracts it leaves implicit.
export const deploymentOrder = (compiled: Readonly<Record<string, unknown>>, config: unknown) => Effect.gen(function* () {
  const plan = yield* Schema.decodeUnknownEffect(Plan)(config, { onExcessProperty: "error" }).pipe(
    Effect.mapError(error => Error("Invalid contracts/deploy.json. " + error.message)))
  const steps = [...plan.steps]
  const selected = new Set<string>()
  for (const { name } of steps) {
    if (!Object.hasOwn(compiled, name)) return yield* Effect.fail(Error("Unknown contract in contracts/deploy.json: " + name))
    if (selected.has(name)) return yield* Effect.fail(Error("Duplicate deployment for " + name))
    selected.add(name)
  }
  if (plan.includeRemaining) {
    for (const name of Object.keys(compiled)) if (!selected.has(name)) steps.push({ name })
  }
  return steps
})

// Resolve references against this chain only. A failed deployment stops the
// sequence, so no later step can accidentally receive an address from a prior run.
export function deployContracts<T extends Record<string, Artifact>>(compiled: T, config: unknown,
  known: readonly { name: string, address: Address }[] = [], absent: string[] = []) {
  return Effect.gen(function* () {
    const steps = yield* deploymentOrder(compiled, config)
    const accounts = yield* getAccounts()
    const addresses = new Map(known.map(({ name, address }) => [name, address]))
    const deployed: Instance<T>[] = []
    for (const step of steps) {
      const name = step.name as keyof T & string
      // Without its external contract this one cannot start here either. Leave
      // both out, so tests of the other contracts still run on an empty chain.
      if (references(step.args, absent)) {
        absent.push(name)
        continue
      }
      const { abi, source, bytecode, selectors, notices, slots } = compiled[name]
      const item = abi.find(entry => entry.type === "constructor")
      const inputs = (item?.inputs ?? []) as readonly Parameter[]
      const result = yield* Effect.gen(function* () {
        const from = accounts[step.from ?? 0]
        if (!from) return yield* Effect.fail(invalid("Unknown deployer account " + step.from))
        if (!/^0x(?:[0-9a-fA-F]{2})+$/.test(bytecode)) return yield* Effect.fail(invalid("Check library linking or omit this contract"))
        const args = yield* validate(() => {
          if ((step.args?.length ?? 0) !== inputs.length) {
            throw invalid("Expected " + inputs.length + " constructor arguments in contracts/deploy.json")
          }
          return inputs.map((param, i) => parse(param, resolve(step.args![i], accounts, addresses), i))
        })
        const amount = step.valueWei ?? "0"
        if (!/^\d{1,78}$/.test(amount) || BigInt(amount) >= 2n ** 256n) return yield* Effect.fail(invalid("Invalid valueWei"))
        const value = BigInt(amount)
        if (value && item?.stateMutability !== "payable") return yield* Effect.fail(invalid("Constructor is not payable"))
        const params = { from, value, abi, bytecode, args, gas: 12_000_000n }
        // ZEVM returns revert data on simulation. A mined failed creation
        // only has a failed status, so surface the reason before sending.
        if (item) yield* deployContract({ ...params, addToBlockchain: false }).pipe(
          Effect.catchTag("TransportError", error => {
            if (typeof error.data !== "string" || !error.data.startsWith("0x")) return Effect.fail(invalid(error.message))
            return decodeRevertReason(error.data, abi).pipe(Effect.flatMap(reason => Effect.fail(invalid(formatRevertReason(reason)))))
          })
        )
        return yield* deployContract(params)
      }).pipe(Effect.mapError(error => Error("Deployment failed for " + name + ". " + error.message)))
      if (!result.contractAddress || !result.txHash || result.receipt?.status !== "0x1") {
        return yield* Effect.fail(Error("Deployment failed for " + name + ". Check constructor arguments and gas."))
      }
      addresses.set(name, result.contractAddress)
      deployed.push({ name, abi, source, selectors, notices, slots, address: result.contractAddress, hash: result.txHash })
    }
    return deployed
  })
}

// Attach external contracts first, so a constructor can take their address.
export const deployProject = <T extends Record<string, Artifact>, E extends Readonly<Record<string, External>>>(
  compiled: T, config: unknown, external: E
) => Effect.gen(function* () {
  const { present, absent } = yield* findExternal(external)
  const deployed = yield* deployContracts(compiled, config, present, absent)
  const attached = present.map(({ name }) => ({ ...external[name], name, source: externalSource, slots: {}, notices: {} }))
  return { contracts: [...deployed, ...attached], absent }
})

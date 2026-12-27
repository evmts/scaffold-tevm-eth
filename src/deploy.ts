import { deployContract, getAccounts, type Abi, type Address, type Hex } from "@tevm/effect"
import { Effect } from "effect"
import { artifacts } from "./generated.ts"

export type ContractName = keyof typeof artifacts
export type Deployment = {
  name: ContractName, address: Address, abi: Abi, source: string, hash: Hex
  selectors: Readonly<Record<string, string>>
  slots: Readonly<Record<string, readonly string[]>>
  notices: Readonly<Record<string, string>>
}

// Contracts without a constructor deploy automatically. Enter constructor args
// here in Solidity order, e.g. { MyToken: ["Test", 1000n] }.
const constructors: Partial<Record<ContractName, readonly unknown[]>> = {}

export const deploy = Effect.gen(function* () {
  const [from] = yield* getAccounts()
  return yield* Effect.forEach(Object.keys(artifacts) as ContractName[], name =>
    Effect.gen(function* () {
      const { abi, source, bytecode, selectors, notices, slots } = artifacts[name]
      const result = yield* deployContract({ from, abi, bytecode, args: constructors[name], gas: 12_000_000n })
      if (!result.contractAddress || !result.txHash || result.receipt?.status !== "0x1") {
        return yield* Effect.fail(Error("Deployment failed for " + name))
      }
      return { name, abi, source, selectors, notices, slots, address: result.contractAddress, hash: result.txHash } satisfies Deployment
    }))
})

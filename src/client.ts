import type { Address, Hex } from "@tevm/effect"
import { Effect } from "effect"
import type { ContractName } from "./deploy.ts"
import { invalid, validate } from "./inputs.ts"
import { encodeArguments, type Args, type Arguments, type Lookup, type ReadName, type Reads, type Result, type WriteName, type Writes } from "./bindings.ts"
export type { ReadName, WriteName } from "./bindings.ts"
import { methodIndex } from "./signature.ts"
import type { Frame, Simulation } from "./simulation.ts"
import type { Fork } from "./fork.ts"
import { createStudio, type Studio } from "./studio.ts"

export type Confirmation = { hash: Hex, block: number, gas: number }
export type Preview<T> = { result: T, block: number, gas: bigint, trace: Frame, simulation: Simulation }

// Native clients run against the same serialized studio operations as the browser.
export function project(studio: Studio) {
  function contract<N extends ContractName>(name: N, from: Address = studio.accounts[0]) {
    const deployment = studio.contracts.find(c => c.name === name)
    if (!deployment) throw invalid(name + " is not available on this chain. Check contracts/deploy.json and contracts/external.json.")
    const { abi } = deployment
    function call<A>(mode: "read" | "simulate" | "write", method: string,
      args: Arguments) {
      return validate(() => {
        const encoded = encodeArguments(args, invalid)
        let index: number
        try { index = methodIndex(abi, method) }
        catch (error) { throw invalid((error as Error).message) }
        return { _tag: "Call", contract: name, from, mode, index, ...encoded }
      }).pipe(
        Effect.flatMap(studio.run),
        // The selected ABI and mode determine the studio response.
        Effect.map(response => response as A)
      )
    }
    return {
      address: deployment.address,
      read<M extends ReadName<N>>(method: M, ...args: Args<Lookup<Reads<N>, M>>) {
        return call<{ result: Result<Lookup<Reads<N>, M>> }>("read", method, args).pipe(Effect.map(r => r.result))
      },
      simulate<M extends WriteName<N>>(method: M, ...args: Args<Lookup<Writes<N>, M>>) {
        return call<Preview<Result<Lookup<Writes<N>, M>>>>("simulate", method, args)
      },
      write<M extends WriteName<N>>(method: M, ...args: Args<Lookup<Writes<N>, M>>) {
        return call<Confirmation>("write", method, args)
      }
    }
  }
  return { ...studio, contract }
}

// Provide chain(fork) from src/stack.ts to a project created on that fork.
export const createProject = (fork?: Fork) => createStudio(fork).pipe(Effect.map(project))
export const makeProject = createProject()

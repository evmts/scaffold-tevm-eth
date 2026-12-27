import type { Address, Hex } from "@tevm/effect"
import { Effect } from "effect"
import type { ContractName } from "./deploy.ts"
import type { artifacts } from "./generated.ts"
import { invalid, validate, type Method, type Parameter } from "./inputs.ts"
import { methodIndex } from "./signature.ts"
import type { Frame, Simulation } from "./simulation.ts"
import { makeStudio, type Studio } from "./studio.ts"
import { units } from "./units.ts"

// Voltaire returns bigint even for uint8 and positional arrays for structs.
// Match those runtime values, including nested arrays of tuples.
type Scalar<P extends Parameter, T extends string, Input extends boolean> =
  T extends "address" ? Address :
  T extends "bool" ? boolean :
  T extends "string" ? string :
  T extends `bytes${string}` ? Input extends true ? Hex : Uint8Array :
  T extends `${"int" | "uint"}${string}` ? Input extends true ? number | bigint : bigint :
  T extends "tuple" ? Values<NonNullable<P["components"]>, Input> : unknown

type ArrayOf<T, Dimensions extends string> = Dimensions extends `[${infer Size}]${infer Rest}`
  ? ArrayOf<Size extends `${infer N extends number}` ? readonly T[] & { length: N } : readonly T[], Rest>
  : T
type Value<P extends Parameter, Input extends boolean> = P["type"] extends `${infer T}[${infer D}`
  ? ArrayOf<Scalar<P, T, Input>, `[${D}`> : Scalar<P, P["type"], Input>
type Values<P extends readonly Parameter[], Input extends boolean> = {
  [I in keyof P]: Value<P[I], Input>
}

type Canonical<P extends Parameter> = P["type"] extends `tuple${infer D}`
  ? `(${Joined<NonNullable<P["components"]>>})${D}` : P["type"]
type Joined<P extends readonly Parameter[]> =
  P extends readonly [infer H extends Parameter, ...infer R extends Parameter[]]
    ? `${Canonical<H>}${R extends [] ? "" : `,${Joined<R>}`}` : ""
type Signature<F extends Method> = `${F["name"]}(${Joined<F["inputs"]>})`
type Functions<N extends ContractName> = Extract<typeof artifacts[N]["abi"][number], { type: "function" }>
type Methods<F extends Method, Mode extends string> = {
  [M in Extract<F, { stateMutability: Mode }> as Signature<M> |
    (Exclude<Extract<F, { name: M["name"] }>, M> extends never ? M["name"] : never)]: M
}
type Reads<N extends ContractName> = Methods<Functions<N>, "view" | "pure">
type Writes<N extends ContractName> = Methods<Functions<N>, "nonpayable" | "payable">
export type ReadName<N extends ContractName> = keyof Reads<N> & string
export type WriteName<N extends ContractName> = keyof Writes<N> & string
type Lookup<Table, K> = K extends keyof Table ? Table[K] : never
type Payment = { value: bigint }
type Args<F> = F extends Method ? F["stateMutability"] extends "payable"
  ? F["inputs"] extends readonly [] ? [args?: readonly [], options?: Payment] : [args: Values<F["inputs"], true>, options?: Payment]
  : F["inputs"] extends readonly [] ? [args?: readonly []] : [args: Values<F["inputs"], true>]
  : never
type Result<F> = F extends Method ? F["outputs"] extends readonly [] ? undefined :
  F["outputs"] extends readonly [infer P extends Parameter] ? Value<P, false> : Values<F["outputs"], false> : never

export type Confirmation = { hash: Hex, block: number, gas: number }
export type Preview<T> = { result: T, block: number, gas: bigint, trace: Frame, simulation: Simulation }

// Reuse the same schema, overload resolution, simulation, gas estimate and
// serialization lock as the UI. No server or JSON-RPC connection is needed.
function argument(value: unknown) {
  const scalar = (v: unknown) => {
    if (typeof v === "number" && !Number.isSafeInteger(v)) throw invalid("Use a bigint for large integers")
    return typeof v === "bigint" ? String(v) : v
  }
  return Array.isArray(value) ? JSON.stringify(value, (_, v) => scalar(v)) : String(scalar(value))
}

export function project(studio: Studio) {
  function contract<N extends ContractName>(name: N, from: Address = studio.accounts[0]) {
    const deployment = studio.contracts.find(c => c.name === name)
    if (!deployment) throw invalid(name + " is not deployed. Check contracts/deploy.json.")
    const { abi } = deployment
    function call<A>(mode: "read" | "simulate" | "write", method: string,
      [args = [], options]: [args?: readonly unknown[], options?: Payment]) {
      return validate(() => {
        const value = options?.value ?? 0n
        if (typeof value !== "bigint" || value < 0n) throw invalid("Use a nonnegative bigint for wei")
        let index: number
        try { index = methodIndex(abi, method) }
        catch (error) { throw invalid((error as Error).message) }
        return { _tag: "Call", contract: name, from, mode, index, args: args.map(argument), value: units(value) }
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

export const makeProject = makeStudio.pipe(Effect.map(project))

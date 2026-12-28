import type { Address, Hex } from "@tevm/effect"
import type { ContractName } from "./deploy.ts"
import type { artifacts } from "./generated.ts"
import type { Method, Parameter } from "./parameters.ts"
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
export type Reads<N extends ContractName> = Methods<Functions<N>, "view" | "pure">
export type Writes<N extends ContractName> = Methods<Functions<N>, "nonpayable" | "payable">
export type ReadName<N extends ContractName> = keyof Reads<N> & string
export type WriteName<N extends ContractName> = keyof Writes<N> & string
export type Lookup<Table, K> = K extends keyof Table ? Table[K] : never
export type Payment = { value: bigint }
export type Args<F> = F extends Method ? F["stateMutability"] extends "payable"
  ? F["inputs"] extends readonly [] ? [args?: readonly [], options?: Payment] : [args: Values<F["inputs"], true>, options?: Payment]
  : F["inputs"] extends readonly [] ? [args?: readonly []] : [args: Values<F["inputs"], true>]
  : never
export type Result<F> = F extends Method ? F["outputs"] extends readonly [] ? undefined :
  F["outputs"] extends readonly [infer P extends Parameter] ? Value<P, false> : Values<F["outputs"], false> : never

// The local HTTP boundary serializes every integer and byte sequence
// without rounding. Preserve tuples, fixed lengths and function outputs.
export type Wire<T> = T extends Uint8Array ? Hex : T extends bigint ? string :
  T extends readonly unknown[] ? "0" extends keyof T ? { [I in keyof T]: Wire<T[I]> } :
    readonly Wire<T[number]>[] & { readonly length: T["length"] } : T

type Events<N extends ContractName> = Extract<typeof artifacts[N]["abi"][number], { type: "event", anonymous: false }>
// A bare name cannot identify the argument shape of overloaded events.
type UniqueName<I extends { name: string }, All = I> = I extends unknown
  ? Exclude<Extract<All, { name: I["name"] }>, I> extends never ? I["name"] : never
  : never
export type EventName<N extends ContractName> = UniqueName<Events<N>>
type EventInputs<N extends ContractName, E extends EventName<N>> = Extract<Events<N>, { name: E }>["inputs"][number]
export type FieldName<N extends ContractName, E extends EventName<N>> = Exclude<
  Extract<EventInputs<N, E>, { indexed: true }>["name"], ""
>
type TopicValue<P extends Parameter> = P extends { indexed: true, type: "bytes" | "string" | `tuple${string}` | `${string}[]` | `${string}[${number}]` }
  ? Hex : Wire<Value<P, false>>
export type EventArgs<N extends ContractName, E extends EventName<N>> = {
  readonly [P in EventInputs<N, E> as Exclude<P["name"], "">]: TopicValue<P>
}

export type Arguments = [args?: readonly unknown[], options?: Payment]

export function encodeArguments([args = [], options]: Arguments, invalid: (reason: string) => Error) {
  const value = options?.value ?? 0n
  if (typeof value !== "bigint" || value < 0n) throw invalid("Use a nonnegative bigint for wei")
  const scalar = (v: unknown) => {
    if (typeof v === "number" && !Number.isSafeInteger(v)) throw invalid("Use a bigint for large integers")
    return typeof v === "bigint" ? String(v) : v
  }
  const encoded = args.map(v => Array.isArray(v) ? JSON.stringify(v, (_, item) => scalar(item)) : String(scalar(v)))
  return { args: encoded, value: units(value) }
}

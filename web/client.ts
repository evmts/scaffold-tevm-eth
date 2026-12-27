import { methodIndex } from "./signature.ts"
import { Hex } from "@tevm/voltaire/Hex"
import { Effect, Schedule, Schema, Stream } from "effect"
import { Abi, Address } from "voltaire-effect/primitives"
import type { Command } from "../src/inputs.ts"
import type { BuildIssue } from "../src/server.ts"
import type { Inspection } from "../src/history.ts"
import type { State } from "../src/studio.ts"
import type { ContractName } from "../src/deploy.ts"
import type { artifacts } from "../src/generated.ts"

export type Session = State & { session: string }
export type ResponseData = { hash?: string, block?: number, gas?: string | number, result?: unknown, trace?: unknown }
type FunctionItem<N extends ContractName> = Extract<typeof artifacts[N]["abi"][number], { type: "function" }>
type BareName<N extends ContractName, M extends "read" | "write"> = Extract<FunctionItem<N>,
  { stateMutability: M extends "read" ? "pure" | "view" : "nonpayable" | "payable" }>["name"]

type Name<N extends ContractName, M extends "read" | "write"> = BareName<N, M> |
  Extract<keyof typeof artifacts[N]["selectors"], `${BareName<N, M>}(${string})`>

export const checksum = (address: string) => {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return Effect.fail(Error("Invalid Ethereum address"))
  return Address.from(address).pipe(
    Effect.flatMap(Schema.encode(Address.Checksummed)),
    Effect.mapError(() => Error("Invalid Ethereum address")),
    Effect.flatMap(checked => /[a-f]/.test(address) && /[A-F]/.test(address) && checked !== address
      ? Effect.fail(Error("Invalid address checksum")) : Effect.succeed(checked))
  )
}

const request = <A>(url: string, command?: Command, session?: string) => Effect.tryPromise({
  try: async signal => {
    const response = await fetch(url, {
      signal, method: command ? "POST" : "GET",
      headers: command ? { "content-type": "application/json", "if-match": '"' + session + '"' } : {},
      body: command && JSON.stringify(command)
    })
    const payload = await response.json()
    if (!response.ok) throw Error(payload.error || response.statusText)
    return payload as A
  },
  catch: error => error instanceof Error ? error : Error("ZEVM is offline")
}).pipe(Effect.timeout("15 seconds"))

export const stateFor = (account = "") =>
  request<Session>("/api/state" + (account ? "?account=" + encodeURIComponent(account) : ""))
export const state = stateFor()
export const command = (session: Session, cmd: Command) => request<ResponseData>("/api", cmd, session.session)
export const versions = Stream.repeatEffectWithSchedule(
  Effect.either(request<Pick<Session, "session" | "revision"> & { issues: BuildIssue[] }>("/api/version")),
  Schedule.spaced("1 second")
)

// Typed contract names and methods come from the generated Solidity artifacts.
export function contract<N extends ContractName>(session: Session, name: N, from: string) {
  const deployment = session.contracts.find(c => c.name === name)!
  const call = (mode: "read" | "write" | "simulate", method: string, args: string[], value: string) =>
    Effect.try({ try: () => methodIndex(deployment.abi, method), catch: cause => cause as Error }).pipe(
      Effect.flatMap(index => command(session, { _tag: "Call", contract: name, from, mode, args, value, index }))
    )
  return {
    ...deployment,
    read: (method: Name<N, "read">, args: string[] = []) => call("read", method, args, "0"),
    simulate: (method: Name<N, "write">, args: string[] = [], value = "0") => call("simulate", method, args, value),
    write: (method: Name<N, "write">, args: string[] = [], value = "0") => call("write", method, args, value),
    events: session.logs[name].items
  }
}

// Use the browser's Voltaire codec to inspect actual calldata, independent of the form.
type AbiInput = Parameters<typeof Abi.decodeFunction>[0]
type CallData = `0x${string}`
export const decodeInput = (abi: AbiInput, input: CallData) =>
  Effect.try(() => Hex.from(input)).pipe(
    Effect.flatMap(bytes => Abi.decodeFunction(abi, bytes)),
    Effect.map(({ name, params }) => ({ method: name, params }))
  )

export const inspectTransaction = (session: Session, query: string) => Effect.gen(function* () {
  const { result } = yield* command(session, { _tag: "Inspect", query })
  const value = result as Inspection
  if ("balanceWei" in value) return { type: "account" as const, value }
  if (!("transaction" in value)) return { type: "block" as const, value }
  const tx = value.transaction
  const target = session.contracts.find(contract => contract.address === tx?.to)
  const call = target && tx
    ? yield* decodeInput(target.abi, tx.input).pipe(Effect.orElseSucceed(() => undefined))
    : undefined
  return { type: "receipt" as const, value, call }
})

export type Detail = Effect.Effect.Success<ReturnType<typeof inspectTransaction>>

import { methodIndex } from "../src/signature.ts"
import { Effect, Schedule, Stream } from "effect"
import type { Command } from "../src/inputs.ts"
import type { BuildIssue } from "../src/server.ts"
import type { Simulation } from "../src/simulation.ts"
import type { Inspection } from "../src/history.ts"
import type { State } from "../src/studio.ts"
import type { ContractName } from "../src/deploy.ts"
import type { ReadName, WriteName } from "../src/client.ts"

export type Session = State & { session: string }
export type ResponseData = { hash?: string, block?: number, gas?: string | number, result?: unknown, trace?: unknown, simulation?: Simulation }

// Load the browser-side Voltaire Effect codecs on first use. The initial
// wallet label is already checksummed by the local Tevm server.
const codecs = Effect.tryPromise({
  try: () => import("./codec.ts"),
  catch: () => Error("Could not load the Voltaire codecs. Reload and try again.")
})
export const checksum = (address: string) => codecs.pipe(Effect.flatMap(m => m.checksum(address)))
export const decodeInput = (...args: Parameters<typeof import("./codec.ts").decodeInput>) =>
  codecs.pipe(Effect.flatMap(m => m.decodeInput(...args)))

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

// The optional playground is selected by its runtime ABI. Its presence
// must never be a type requirement for projects using a different contract.
export function methodCall(session: Session, name: string, from: string, mode: "read" | "write" | "simulate",
  method: string, args: string[], value = "0") {
  return Effect.try({
    try() {
      const deployment = session.contracts.find(c => c.name === name)
      if (!deployment) throw Error(name + " is not deployed. Check contracts/deploy.json.")
      return methodIndex(deployment.abi, method)
    },
    catch: cause => cause as Error
  }).pipe(Effect.flatMap(index => command(session, { _tag: "Call", contract: name, from, mode, args, value, index })))
}

// Typed contract names and methods come from the generated Solidity artifacts.
export function contract<N extends ContractName>(session: Session, name: N, from: string) {
  const deployment = session.contracts.find(c => c.name === name)
  if (!deployment) throw Error(name + " is not deployed. Check contracts/deploy.json.")
  const call = (mode: "read" | "write" | "simulate", method: string, args: string[], value: string) =>
    methodCall(session, name, from, mode, method, args, value)
  return {
    ...deployment,
    read: (method: ReadName<N>, args: string[] = []) => call("read", method, args, "0"),
    simulate: (method: WriteName<N>, args: string[] = [], value = "0") => call("simulate", method, args, value),
    write: (method: WriteName<N>, args: string[] = [], value = "0") => call("write", method, args, value),
    events: session.logs[name].items
  }
}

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

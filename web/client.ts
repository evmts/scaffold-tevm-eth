import { methodIndex } from "../src/signature.ts"
import { Effect, Either, Option, Stream } from "effect"
import type { Command } from "../src/inputs.ts"
import type { BuildIssue } from "../src/server.ts"
import type { Simulation } from "../src/simulation.ts"
import type { Inspection } from "../src/history.ts"
import type { State } from "../src/studio.ts"
import type { ContractName } from "../src/deploy.ts"
import type { Confirmation, Preview } from "../src/client.ts"
import { encodeArguments, type Args, type Arguments, type Lookup, type ReadName, type Reads, type Result, type Wire, type WriteName, type Writes } from "../src/bindings.ts"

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
      headers: command ? { "content-type": "application/json", "if-match": '"' + session + '"' } : session ? { "x-scaffold-contracts": session } : {},
      body: command && JSON.stringify(command)
    })
    const payload = await response.json()
    if (!response.ok) throw Error(payload.error || response.statusText)
    return payload as A
  },
  catch: error => error instanceof Error ? error : Error("ZEVM is offline")
}).pipe(Effect.timeout("15 seconds"))

export const stateFor = (account = "", previous?: Session) =>
  request<Omit<Session, "contracts"> & { contracts?: Session["contracts"] }>(
    "/api/state" + (account ? "?account=" + encodeURIComponent(account) : ""), undefined, previous?.session
  ).pipe(Effect.flatMap(next => {
    const contracts = next.contracts ?? (previous?.session === next.session ? previous.contracts : undefined)
    return contracts ? Effect.succeed({ ...next, contracts }) : Effect.fail(Error("Missing deployments. Refresh this page."))
  }))
export const state = stateFor()
export const command = (session: Session, cmd: Command) => request<ResponseData>("/api", cmd, session.session)
// Suspend background subscriptions without slowing explicit commands or
// exports. The initial tick on return collapses any number of missed ticks.
export const nextPoll = (delay: number) => Effect.suspend(() => {
  if (typeof document === "undefined") return delay ? Effect.sleep(delay) : Effect.void
  return Effect.promise<void>(signal => new Promise(resolve => {
    let timer: ReturnType<typeof setTimeout> | undefined
    function finish() {
      clearTimeout(timer)
      signal.removeEventListener("abort", finish)
      document.removeEventListener("visibilitychange", visibility)
      resolve()
    }
    function visibility() {
      if (document.hidden) clearTimeout(timer)
      else finish()
    }
    document.addEventListener("visibilitychange", visibility)
    signal.addEventListener("abort", finish, { once: true })
    if (!document.hidden) {
      if (delay) timer = setTimeout(visibility, delay)
      else finish()
    }
  }))
})

const version = request<Pick<Session, "session" | "revision"> & { issues: BuildIssue[] }>("/api/version")
export const versions = Stream.unfoldEffect(0, delay => Effect.gen(function* () {
  yield* nextPoll(delay)
  const status = yield* Effect.either(version)
  const next = Either.isLeft(status) ? Math.min(8000, Math.max(1000, delay * 2)) : 1000
  return Option.some([status, next] as const)
}))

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

export const parseInputs = (...args: Parameters<typeof import("./codec.ts").parseInputs>) =>
  codecs.pipe(Effect.flatMap(m => m.parseInputs(...args)))

export function preparedCall(session: Session, name: string, from: string, mode: "read" | "simulate" | "write",
  method: string, input: Arguments) {
  return Effect.try({
    try: () => encodeArguments(input, message => Error(message)),
    catch: cause => cause as Error
  }).pipe(
    Effect.flatMap(({ args, value }) => methodCall(session, name, from, mode, method, args, value))
  )
}

// Typed contract names and methods come from the generated Solidity artifacts.
export function contract<N extends ContractName>(session: Session, name: N, from: string) {
  const deployment = session.contracts.find(c => c.name === name)
  if (!deployment) throw Error(name + " is not deployed. Check contracts/deploy.json.")
  const call = <A>(mode: "read" | "write" | "simulate", method: string, args: Arguments) =>
    preparedCall(session, name, from, mode, method, args).pipe(Effect.map(response => response as A))
  return {
    ...deployment,
    read<M extends ReadName<N>>(method: M, ...args: Args<Lookup<Reads<N>, M>>) {
      return call<{ result: Wire<Result<Lookup<Reads<N>, M>>>, block: number }>("read", method, args)
    },
    simulate<M extends WriteName<N>>(method: M, ...args: Args<Lookup<Writes<N>, M>>) {
      type Output = Wire<Result<Lookup<Writes<N>, M>>>
      return call<Omit<Preview<Output>, "gas"> & { gas: string }>("simulate", method, args)
    },
    write<M extends WriteName<N>>(method: M, ...args: Args<Lookup<Writes<N>, M>>) {
      return call<Confirmation>("write", method, args)
    },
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

// A starter can supply one application screen alongside Debug and Explorer.
// The studio owns the account, connection state, simulations and receipts.
export type Extension = {
  title: string
  contract: string
  mount: (root: HTMLElement, session: Session, from: string,
    submit: (task: ReturnType<typeof command>, write: boolean) => void) => () => void
}

export type Detail = Effect.Effect.Success<ReturnType<typeof inspectTransaction>>

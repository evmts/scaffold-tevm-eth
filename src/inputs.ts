import { parseEth } from "./units.ts"
import { Data, Effect, Schema } from "effect"
import { Address } from "@tevm/voltaire/Address"
import { toBytes } from "@tevm/voltaire/Hex"
import type { Address as Account } from "@tevm/effect"

const sender = { from: Schema.String }
export const Command = Schema.TaggedUnion({
  Call: {
    ...sender,
    contract: Schema.String,
    index: Schema.Int,
    mode: Schema.Literals(["read", "simulate", "write"]),
    args: Schema.Array(Schema.String),
    value: Schema.String
  },
  Quote: { ...sender, to: Schema.String, value: Schema.String },
  Transfer: { ...sender, to: Schema.String, value: Schema.String, feeCap: Schema.optional(Schema.String) },
  Fund: { to: Schema.String },
  Mine: {},
  Advance: { seconds: Schema.Int },
  Snapshot: {},
  Revert: {},
  History: {
    list: Schema.Literals(["blocks", "transactions", "events"]), contract: Schema.String,
    cursor: Schema.String, epoch: Schema.Int,
    kind: Schema.optional(Schema.Literals(["Deploy", "Call", "Transfer"])),
    address: Schema.optional(Schema.String), event: Schema.optional(Schema.String)
  },
  Inspect: { query: Schema.String }
})
export type Command = typeof Command.Type

export class InputError extends Data.TaggedError("InputError")<{ message: string }> {}
export const invalid = (message: string) => new InputError({ message })

export function account(text: string): Account {
  if (!/^0x[0-9a-fA-F]{40}$/.test(text) || !Address.isValid(text)) throw invalid("Enter a 20-byte address")
  if (/[a-f]/.test(text) && /[A-F]/.test(text) && !Address.isValidChecksum(text)) throw invalid("Invalid address checksum")
  return Address.toHex(Address.from(text))
}

export function ether(text: string) {
  const wei = parseEth(text)
  if (wei === undefined) throw invalid("Enter ETH with at most 18 decimal places")
  return wei
}

export type Parameter = { name: string, type: string, components?: readonly Parameter[] }
export type Method = { type: "function", name: string, stateMutability: string, inputs: readonly Parameter[], outputs: readonly Parameter[] }

export function parse(param: Parameter, raw: unknown): unknown {
  const { type, name } = param
  const array = /^(.+)\[(\d*)\]$/.exec(type)
  if (array || type === "tuple") {
    const list = typeof raw === "string" ? JSON.parse(raw) : raw
    const length = array ? array[2] : param.components?.length
    if (!Array.isArray(list) || (length !== "" && Number(length) !== list.length)) {
      throw invalid("Expected a JSON array matching " + type)
    }
    return list.map((v, i) => parse(array ? { ...param, type: array[1] } : param.components![i], v))
  }
  if (type === "string" && typeof raw === "string") return raw
  if (type === "address") return account(String(raw))
  if (type === "bool" && ["true", "false"].includes(String(raw))) return String(raw) === "true"
  const integer = /^(u?)int(\d*)$/.exec(type)
  if (integer && /^-?\d{1,78}$/.test(String(raw)) && (typeof raw === "string" || Number.isSafeInteger(raw))) {
    const value = BigInt(String(raw))
    const bound = 1n << BigInt(Number(integer[2] || 256) - (integer[1] ? 0 : 1))
    if (value >= (integer[1] ? 0n : -bound) && value < bound) return value
  }
  const bytes = /^bytes(\d*)$/.exec(type)
  if (bytes && typeof raw === "string" && /^0x([0-9a-f]{2})*$/i.test(raw)) {
    const value = toBytes(raw as Account)
    if (!bytes[1] || value.length === Number(bytes[1])) return value
  }
  throw invalid("Invalid " + type + " for " + (name || "argument"))
}

export const validate = <A>(check: () => A) => Effect.try({
  try: check,
  catch: error => error instanceof InputError ? error : invalid("Invalid argument. Use JSON arrays for arrays and tuples.")
})

export const parameters = (fn: Method, args: readonly string[]) => validate(() => {
  if (args.length !== fn.inputs.length) throw invalid("Wrong argument count")
  return fn.inputs.map((param, i) => parse(param, args[i]))
})

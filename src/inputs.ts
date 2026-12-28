import { parseParameter, type Parameter, type Method } from "./parameters.ts"
export type { Parameter, Method } from "./parameters.ts"
import { parseEth } from "./units.ts"
import { Data, Effect, Schema } from "effect"
import { Address } from "@tevm/voltaire/Address"
import { toBytes } from "@tevm/voltaire/Hex"
import type { Address as Account } from "@tevm/effect"

const sender = { from: Schema.String }
const logFilter = {
  event: Schema.optional(Schema.String), field: Schema.optional(Schema.String), match: Schema.optional(Schema.String)
}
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
    address: Schema.optional(Schema.String), ...logFilter
  },
  Feed: {
    contract: Schema.String, offset: Schema.Int, epoch: Schema.Int, through: Schema.optional(Schema.Int), ...logFilter
  },
  Storage: {
    address: Schema.String, slot: Schema.String, epoch: Schema.Int, key: Schema.String,
    layout: Schema.Literals(["direct", "address", "dynamic"])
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

export const parse = (param: Parameter, raw: unknown, index = 0) =>
  parseParameter({ account, toBytes, invalid }, param, raw, param.name || "Argument " + (index + 1))

export const validate = <A>(check: () => A) => Effect.try({
  try: check,
  catch: error => error instanceof InputError ? error : invalid("Invalid argument. Use JSON arrays for arrays and tuples.")
})

export const parameters = (fn: Method, args: readonly string[]) => validate(() => {
  if (args.length !== fn.inputs.length) throw invalid("Wrong argument count")
  return fn.inputs.map((param, i) => parse(param, args[i], i))
})

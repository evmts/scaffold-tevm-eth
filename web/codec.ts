import { Address as EvmAddress } from "@tevm/voltaire/Address"
import { parseParameter, type Method } from "../src/parameters.ts"
import { Hex } from "@tevm/voltaire/Hex"
import { Effect, Schema } from "effect"
import { Abi, Address } from "voltaire-effect/primitives"

export const checksum = (address: string) => {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return Effect.fail(Error("Invalid Ethereum address"))
  return Address.from(address).pipe(
    Effect.flatMap(Schema.encode(Address.Checksummed)),
    Effect.mapError(() => Error("Invalid Ethereum address")),
    Effect.flatMap(checked => /[a-f]/.test(address) && /[A-F]/.test(address) && checked !== address
      ? Effect.fail(Error("Invalid address checksum")) : Effect.succeed(checked))
  )
}

// Use the browser's Voltaire codec to inspect actual calldata, independent of the form.
type AbiInput = Parameters<typeof Abi.decodeFunction>[0]
type CallData = `0x${string}`
export const decodeInput = (abi: AbiInput, input: CallData) =>
  Effect.try(() => Hex.from(input)).pipe(
    Effect.flatMap(bytes => Abi.decodeFunction(abi, bytes)),
    Effect.map(({ name, params }) => ({ method: name, params }))
  )

const codec = {
  invalid: (message: string) => Error(message),
  account(value: string) {
    if (!/^0x[\da-fA-F]{40}$/.test(value)) throw Error("Invalid Ethereum address")
    if (/[a-f]/.test(value) && /[A-F]/.test(value) && !EvmAddress.isValidChecksum(value)) throw Error("Invalid address checksum")
    return value
  },
  toBytes: Hex.toBytes
}

export const parseInputs = (fn: Method, args: readonly string[]) => Effect.try({
  try: () => {
    if (args.length !== fn.inputs.length) throw Error("Wrong argument count")
    return fn.inputs.map((param, i) => {
      try { return parseParameter(codec, param, args[i], param.name || "Argument " + (i + 1)) }
      catch (error) { throw Object.assign(error as Error, { argument: i }) }
    })
  },
  catch: e => e as Error
})

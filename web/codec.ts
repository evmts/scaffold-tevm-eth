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

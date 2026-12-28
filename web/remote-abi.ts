import { Hex } from "@tevm/voltaire/Hex"
import { Effect } from "effect"
import { Abi } from "voltaire-effect/primitives"
import type { Method } from "../src/parameters.ts"
import type { Call } from "./interface.ts"
export { readOnly, parseAbi, type Call } from "./interface.ts"
import { parseEth } from "../src/units.ts"
import { checksum, parseInputs } from "./codec.ts"

type VoltaireAbi = Parameters<typeof Abi.encodeFunctionData>[0]

export function encodeCall(call: Call) {
  return Effect.gen(function* () {
    const { fn, eth, args, bytecode } = call
    const value = parseEth(eth)
    if (value === undefined || value !== 0n && fn.stateMutability !== "payable") {
      return yield* Effect.fail(Error("Invalid ETH value. Only payable methods accept a payment."))
    }
    const deploy = fn.name === "constructor"
    if (deploy !== (bytecode !== undefined) || bytecode !== undefined && !/^0x(?:[\da-fA-F]{2})+$/.test(bytecode)) {
      return yield* Effect.fail(Error("Use a compiled constructor for a deployment"))
    }
    const to = call.address === undefined ? undefined : yield* checksum(call.address)
    const values = yield* parseInputs(fn, args)
    // An ABI constructor uses the same parameter encoding as a function
    // without its four-byte selector. Isolate overloads by encoding one item.
    const encoded = yield* Abi.encodeFunctionData([fn] as VoltaireAbi, fn.name, values)
    const data = bytecode === undefined ? encoded : bytecode + encoded.slice(10)
    return { ...(to ? { to } : {}), data, value: "0x" + value.toString(16) }
  })
}

export function decodeOutput(fn: Method, raw: string) {
  if (fn.name === "constructor" || !fn.outputs.length) return Effect.succeed([] as readonly unknown[])
  return Effect.try(() => Hex.from(raw)).pipe(
    Effect.flatMap(bytes => Abi.decodeFunctionResult([fn] as VoltaireAbi, fn.name, bytes))
  )
}

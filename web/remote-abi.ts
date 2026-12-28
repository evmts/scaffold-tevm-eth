import { Address } from "@tevm/voltaire/Address"
import { Hex } from "@tevm/voltaire/Hex"
import { Effect } from "effect"
import { Abi } from "voltaire-effect/primitives"
import { parseParameter, type Method } from "../src/parameters.ts"
import type { Call } from "./interface.ts"
export { readOnly, parseAbi, type Call } from "./interface.ts"
import { parseEth } from "../src/units.ts"
import { checksum } from "./codec.ts"

type VoltaireAbi = Parameters<typeof Abi.encodeFunctionData>[0]
const codec = {
  invalid: (message: string) => Error(message),
  account(value: string) {
    if (!/^0x[\da-fA-F]{40}$/.test(value)) throw Error("Invalid Ethereum address")
    if (/[a-f]/.test(value) && /[A-F]/.test(value) && !Address.isValidChecksum(value)) throw Error("Invalid address checksum")
    return value
  },
  toBytes: Hex.toBytes
}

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
    const values = yield* Effect.try({
      try: () => {
        if (args.length !== fn.inputs.length) throw Error("Wrong argument count")
        return fn.inputs.map((param, i) => parseParameter(codec, param, args[i]))
      },
      catch: e => e instanceof SyntaxError ? Error("Use a JSON array for arrays and tuples") : e as Error
    })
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

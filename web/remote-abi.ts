import { Address } from "@tevm/voltaire/Address"
import { Hex } from "@tevm/voltaire/Hex"
import { Effect } from "effect"
import { Abi } from "voltaire-effect/primitives"
import { parseParameter, type Method, type Parameter } from "../src/parameters.ts"
import { signature } from "../src/signature.ts"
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

const identifier = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/
function parameters(list: unknown, depth = 0): Parameter[] {
  if (!Array.isArray(list) || list.length > 128 || depth > 12) throw Error("Invalid ABI parameter list")
  return list.map(p => {
    const { type, name = "" } = p ?? {}
    if (typeof type !== "string" || typeof name !== "string" || name && !identifier.test(name)) {
      throw Error("Invalid ABI parameter")
    }
    const base = type.split("[")[0]
    const width = Number(base.match(/\d+$/)?.[0])
    const valid = ["address", "bool", "string", "tuple", "bytes"].includes(base)
      || /^u?int[1-9]\d{0,2}$/.test(base) && width <= 256 && width % 8 === 0
      || /^bytes[1-9]\d?$/.test(base) && width <= 32
    if (!valid || !/^(\[([1-9]\d{0,3})?\]){0,8}$/.test(type.slice(base.length))) {
      throw Error("Unsupported ABI type " + type)
    }
    return { name, type, ...(base === "tuple" ? { components: parameters(p.components, depth + 1) } : {}) }
  })
}

export function parseAbi(input: unknown): Method[] {
  if (!Array.isArray(input) || input.length > 1024) throw Error("Paste a JSON ABI array")
  const seen = new Set<string>()
  return input.flatMap(item => {
    if (item?.type !== "function" && item?.type !== "constructor") return []
    const { type, stateMutability } = item
    const name = type === "constructor" ? "constructor" : item.name
    if (typeof name !== "string" || !identifier.test(name) || type === "function" && name === "constructor"
      || !["nonpayable", "payable", ...(type === "function" ? ["view", "pure"] : [])].includes(stateMutability)) {
      throw Error("Invalid ABI method name or state mutability")
    }
    const method: Method = { type: "function", name, stateMutability, inputs: parameters(item.inputs),
      outputs: type === "constructor" ? [] : parameters(item.outputs) }
    const key = type === "constructor" ? name : signature(method)
    if (seen.has(key)) throw Error("Duplicate ABI entry " + key)
    seen.add(key)
    return [method]
  })
}

export const readOnly = (fn: Method) => ["view", "pure"].includes(fn.stateMutability)
export type Call = {
  fn: Method
  args: readonly string[]
  eth: string
} & ({ address: string, bytecode?: undefined } | { address?: undefined, bytecode: string })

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

import type { Method, Parameter } from "../src/parameters.ts"
import { signature } from "../src/signature.ts"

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
} & ({ address: string, bytecode?: undefined, runtimeHash?: string } | { address?: undefined, bytecode: string, runtimeHash?: undefined })

import type { Parameter } from "./inputs.ts"

type FunctionItem = { name: string, inputs: readonly Parameter[] }

type TypeRef = { type: string, components?: readonly TypeRef[] }

export function solidityType(parameter: TypeRef): string {
  if (!parameter.type.startsWith("tuple")) return parameter.type
  const components = (parameter.components ?? []).map(solidityType).join(",")
  return "(" + components + ")" + parameter.type.slice(5)
}

export const signature = (fn: FunctionItem) =>
  fn.name + "(" + fn.inputs.map(solidityType).join(",") + ")"

// Resolve by the exact ABI signature when a bare name would be ambiguous.
export function methodIndex(abi: readonly ({ type: "function" } & FunctionItem | { type: "event" | "error" | "constructor" | "receive" | "fallback" })[], method: string) {
  const matches = abi.flatMap((item, index) => {
    if (item.type !== "function" || item.name !== method && signature(item) !== method) return []
    return [index]
  })
  if (!matches.length) throw Error("Unknown method " + method)
  if (matches.length > 1) throw Error("Use the full Solidity signature for overloaded method " + method)
  return matches[0]
}

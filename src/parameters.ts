export type Parameter = { name: string, type: string, components?: readonly Parameter[] }
export type Method = { type: "function", name: string, stateMutability: string, inputs: readonly Parameter[], outputs: readonly Parameter[] }

type Codec = {
  account: (value: string) => string
  toBytes: (value: `0x${string}`) => Uint8Array
  invalid: (message: string) => Error
}

// Shared by the native project and the static wallet app. Each runtime
// supplies its pinned Voltaire codecs and its own error type.
export function parseParameter(codec: Codec, param: Parameter, raw: unknown): unknown {
  const { account, toBytes, invalid } = codec
  const { type, name } = param
  const array = /^(.+)\[(\d*)\]$/.exec(type)
  if (array || type === "tuple") {
    const list = typeof raw === "string" ? JSON.parse(raw) : raw
    const length = array ? array[2] : param.components?.length
    if (!Array.isArray(list) || (length !== "" && Number(length) !== list.length)) {
      throw invalid("Expected a JSON array matching " + type)
    }
    return list.map((v, i) => parseParameter(codec, array ? { ...param, type: array[1] } : param.components![i], v))
  }
  if (type === "string" && typeof raw === "string") return raw
  if (type === "address" && typeof raw === "string") return account(raw)
  if (type === "bool" && (typeof raw === "string" || typeof raw === "boolean") && ["true", "false"].includes(String(raw))) return String(raw) === "true"
  const integer = /^(u?)int(\d*)$/.exec(type)
  if (integer && /^-?\d{1,78}$/.test(String(raw)) && (typeof raw === "string" || Number.isSafeInteger(raw))) {
    const value = BigInt(String(raw))
    const bound = 1n << BigInt(Number(integer[2] || 256) - (integer[1] ? 0 : 1))
    if (value >= (integer[1] ? 0n : -bound) && value < bound) return value
  }
  const bytes = /^bytes(\d*)$/.exec(type)
  if (bytes && typeof raw === "string" && /^0x([0-9a-f]{2})*$/i.test(raw)) {
    const value = toBytes(raw as `0x${string}`)
    if (!bytes[1] || value.length === Number(bytes[1])) return value
  }
  throw invalid("Invalid " + type + " for " + (name || "argument"))
}

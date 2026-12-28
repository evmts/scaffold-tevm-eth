export type Parameter = { name: string, type: string, components?: readonly Parameter[] }
export type Method = { type: "function", name: string, stateMutability: string, inputs: readonly Parameter[], outputs: readonly Parameter[] }

type Codec = {
  account: (value: string) => string
  toBytes: (value: `0x${string}`) => Uint8Array
  invalid: (message: string) => Error
}

// Shared by the native project and the static wallet app. Each runtime
// supplies its pinned Voltaire codecs and its own error type.
export function parseParameter(codec: Codec, param: Parameter, raw: unknown, path = param.name || "argument"): unknown {
  const { type } = param
  const invalid = (hint: string) => codec.invalid(path + " (" + type + ") · " + hint)
  const array = /^(.+)\[(\d*)\]$/.exec(type)
  if (array || type === "tuple") {
    let list = raw
    if (typeof list === "string") {
      try { list = JSON.parse(list) }
      catch { throw invalid('Use a JSON array. Put strings and large integers in double quotes.') }
    }
    if (!Array.isArray(list)) throw invalid("Expected a JSON array.")
    const length = array ? array[2] : param.components?.length
    if (length !== "" && Number(length) !== list.length) {
      const fields = !array && param.components?.map(p => p.name || p.type).join(", ")
      throw invalid("Expected " + length + " entries" + (fields ? " in order (" + fields + ")" : "") + ". Got " + list.length + ".")
    }
    return list.map((value, i) => {
      const item = array ? { ...param, type: array[1] } : param.components![i]
      const key = !array && item.name ? "." + item.name : "[" + i + "]"
      return parseParameter(codec, item, value, path + key)
    })
  }
  if (type === "string" && typeof raw === "string") return raw
  if (type === "address" && typeof raw === "string") {
    try { return codec.account(raw) }
    catch (error) { throw invalid(error instanceof Error ? error.message : "Enter a valid address.") }
  }
  if (type === "bool" && (typeof raw === "string" || typeof raw === "boolean") && ["true", "false"].includes(String(raw))) return String(raw) === "true"
  const integer = /^(u?)int(\d*)$/.exec(type)
  if (integer) {
    if (typeof raw === "number" && Number.isInteger(raw) && !Number.isSafeInteger(raw)) {
      throw invalid('Put large integers in double quotes to preserve every digit, e.g. "9007199254740993".')
    }
    if (!(typeof raw === "string" || Number.isSafeInteger(raw)) || !/^-?\d{1,78}$/.test(String(raw))) {
      throw invalid("Enter a decimal integer.")
    }
    const value = BigInt(String(raw))
    const bound = 1n << BigInt(Number(integer[2] || 256) - (integer[1] ? 0 : 1))
    const min = integer[1] ? 0n : -bound
    if (value < min || value >= bound) throw invalid("Enter a value from " + min + " to " + (bound - 1n) + ".")
    return value
  }
  const bytes = /^bytes(\d*)$/.exec(type)
  if (bytes) {
    if (typeof raw !== "string" || !/^0x([0-9a-f]{2})*$/i.test(raw)) throw invalid("Enter pairs of hexadecimal digits after 0x.")
    const value = codec.toBytes(raw as `0x${string}`)
    if (bytes[1] && value.length !== Number(bytes[1])) throw invalid("Expected " + bytes[1] + " bytes. Got " + value.length + ".")
    return value
  }
  throw invalid(type === "bool" ? "Use true or false." : "Enter a " + type + " value.")
}

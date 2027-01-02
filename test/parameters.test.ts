import { expect, test } from "bun:test"
import { encodeArguments } from "../src/bindings.ts"
import { parseParameter } from "../src/parameters.ts"

const codec = {
  account(): never {
    throw Error("Unexpected address conversion")
  },
  toBytes: (hex: string) => Uint8Array.from(Buffer.from(hex.slice(2), "hex")),
  invalid: Error
}

// A value fits exactly when truncating it to the ABI width leaves it unchanged.
function checkInteger(bits: number, raw: number | string, suffix = String(bits)) {
  const value = BigInt(raw)
  for (const [name, narrow] of [
    ["int", BigInt.asIntN],
    ["uint", BigInt.asUintN]
  ] as const) {
    const type = name + suffix
    const read = () => parseParameter(codec, { name: "amount", type }, raw)
    const input = type + " " + JSON.stringify(raw)
    if (narrow(bits, value) === value) expect(read(), input).toBe(value)
    else expect(read, input).toThrow("Enter a value from")
  }
}

test("check every signed nine-bit input as both a JSON number and decimal text against int8 and uint8", () => {
  for (let value = -256; value <= 255; value++) {
    checkInteger(8, value)
    checkInteger(8, String(value))
  }
})

test("check both sides of the signed and unsigned cutoffs at every ABI width, including int and uint", () => {
  for (let bits = 8; bits <= 256; bits += 8) {
    const sign = 2n ** BigInt(bits - 1)
    for (const edge of [-sign, 0n, sign, 2n * sign]) {
      for (const delta of [-1n, 0n, 1n]) {
        const text = String(edge + delta)
        checkInteger(bits, text)
        if (bits === 256) checkInteger(bits, text, "")
      }
    }
  }
})

test("accept both safe integer limits and require exact text for the next integer in either direction", () => {
  const read = (raw: unknown) => parseParameter(codec, { name: "delta", type: "int256" }, raw)
  for (const limit of [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]) {
    const next = limit + Math.sign(limit)
    expect(read(limit)).toBe(BigInt(limit))
    expect(() => read(next)).toThrow("Put large integers in double quotes")
    expect(read(String(next))).toBe(BigInt(next))
  }
})

test("reject coercible non-decimal inputs and overlong integers before conversion", () => {
  const read = (raw: unknown) => parseParameter(codec, { name: "amount", type: "uint256" }, raw)
  const padded = "1".padStart(78, "0")
  expect(read(padded)).toBe(1n)
  for (const raw of ["0" + padded, "", " 1", "+1", "0x10", "1e2", "1.0", 1.5, true, null, [1]]) {
    expect(() => read(raw), JSON.stringify(raw)).toThrow("Enter a decimal integer")
  }
})

test("preserve false as a scalar and in JSON arrays without coercing numbers or lists to booleans", () => {
  const flag = { name: "enabled", type: "bool" }
  const { args } = encodeArguments([[false, [false, true]]], Error)
  expect(parseParameter(codec, flag, args[0])).toBe(false)
  expect(parseParameter(codec, { ...flag, type: "bool[]" }, args[1])).toEqual([false, true])
  for (const raw of [0, 1, "0", "1", ["false"]]) {
    expect(() => parseParameter(codec, flag, raw)).toThrow("Use true or false")
  }
})

test("preserve dynamic byte strings and enforce exact lengths for bytes1 through bytes32", () => {
  const read = (type: string, raw: string) => parseParameter(codec, { name: "tag", type }, raw)
  for (let length = 0; length <= 33; length++) {
    const hex = "0x" + "00Ffa5".repeat(11).slice(0, 2 * length)
    const bytes = Uint8Array.from({ length }, (_, i) => [0, 255, 165][i % 3])
    expect(read("bytes", hex)).toEqual(bytes)
    for (let width = 1; width <= 32; width++) {
      const type = "bytes" + width
      if (width === length) expect(read(type, hex)).toEqual(bytes)
      else expect(() => read(type, hex), type + " " + hex).toThrow("Expected " + width + " bytes")
    }
  }
  // Buffer would silently truncate these to a single valid byte.
  for (const malformed of ["0x00f", "0x00gg"]) {
    expect(() => read("bytes1", malformed)).toThrow("Enter pairs of hexadecimal digits")
  }
})

const batches = {
  name: "batches",
  type: "tuple[][2]",
  components: [
    { name: "id", type: "uint256" },
    { name: "deltas", type: "int16[2]" }
  ]
}

test("client encoding and ABI parsing preserve tuple order, empty arrays and exact nested integers", () => {
  const max = 2n ** 256n - 1n
  const rows = [
    [max, [-32768, 32767]],
    [9007199254740993n, [0, -1]]
  ]
  const { args } = encodeArguments([[[[], rows]]], Error)
  expect(parseParameter(codec, batches, args[0])).toEqual([
    [],
    [
      [max, [-32768n, 32767n]],
      [9007199254740993n, [0n, -1n]]
    ]
  ])
})

test("report the exact array dimension, tuple or field that failed before accepting a batch", () => {
  const read = (text: string) => () => parseParameter(codec, batches, text)
  expect(read("[[]]")).toThrow("batches (tuple[][2]) · Expected 2 entries")
  expect(read("[[],[[1]]]")).toThrow("batches[1][0] (tuple) · Expected 2 entries in order (id, deltas)")
  expect(read("[[],[[1,[0]]]]")).toThrow("batches[1][0].deltas (int16[2]) · Expected 2 entries")
  expect(read("[[],[[1,[0,0]],[2,[0,32768]]]]")).toThrow("batches[1][1].deltas[1] (int16)")
  expect(read("[[],[[9007199254740993,[0,0]]]]")).toThrow(
    "batches[1][0].id (uint256) · Put large integers in double quotes"
  )
})

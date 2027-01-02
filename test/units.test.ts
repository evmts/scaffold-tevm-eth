import { expect, test } from "bun:test"
import { encodeArguments } from "../src/bindings.ts"
import { parseEth, units } from "../src/units.ts"

// Express coefficient / 10^places by division, independent of the wei formatter.
function decimal(coefficient: bigint, places: number) {
  if (!places) return String(coefficient)
  const divisor = 10n ** BigInt(places)
  return coefficient / divisor + "." + String(coefficient % divisor).padStart(places, "0")
}

test("parse and format every coefficient from 0 to 999 at all 19 ETH decimal scales", () => {
  for (let places = 0; places <= 18; places++) {
    const multiplier = 10n ** BigInt(18 - places)
    for (let n = 0n; n <= 999n; n++) {
      const wei = n * multiplier
      const input = decimal(n, places)
      expect(parseEth(input), input).toBe(wei)

      // Cancel factors of ten only while a fractional place remains.
      let reduced = n
      let scale = places
      while (scale > 0 && reduced % 10n === 0n) {
        reduced /= 10n
        scale--
      }
      expect(units(wei), String(wei)).toBe(decimal(reduced, scale))
    }
  }
})

test("client payments preserve the final wei across a whole ETH and at the uint256 ceiling", () => {
  const whole = "115792089237316195423570985008687907853269984665640564039457"
  for (const [wei, text] of [
    [10n ** 18n - 1n, "0.999999999999999999"],
    [10n ** 18n, "1"],
    [10n ** 18n + 1n, "1.000000000000000001"],
    [2n ** 256n - 1n, whole + ".584007913129639935"]
  ] as const) {
    const { value } = encodeArguments([[], { value: wei }], Error)
    expect(value).toBe(text)
    expect(units(String(wei))).toBe(text)
    expect(parseEth(value)).toBe(wei)
  }
  expect(parseEth(whole + ".584007913129639936")).toBeUndefined()
})

test("enforce input length limits even when redundant zeros leave the amount unchanged", () => {
  const padded = "1".padStart(60, "0") + "." + "0".repeat(18)
  expect(parseEth(padded)).toBe(10n ** 18n)
  expect(parseEth("0" + padded)).toBeUndefined()
  expect(parseEth(padded + "0")).toBeUndefined()
})

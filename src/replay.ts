import { isDeepStrictEqual } from "node:util"
import { Effect, Layer, Schema } from "effect"
import { Command } from "./inputs.ts"
import { methodIndex } from "./signature.ts"
import { maxBytes, maxSteps } from "./recording.ts"
import { LocalChain } from "./stack.ts"
import { makeStudio } from "./studio.ts"

const Format = Schema.Struct({
  version: Schema.Literal(1),
  steps: Schema.Array(Schema.Struct({ action: Schema.Unknown, expect: Schema.Unknown }))
})
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)

function difference(a: unknown, b: unknown, path = "expect"): string {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return path + ".length"
    for (let i = 0; i < a.length; i++) if (!isDeepStrictEqual(a[i], b[i])) return difference(a[i], b[i], path + "[" + i + "]")
  }
  if (object(a) && object(b)) {
    for (const key of Object.keys({ ...a, ...b })) {
      if (!isDeepStrictEqual(a[key], b[key])) return difference(a[key], b[key], path + "." + key)
    }
  }
  return path
}

// Only commands from the fixed local schema can be replayed. Never evaluate
// code from a recording or allow an ABI array index to select a new method.
export function replay(input: unknown) {
  return Effect.gen(function* () {
    const { steps } = yield* Schema.decodeUnknownEffect(Format)(input).pipe(
      Effect.mapError(() => Error("Expected a version 1 scenario with action and expect for each step.")))
    if (!steps.length || steps.length > maxSteps || Buffer.byteLength(JSON.stringify(steps)) > maxBytes + maxSteps + 1) {
      return yield* Effect.fail(Error("Use 1 to 128 steps and at most 1 MiB of step data."))
    }
    const app = yield* makeStudio
    for (const [i, step] of steps.entries()) {
      const number = i + 1
      const cmd = yield* Effect.try(() => {
        const action = step.action
        if (!object(action)) throw Error("Expected an action")
        if (action._tag === "Call") {
          const { method, ...rest } = action
          const contract = app.contracts.find(c => c.name === action.contract)
          if (!contract || typeof method !== "string" || !method.includes("(") || "index" in action) {
            throw Error("Expected an available contract and a full method signature")
          }
          return { ...rest, index: methodIndex(contract.abi, method) }
        }
        if (!["Fund", "Transfer", "Advance", "Mine", "Snapshot", "Revert"].includes(String(action._tag))) {
          throw Error("Unsupported scenario action")
        }
        return action
      }).pipe(Effect.mapError(error => Error("Step " + number + " · " + String(error.cause))))
      const command = yield* Schema.decodeUnknownEffect(Command)(cmd, { onExcessProperty: "error" }).pipe(
        Effect.mapError(() => Error("Step " + number + " · Invalid command fields")))
      // Rejections are outcomes too. Capture the actual journal entry and
      // compare it before moving on to any subsequent action.
      yield* app.run(command).pipe(Effect.catch(() => Effect.void))
      const actual = (yield* app.recording).steps[i]
      if (!actual) return yield* Effect.fail(Error("Step " + number + " · No result was recorded"))
      if (!isDeepStrictEqual(step.expect, actual.expect)) {
        const key = actual.action._tag === "Call" ? actual.action.contract + "." + actual.action.method : actual.action._tag
        return yield* Effect.fail(Error("Step " + number + " · " + key + " differed at " + difference(step.expect, actual.expect)))
      }
    }
    return { passed: steps.length }
  // The caller may already supply a live ZEVM in its layer memo map.
  }).pipe(Effect.provide(Layer.fresh(LocalChain)))
}

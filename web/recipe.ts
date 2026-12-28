import { Effect } from "effect"
import { parseEth } from "../src/units.ts"
import { signature } from "../src/signature.ts"
import type { Method } from "../src/parameters.ts"
import { parseInputs, preparedCall, type Session } from "./client.ts"

// Generate TypeScript literals only from validated values. Never evaluate the
// snippet or put it in HTML. The Try button follows the same SDK path directly.
function literal(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(literal).join(", ") + "]"
  if (typeof value === "bigint") return String(value) + "n"
  return JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029")
}
function toInput(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toInput)
  if (value instanceof Uint8Array) return "0x" + Array.from(value, byte => byte.toString(16).padStart(2, "0")).join("")
  return value
}

export const example = (session: Session, contract: string, index: number, from: string,
  raw: readonly string[], eth: string) => Effect.gen(function* () {
  const item = session.contracts.find(c => c.name === contract)?.abi[index]
  if (item?.type !== "function") return yield* Effect.fail(Error("Select a deployed method"))
  const fn = item as Method
  const method = signature(fn)
  const mode = fn.stateMutability === "view" || fn.stateMutability === "pure" ? "read" : "simulate"
  const wei = parseEth(eth)
  if (wei === undefined || fn.stateMutability !== "payable" && wei !== 0n) return yield* Effect.fail(Error("Check the ETH value"))
  const values = (yield* parseInputs(fn, raw)).map(toInput)
  const options = fn.stateMutability === "payable" ? { value: wei } : undefined
  const payment = options ? ", { value: " + wei + "n }" : ""
  const source = `import { Effect } from "effect"
import { contract, state } from "./client.ts"

const action = Effect.gen(function* () {
  const session = yield* state
  const target = contract(session, ${literal(contract)}, ${literal(from)})
  return yield* target.${mode}(${literal(method)}, ${literal(values)}${payment})
})

const run = document.querySelector<HTMLButtonElement>("#run")!
const output = document.querySelector<HTMLElement>("#output")!
run.onclick = () => {
  run.disabled = true
  Effect.runFork(action.pipe(
    Effect.tap(result => Effect.sync(() => {
      output.textContent = JSON.stringify(result, null, 2)
    })),
    Effect.catchAllCause(error => Effect.sync(() => {
      output.textContent = String(error)
    })),
    Effect.ensuring(Effect.sync(() => { run.disabled = false }))
  ))
}
`
  return { source, mode, action: preparedCall(session, contract, from, mode, method, [values, options]) }
})

// Highlight only tokens the generator emits. Copy reads the original text.
export function highlight(source: string, escape: (s: string) => string) {
  return source.split(/("(?:[^"\\]|\\.)*"|\b(?:import|from|const|return|yield|function|true|false|[0-9]+n|Effect|HTMLButtonElement|HTMLElement)\b)/g)
    .map((text, i) => {
      if (i % 2 === 0) return escape(text)
      const kind = text.startsWith('"') ? "string" : /^[A-Z]/.test(text) ? "type" : "keyword"
      return `<span class="token-${kind}">${escape(text)}</span>`
    }).join("")
}

import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { readFileSync, statSync } from "node:fs"
import { Effect } from "effect"
import { compilerPlan } from "./compile.ts"
import { compareContracts, parseBaseline, parsePlan, type Contracts, type Plan } from "./compatibility.ts"
export { parseBaseline } from "./compatibility.ts"

type Comparison = ReturnType<typeof compareContracts>
const delta = (n: number) => (n > 0 ? "+" : "") + n
// Limit only the GitHub summary. JSON callers get the complete comparison.
const safe = (value: string) => value.slice(0, 160).replace(/[^a-zA-Z0-9_$(),[\] .:=>\/]/g, "?")
  .replaceAll(">", "&gt;") + (value.length > 160 ? "…" : "")

function overview({ contracts }: Comparison, base: string | null) {
  const rows = [
    base ? "Compared with " + base + "." : "Previous artifacts unavailable. Showing current contracts.", "",
    "| Contract | Creation bytes | Bytecode | Functions | Function signature changes |", "| --- | ---: | --- | ---: | --- |"
  ]
  for (const { name, previousBytes, creationBytes, methods, bytecode, added, removed } of contracts.slice(0, 100)) {
    const change = creationBytes !== null && previousBytes !== null ? " (" + delta(creationBytes - previousBytes) + ")" : ""
    const signatures = [...added.map(key => "+ " + safe(key)), ...removed.map(key => "− " + safe(key))]
    const brief = signatures.slice(0, 6).join("<br>") + (signatures.length > 6 ? "<br>…" : "")
    const size = creationBytes === null ? "—" : creationBytes + change
    rows.push(`| ${safe(name)} | ${size} | ${bytecode} | ${methods} | ${brief || "—"} |`)
  }
  if (contracts.length > 100) rows.push("", "Showing 100 of " + contracts.length + " contracts.")
  return rows.join("\n")
}

export function contractTable(current: Contracts, previous?: Contracts) {
  return overview(compareContracts(current, previous), previous ? "the first parent of this commit" : null)
}

export function details({ changes, limits }: Comparison) {
  const lines = ["### ABI, storage and deployment", ""]
  if (changes.length) {
    lines.push("| Contract | Area | Item | Before | After |", "| --- | --- | --- | --- | --- |")
    for (const { contract, kind, key, before, after } of changes.slice(0, 60)) {
      lines.push(`| ${safe(contract)} | ${kind} | ${safe(key)} | ${before ? safe(before) : "—"} | ${after ? safe(after) : "—"} |`)
    }
    if (changes.length > 60) lines.push("", "Showing 60 of " + changes.length + " changes. Run `bun run report --json` for all rows.")
    lines.push("", "Storage uses slot:byte offset. Struct members are relative to their struct. Deployment positions start at 1.")
  } else if (!limits.length) lines.push("No changes detected in the compared fields.")
  for (const limit of limits) lines.push("", limit)
  lines.push("", "Review behavior and migration safety separately. Constructor values are omitted.")
  return lines.join("\n")
}

// The HTTP handler and CLI accept only two fixed revisions. Read the
// tracked blob without invoking a pager or loading old TypeScript.
const git = promisify(execFile)
export function changesFrom(ref: "HEAD" | "HEAD^1", current: Contracts, plan?: Plan) {
  return Effect.gen(function* () {
    const base = yield* Effect.tryPromise(() => git("git", ["cat-file", "blob", ref + ":./src/generated.ts"], {
      encoding: "utf8", timeout: 3000, maxBuffer: 16 << 20
    })).pipe(Effect.catch(() => Effect.succeed(undefined)))
    const previous = base && parseBaseline(base.stdout)
    return { version: 1, baseline: previous ? ref : null,
      ...compareContracts(current, previous, plan, base && previous ? parsePlan(base.stdout) : undefined) }
  })
}
export type BuildChanges = Effect.Success<ReturnType<typeof changesFrom>>

const report = Effect.gen(function* () {
  const { fresh, current } = yield* compilerPlan
  const compiled = parseBaseline(current)
  if (!fresh || !compiled) return yield* Effect.fail(Error("Stale or invalid artifacts. Run bun run build first."))
  const ref = Bun.argv.includes("--working-tree") ? "HEAD" : "HEAD^1"
  const comparison = yield* changesFrom(ref, compiled, parsePlan(current))
  // Some Bun releases move shared code into a chunk that app.js loads at once.
  const size = (suffix: string) => {
    const eager = readFileSync("dist/app.js", "utf8").matchAll(/(?:from|import)"\.\/(chunk-[a-z0-9]+\.js)"/g)
    const initial = new Set(["index.html", "app.js", "style.css", ...Array.from(eager, match => match[1])])
    return [...initial].reduce((sum, name) => sum + statSync("dist/" + name + suffix).size, 0)
  }
  const assets = yield* Effect.try({
    try: () => ({ bytes: size(""), gzip: size(".gz") }),
    catch: () => Error("Missing browser output. Run bun run build first.")
  })
  if (Bun.argv.includes("--json")) return JSON.stringify({ ...comparison, assets }, null, 2)
  return [
    "## Scaffold TEVM", "", overview(comparison, comparison.baseline), "", details(comparison), "",
    "### Initial assets", "",
    `HTML, JavaScript and CSS total **${assets.bytes} bytes** or **${assets.gzip} bytes gzip**. Lazy codecs are excluded.`
  ].join("\n")
})

if (import.meta.main) await Effect.runPromise(report.pipe(Effect.tap(text => Effect.sync(() => console.log(text)))))

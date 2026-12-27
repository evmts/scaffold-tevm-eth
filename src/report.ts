import { spawnSync } from "node:child_process"
import { statSync } from "node:fs"
import { Effect } from "effect"
import { artifacts } from "./generated.ts"

type Artifact = { bytecode: string, selectors: Readonly<Record<string, string>> }
type Contracts = Record<string, Artifact>

// Read the previous revision as data. Never execute TypeScript from a base ref.
export function parseBaseline(text: string): Contracts | undefined {
  const data = /\nexport const artifacts = (\{[\s\S]*\}) as const\s*$/.exec(text)?.[1]
  if (!data) return
  try {
    const parsed: Contracts = JSON.parse(data)
    for (const item of Object.values(parsed)) {
      if (typeof item?.bytecode !== "string" || !item.selectors || typeof item.selectors !== "object") return
    }
    return parsed
  } catch { return }
}

const bytes = (c: Artifact) => (c.bytecode.length - 2) / 2
const delta = (n: number) => (n > 0 ? "+" : "") + n
const safe = (value: string) => value.replace(/[^a-zA-Z0-9_$(),[\]]/g, "?")
const keys = (c?: Artifact) => Object.keys(c?.selectors ?? {}).sort()

export function contractTable(current: Contracts, previous?: Contracts) {
  const names = [...new Set([...Object.keys(current), ...Object.keys(previous ?? {})])].sort()
  const title = previous ? "Compared with the first parent of this commit." : "Previous artifacts unavailable. Showing current contracts."
  const rows = [title, "", "| Contract | Creation bytes | Functions | Function signature changes |", "| --- | ---: | ---: | --- |"]
  for (const name of names) {
    const before = previous && Object.hasOwn(previous, name) ? previous[name] : undefined
    const now = Object.hasOwn(current, name) ? current[name] : undefined
    const change = before && now ? " (" + delta(bytes(now) - bytes(before)) + ")" : ""
    const added = keys(now).filter(signature => !Object.hasOwn(before?.selectors ?? {}, signature))
    const removed = keys(before).filter(signature => !Object.hasOwn(now?.selectors ?? {}, signature))
    const changes = [...added.map(key => "+ " + safe(key)), ...removed.map(key => "− " + safe(key))]
    const brief = changes.slice(0, 8).join("<br>") + (changes.length > 8 ? "<br>…" : "")
    const summary = !previous ? "—" : !now ? "Removed" : !before ? "New" : brief || "Unchanged"
    rows.push(`| ${safe(name)} | ${now ? bytes(now) + change : "—"} | ${keys(now).length} | ${summary} |`)
  }
  return rows.join("\n")
}

const report = Effect.try(() => {
  const base = spawnSync("git", ["show", "HEAD^1:./src/generated.ts"], {
    encoding: "utf8", maxBuffer: 16 << 20, timeout: 3000
  })
  const previous = base.status === 0 ? parseBaseline(base.stdout) : undefined
  const initial = ["index.html", "app.js", "style.css"]
  const size = (suffix: string) => initial.reduce((sum, name) => sum + statSync("dist/" + name + suffix).size, 0)
  return [
    "## Scaffold TEVM", "", contractTable(artifacts, previous), "",
    "### Initial assets", "",
    `HTML, JavaScript and CSS total **${size("")} bytes** or **${size(".gz")} bytes gzip**. Lazy codecs are excluded.`
  ].join("\n")
})

if (import.meta.main) await Effect.runPromise(report.pipe(Effect.tap(text => Effect.sync(() => console.log(text)))))

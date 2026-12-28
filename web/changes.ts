import { Effect } from "effect"
import type { BuildChanges } from "../src/report.ts"
import { esc } from "./views.ts"
import { icon } from "./icons.ts"

function request(session: string, base: string) {
  return Effect.tryPromise({
    try: async signal => {
      const response = await fetch("/api/changes", {
        signal, method: "POST", headers: { "content-type": "application/json", "if-match": '"' + session + '"' },
        body: JSON.stringify({ base })
      })
      const data = await response.json()
      if (!response.ok) throw Error(data.error || "Unable to compare builds")
      return data as BuildChanges
    },
    catch: e => e instanceof Error ? e : Error("Could not reach ZEVM.")
  }).pipe(Effect.timeout("10 seconds"))
}

const bytes = (size: number | null) => size === null ? "—" : size.toLocaleString("en-US") + " B"

export function mount(root: HTMLElement, session: string) {
  root.innerHTML = `<p>Compare the running build with a committed version of <code>src/generated.ts</code>.</p>
    <div class="row build-actions">
      <select aria-label="Compare with"><option value="HEAD">Latest commit · HEAD</option>
        <option value="HEAD^1">First parent · HEAD^1</option></select>
      <button class="plain link" disabled>${icon("download", 15)} Save JSON</button>
    </div>
    <div role="status"></div><div class="build-content"></div>`
  const status = root.querySelector<HTMLElement>("[role=status]")!
  const base = root.querySelector("select")!
  const save = root.querySelector("button")!
  const content = root.querySelector<HTMLElement>(".build-content")!
  let generation = 0
  function display(report: BuildChanges) {
    const { contracts, baseline, changes, limits } = report
    const difference = contracts.filter(c => c.bytecode !== "Unchanged").length
    status.textContent = baseline ? difference + " of " + contracts.length + " contracts with bytecode changes · " +
      changes.length + (changes.length === 1 ? " field change" : " field changes") :
      "No usable baseline at " + base.value + ". Commit the generated file or fetch the missing history. Showing the running build."
    const items = contracts.map(c => `<div class="build-contract">
      <b>${esc(c.name)}</b><span>${c.methods} ${c.methods === 1 ? "function" : "functions"}</span>
      <code>${baseline ? bytes(c.previousBytes) + " → " : ""}${bytes(c.creationBytes)}</code>
      ${baseline ? `<span class="byte-status" data-change="${c.bytecode}">${c.bytecode}</span>` : ""}</div>`)
    const kinds = new Set(changes.map(c => c.kind))
    content.innerHTML = `<h3>Creation bytecode</h3><div class="build-list">${items.join("") || "No contracts."}</div>
      ${limits.filter(_ => baseline).map(note => `<p>${esc(note)}</p>`).join("")}
      ${changes.length ? `<div class="row build-actions"><h3>Changed fields</h3>
        <select aria-label="Change type"><option value="">All changes</option>
          ${[...kinds].map(kind => `<option value="${kind}">${kind}</option>`).join("")}
        </select></div><div class="build-fields"></div>` : ""}
      <p>Storage locations use slot and byte offset. Deployment positions start at 1. Constructor values are hidden. Review behavior and migration safety separately.</p>`
    const kind = content.querySelector("select")
    if (kind) {
      const fields = content.querySelector<HTMLElement>(".build-fields")!
      const render = (limit: number) => {
        const filtered = changes.filter(change => !kind.value || change.kind === kind.value)
        fields.innerHTML = filtered.slice(0, limit).map(c => `<article>
          <div><b>${esc(c.contract)}</b> · ${c.kind}</div><code>${esc(c.key)}</code>
          <div class="before"><span>Before</span><code>${esc(c.before ?? "—")}</code></div>
          <div class="after"><span>Now</span><code>${esc(c.after ?? "—")}</code></div>
        </article>`).join("")
        if (filtered.length > limit) {
          const more = document.createElement("button")
          more.textContent = "Show " + Math.min(20, filtered.length - limit) + " more"
          more.onclick = () => render(limit + 20)
          fields.append(more)
        }
      }
      kind.onchange = () => render(20)
      render(20)
    }
    save.disabled = false
    save.onclick = () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2) + "\n"], { type: "application/json" }))
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = "contract-changes.json"
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  }
  function load() {
    const current = ++generation
    status.textContent = "Reading committed artifacts…"
    content.replaceChildren()
    save.disabled = true
    save.onclick = null
    Effect.runFork(request(session, base.value).pipe(
      Effect.match({
        onFailure: error => { if (current === generation) status.textContent = error.message },
        onSuccess: report => { if (current === generation && root.isConnected) display(report) }
      })
    ))
  }
  base.onchange = load
  load()
}

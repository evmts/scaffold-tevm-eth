import type { Comparison } from "./inspection.ts"
import type { Simulation } from "../src/simulation.ts"
import { units } from "../src/units.ts"
import type { ResponseData, Session } from "./client.ts"
import { argumentList } from "./details.ts"
import { icon } from "./icons.ts"
import { color, copy, esc, format, short } from "./views.ts"

function painting(session: Session, events: Simulation["events"]) {
  const pixels = session.pixels.slice()
  const cells = new Set<number>()
  for (const event of events) {
    if (event.emitter !== "PixelBoard" || event.eventName !== "Painted") continue
    const args = event.args as Record<string, unknown>
    const index = Number(args.y) * session.width + Number(args.x)
    const fill = Number(args.color)
    if (!Number.isInteger(index) || !Number.isInteger(fill) || fill < 0 || fill > 15 || !(index in pixels)) continue
    pixels[index] = fill
    cells.add(index)
  }
  if (!cells.size) return ""
  const board = (data: number[], label: string) => {
    const paths = new Map<number, string>()
    data.forEach((fill, i) => paths.set(fill,
      (paths.get(fill) ?? "") + `M${i % session.width} ${Math.floor(i / session.width)}h1v1h-1Z`))
    return `<figure><svg viewBox="0 0 ${session.width} ${session.height}" shape-rendering="crispEdges" aria-hidden="true">
      ${[...paths].map(([fill, path]) => `<path fill="${color(fill)}" d="${path}"/>`).join("")}</svg>
      <figcaption>${label}</figcaption></figure>`
  }
  return `<div class="boards">${board(session.pixels, "Before")}${icon("arrow", 16)}
    ${board(pixels, "Preview · " + cells.size + (cells.size === 1 ? " cell" : " cells"))}</div>`
}

function overview(data: Session, result: ResponseData, sim: Simulation) {
  const gas = Number(result.gas).toLocaleString("en-US")
  return `<div class="detail-hero">
    <span class="glyph">${icon("run", 22)}</span>
    <div><h3>${esc(sim.method)}</h3>${copy(sim.to)}</div>
    <span class="success">${icon("check",14)}No state changed</span>
    </div>
    ${data.blocks[0].height === result.block ? painting(data, sim.events) : ""}
    <dl class="facts">
      <dt>Block</dt><dd>#${result.block}</dd>
      <dt>From</dt><dd>${copy(sim.from)}</dd>
      <dt>Value</dt><dd>${units(sim.value)} ETH</dd>
      <dt>Estimated gas</dt><dd>${gas}</dd>
      <dt>Estimated fee</dt><dd>${units(sim.fee)} ETH</dd>
    </dl>
    ${result.result === undefined ? "" : `<section class="decoded"><h3>Return value</h3><pre>${format(result.result)}</pre></section>`}`
}

function change(row: Simulation["changes"][number], index: number) {
  const field = row.slot ? row.labels?.join(", ") ?? "Storage" : "Balance"
  const word = (value: string) => row.slot ? `<code>0x${BigInt(value).toString(16)}</code>` : units(value) + " ETH"
  return `<article><h3>${esc(row.name ?? short(row.address))} · ${esc(field)}</h3>
    <dl class="values">
      ${row.slot ? `<dt>Slot</dt><dd>${copy(row.slot)}</dd>` : ""}
      <dt>Before</dt><dd>${word(row.before)}</dd>
      <dt>After</dt><dd class="after">${word(row.after)}</dd>
    </dl>
    ${row.slot ? `<button class="plain link compare-slot" data-slot-word="${BigInt(row.slot)}" data-compare="${index}">${icon("search",15)} Compare in storage</button>` : ""}</article>`
}

export function showSimulation(dialog: HTMLDialogElement, data: Session, result: ResponseData, sim: Simulation, watch: (comparison: Comparison) => void) {
  const root = dialog.querySelector<HTMLElement>(".preview")!
  const items = { Overview: 0, Changes: sim.changes.length, Events: sim.events.length, Trace: 0 }
  let active = "Overview", limit = 20
  const render = () => {
    const top = dialog.scrollTop
    const tabs = Object.entries(items).map(([key, count]) =>
      `<button class="plain" data-preview="${key}" aria-pressed="${key === active}">${key}${count ? " " + count : ""}</button>`)
    const more = (active === "Changes" ? items.Changes : items.Events) - limit
    const list = (content: string, empty: string) => `<div class="log-list">${content || `<p>${empty}</p>`}
      ${more > 0 ? `<button data-preview="more">Show ${Math.min(more,20)} more</button>` : ""}</div>`
    const body = active === "Overview" ? overview(data, result, sim) :
      active === "Trace" ? `<button class="plain link raw-copy" data-action="copy-raw">${icon("copy",14)} Copy ZEVM trace</button><pre class="raw">${format(result.trace)}</pre>` :
      active === "Changes" ? `<p>Storage words and ETH balances before fees. Values in hex omit leading zeros.</p>` +
        list(sim.changes.slice(0, limit).map(change).join(""), "No balance or storage changes.") :
      list(sim.events.slice(0, limit).map((e, i) => `<article><h3><small>${i}</small>${esc(e.emitter ? e.emitter + "." + e.eventName : e.eventName)}</h3>
        ${argumentList(e.args, [], false)}</article>`).join(""), "No events in this simulation.")
    root.innerHTML = `<div class="tabs">${tabs.join("")}</div>${body}`
    dialog.scrollTop = limit > 20 ? top : 0
    root.querySelector<HTMLButtonElement>("[aria-pressed=true]")?.focus({ preventScroll: true })
  }
  root.addEventListener("click", event => {
    const button = (event.target as Element).closest("button")
    const index = button?.dataset.compare
    if (index !== undefined) {
      const row = sim.changes[Number(index)]
      if (!row?.slot || result.block === undefined) return
      return watch({ address: row.address, slot: row.slot, before: row.before, after: row.after,
        block: result.block, method: sim.method })
    }
    const key = button?.dataset.preview
    if (!key) return
    if (key === "more") limit += 20
    else { active = key; limit = 20 }
    render()
  })
  render()
}

import type { Deployment } from "../src/deploy.ts"
import type { Session } from "./client.ts"
import { icon, type Icon } from "./icons.ts"
import { signature } from "../src/signature.ts"
import { esc, short } from "./views.ts"

export type Destination =
  | { route: string }
  | { query: string }
  | { action: "wallet" | "network" | "theme" }

type Choice = { title: string, caption: string, glyph: Icon, destination: Destination }

export function choices(data: Pick<Session, "contracts"> & { width?: number }, input: string): Choice[] {
  const query = input.trim().toLowerCase()
  const options: Choice[] = [
    { title: "Playground", caption: "Paint a pixel", glyph: "play", destination: { route: "play" } },
    { title: "Debug contracts", caption: "Read and write", glyph: "code", destination: { route: "code" } },
    { title: "Explorer", caption: "Blocks and transactions", glyph: "search", destination: { route: "search" } },
    { title: "Local wallet", caption: "Accounts and transfers", glyph: "wallet", destination: { action: "wallet" } },
    { title: "Chain controls", caption: "Time, snapshots and RPC", glyph: "block", destination: { action: "network" } },
    { title: "Toggle theme", caption: "Light and dark", glyph: "moon", destination: { action: "theme" } }
  ]
  if (data.width === 0) options.shift()
  for (const contract of data.contracts) {
    const route = "code/" + contract.name
    const selectors: Deployment["selectors"] = contract.selectors
    options.push({ title: contract.name, caption: short(contract.address), glyph: "block", destination: { route: route + "/read" } })
    options.push({ title: contract.name + " events", caption: "Decoded logs", glyph: "activity", destination: { route: route + "/events" } })
    contract.abi.forEach(fn => {
      if (fn.type !== "function") return
      const tab = ["view", "pure"].includes(fn.stateMutability) ? "read" : "write"
      const sig = signature(fn)
      const selector = selectors[sig]
      if (!selector) return
      options.push({ title: contract.name + "." + sig, caption: tab + " · " + selector,
        glyph: "code", destination: { route: route + "/" + tab + "/" + selector } })
    })
  }
  if (!query) return options
  const match = /^#?(\d{1,15})$/.exec(query)?.[1]
  if (match || /^0x[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(query)) {
    const id = match ?? input.trim()
    const title = match ? "Block #" + match : query.length === 42 ? "Address" : "Transaction or block"
    return [{ title, caption: match ? "Explorer" : short(id), glyph: "search", destination: { query: id } }]
  }
  const tokens = query.split(/\s+/)
  const ranked = options.flatMap(option => {
    const title = option.title.toLowerCase()
    const label = title + " " + option.caption.toLowerCase()
    if (!tokens.every(token => label.includes(token))) return []
    const method = title.split("(")[0].split(".").at(-1)!
    const rank = title === query || method === query ? 0 :
      title.startsWith(query) || method.startsWith(query) ? 1 :
      tokens.every(token => title.includes(token)) ? 2 : 3
    return [{ option, rank }]
  })
  return ranked.sort((a, b) => a.rank - b.rank).map(m => m.option)
}

export function quickSearch(root: HTMLElement, data: Session, go: (target: Destination) => void) {
  const input = root.querySelector("input")!
  const list = root.querySelector<HTMLElement>("[role=listbox]")!
  const status = root.querySelector<HTMLElement>("[role=status]")!
  let rows: Choice[] = []
  let active = 0

  const select = (index: number) => {
    if (!rows.length) return
    list.children[active]?.setAttribute("aria-selected", "false")
    active = (index + rows.length) % rows.length
    const current = list.children[active]
    current.setAttribute("aria-selected", "true")
    input.setAttribute("aria-activedescendant", current.id)
    current.scrollIntoView({ block: "nearest" })
  }
  const search = () => {
    const matches = choices(data, input.value)
    rows = matches.slice(0, 50)
    active = 0
    input.removeAttribute("aria-activedescendant")
    status.textContent = rows.length ? (rows.length === matches.length ? "" : "First 50 of ") + matches.length +
      (matches.length === 1 ? " result" : " results") : "No results"
    list.innerHTML = rows.map(({ title, caption, glyph }, i) => `<li role="option" id="match-${i}" data-index="${i}" aria-selected="false">
      <span class="symbol">${icon(glyph,18)}</span>
      <span><strong>${esc(title).replaceAll("(", "(<wbr>").replaceAll(",", ",<wbr>")}</strong><small>${esc(caption)}</small></span>
      ${icon("next",15)}</li>`).join("")
    list.hidden = !rows.length
    input.setAttribute("aria-expanded", String(rows.length > 0))
    root.querySelector<HTMLElement>(".missing")!.hidden = rows.length > 0
    list.scrollTop = 0
    select(0)
  }
  input.addEventListener("input", search)
  input.addEventListener("keydown", event => {
    if (event.isComposing) return
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      select(active + (event.key === "ArrowDown" ? 1 : -1))
    }
    if (event.key === "Enter" && !event.repeat) {
      event.preventDefault()
      if (rows[active]) go(rows[active].destination)
    }
  })
  list.addEventListener("click", event => {
    const index = (event.target as Element).closest("li")?.dataset.index
    if (index !== undefined) go(rows[Number(index)].destination)
  })
  input.focus()
  search()
}

export const launcher = `<div class="launcher">
  <label>${icon("search",20)}<input aria-label="Quick search" type="text" inputmode="search" role="combobox" aria-autocomplete="list"
    aria-controls="matches" aria-expanded="true" autocomplete="off" spellcheck="false"
    placeholder="Method, block or 0x…"></label>
  <ul id="matches" aria-label="Destinations" role="listbox"></ul>
  <div class="missing" hidden>${icon("search",24)}<strong>Nothing matched</strong><p>Search a contract, event list or method. Paste an address, transaction hash or block number.</p></div>
  <footer><span role="status"></span><span><kbd>↑</kbd><kbd>↓</kbd> Select <kbd>↵</kbd> Open</span></footer>
</div>`

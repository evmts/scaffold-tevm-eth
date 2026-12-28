import { Effect } from "effect"
import type { StoragePage } from "../src/storage.ts"
import { command, type Session } from "./client.ts"
import { esc, short } from "./views.ts"
import { icon } from "./icons.ts"

const copy = (text: string, label: string) =>
  `<button type="button" class="plain link" data-copy="${esc(text)}" aria-label="${esc(label)}" title="${esc(label)}">${icon("copy", 15)}</button>`

const field = <T extends HTMLElement>(root: Element, name: string) => root.querySelector<T>(name)!

export type Comparison = { method: string, block: number, address: string, slot: string, before: string, after: string }

function compare(watch: Comparison, current: string, height: number) {
  const before = BigInt(watch.before), after = BigInt(watch.after), live = BigInt(current)
  const status = live === after ? "Matches preview" : live === before ? "Still at original value" : "Different value"
  const bytes = (n: bigint) => n.toString(16).padStart(64, "0").match(/../g)!
  const source = bytes(before)
  const line = (label: string, n: bigint) => {
    const body = bytes(n).map((pair, i) => pair === source[i] ? pair : "<mark>" + pair + "</mark>").join("")
    return `<dt>${label}</dt><dd><code>0x${body}</code></dd>`
  }
  const differences = bytes(after).filter((v, i) => v !== source[i]).length
  return `<section class="comparison" aria-label="Storage comparison">
    <div class="word-head"><b>${esc(watch.method)}</b><span class="${live === after ? "changed" : ""}">${status}</span></div>
    <div class="word-head">Slot ${esc(short(watch.slot))}${copy(watch.slot, "Copy watched slot")}
      <button class="plain link" data-watch-refresh>${icon("run",14)} Recheck</button></div>
    <dl>${line("Before #" + watch.block, before)}${line("Preview", after)}${line("Live #" + height, live)}</dl>
    <p>${differences} changed ${differences === 1 ? "byte" : "bytes"} in the preview. Underlines show changes from the original. Reopen from Chain controls.</p>
    </section>`
}

function storage(root: HTMLElement, session: Session, address: string, from: string, watch?: Comparison) {
  const labels = session.contracts.find(c => c.address === address)?.slots ?? {}
  const shortcuts = Object.entries(labels).map(([slot, names]) =>
    `<button type="button" data-slot="${esc(slot)}">${esc(names.join(" · "))} <code>${esc(slot)}</code></button>`)
  root.innerHTML = `<div class="watch-result" role="status"></div><h3>Storage words</h3>
    ${shortcuts.length ? '<div class="slot-labels">' + shortcuts.join("") + '</div>' : ""}
    <form id="slots">
      <label>Base slot<input name="slot" value="0" autocomplete="off" spellcheck="false"></label>
      <label>Layout<select name="layout"><option value="direct">Raw slots</option>
        <option value="address">Address mapping</option><option value="dynamic">Array data</option></select></label>
      <label class="slot-key" hidden>Mapping key<input name="key" value="${esc(from)}" autocomplete="off" spellcheck="false"></label>
      <button class="primary">Read slots</button>
    </form>
    <p class="slot-help"></p>
    <div role="status" class="slot-status"></div>
    <div class="words"></div>`
  const form = field<HTMLFormElement>(root, "form")
  const slot = field<HTMLInputElement>(root, "[name=slot]")
  const key = field<HTMLInputElement>(root, "[name=key]")
  const layout = field<HTMLSelectElement>(root, "select")
  const status = field<HTMLElement>(root, ".slot-status")
  const words = field<HTMLElement>(root, ".words")
  const comparison = field<HTMLElement>(root, ".watch-result")
  if (watch) slot.value = watch.slot
  let generation = 0, previous: StoragePage | undefined
  function hint() {
    key.parentElement!.hidden = layout.value !== "address"
    field(root, ".slot-help").textContent = layout.value === "direct" ? "Enter a slot in decimal or hex. Packed fields share a word."
      : layout.value === "address" ? "Read keccak256(padded address + base slot). The key defaults to the active account."
      : "Read keccak256(base slot) for dynamic arrays and long byte strings."
  }
  function display(page: StoragePage) {
    if (watch && page.address.toLowerCase() === watch.address.toLowerCase()) {
      const live = page.words.find(w => w.slot === String(BigInt(watch.slot)))
      comparison.innerHTML = live ? compare(watch, live.value, page.block)
        : '<button data-watch-refresh>Return to watched slot</button>'
    }
    const rows = page.words.map(({ slot: n, value }) => {
      const prev = previous?.words.find(w => w.slot === n)
      const changed = prev && prev.value !== value
      const name = labels[n]?.join(" · ")
      const id = "0x" + BigInt(n).toString(16).padStart(64, "0")
      return `<div class="word" data-slot-id="${n}">
        <div class="word-head"><b title="${n}">Slot ${n.length > 12 ? short(id) : n}</b>
          ${copy(id, "Copy slot index")}${name ? "<span>" + esc(name) + "</span>" : ""}
          ${changed ? '<span class="changed">Changed</span>' : ""}
          ${copy(value, "Copy word at " + n)}</div>
        <code>${esc(value)}</code>
        <details><summary>Decimal${changed ? " and previous value" : ""}</summary>
        <code>${BigInt(value)}</code>
        ${changed ? "Block #" + previous!.block + "<code>" + esc(prev.value) + "</code>" : ""}</details></div>`
    })
    const paging = (label: string, index?: string) =>
      `<button type="button" ${index ? 'data-next="' + index + '"' : "disabled"}>${label}</button>`
    words.innerHTML = rows.join("") + `<div class="slot-pager">${paging("Previous", page.previous)}${paging("Next", page.next)}</div>`
    previous = page
    status.textContent = "Block #" + page.block + " · " + page.words.length + (page.words.length === 1 ? " word" : " words")
  }
  function load() {
    const refocus = !!comparison.querySelector(":focus")
    const current = ++generation
    const valid = () => current === generation && root.isConnected
    comparison.replaceChildren()
    status.textContent = "Reading storage…"
    status.classList.remove("error")
    words.replaceChildren()
    Effect.runFork(command(session, {
      _tag: "Storage", address, slot: slot.value.trim(), key: key.value.trim(),
      epoch: session.epoch, layout: layout.value as "address" | "dynamic" | "direct"
    }).pipe(
      Effect.tap(({ result }) => Effect.sync(() => {
        if (!valid()) return
        display(result as StoragePage)
        if (refocus) comparison.querySelector<HTMLButtonElement>("[data-watch-refresh]")?.focus()
      })),
      Effect.catchAllCause(cause => Effect.sync(() => {
        if (!valid()) return
        status.classList.add("error")
        status.textContent = String(cause).split("\n")[0]
      }))
    ))
  }
  form.oninput = () => {
    generation++
    comparison.replaceChildren()
    words.replaceChildren()
    status.textContent = ""
    hint()
  }
  form.onsubmit = event => { event.preventDefault(); event.stopPropagation(); load() }
  root.onclick = event => {
    const button = (event.target as Element).closest("button")
    if (!button) return
    if (watch && button.hasAttribute("data-watch-refresh")) {
      slot.value = watch.slot
      layout.value = "direct"
      hint()
      load()
      return
    }
    const index = button.dataset.slot ?? button.dataset.next
    if (!index) return
    slot.value = index
    if (button.dataset.next) layout.value = "direct"
    hint()
    load()
    if (button.dataset.next) slot.focus()
  }
  hint()
  load()
}

function runtime(root: HTMLElement, code: string) {
  root.innerHTML = `<div class="word-head"><h3>Runtime bytecode <small>${(code.length - 2) / 2} bytes</small></h3>
    ${copy(code, "Copy runtime bytecode")}</div><pre class="runtime">${esc(code)}</pre>
    <h3>Opcodes</h3><p class="slot-help">The full runtime includes any embedded data and metadata.</p>
    <input type="search" aria-label="Filter opcodes" placeholder="Opcode, offset or bytes" autocomplete="off" disabled>
    <div role="status" class="opcode-count">Disassembling…</div>
    <pre class="opcodes" tabindex="0"></pre><button id="more-opcodes" hidden>Show more</button>`
  const search = field<HTMLInputElement>(root, "input")
  const output = field<HTMLElement>(root, ".opcodes")
  const status = field<HTMLElement>(root, ".opcode-count")
  const more = field<HTMLButtonElement>(root, "#more-opcodes")
  Effect.runFork(Effect.tryPromise(() => import("./opcodes.ts")).pipe(
    Effect.flatMap(m => Effect.try(() => m.disassemble(code))),
    Effect.tap(rows => Effect.sync(() => {
      if (!root.isConnected) return
      let limit = 80
      function render() {
        const filter = search.value.trim().toLowerCase()
        const results = filter ? rows.filter(row => row.toLowerCase().includes(filter)) : rows
        output.textContent = results.slice(0, limit).join("\n")
        status.textContent = Math.min(results.length, limit) + " of " + results.length + " instructions"
        more.hidden = limit >= results.length
      }
      more.onclick = () => { limit += 160; render() }
      search.disabled = false
      search.oninput = () => { limit = 80; output.scrollTop = 0; render() }
      render()
    })),
    Effect.catchAllCause(() => Effect.sync(() => { status.textContent = "Unable to disassemble. Reopen Code to retry." }))
  ))
}

export function mount(root: HTMLElement, session: Session, address: string, from: string, code: string, watch?: Comparison) {
  if (root.dataset.inspector === "Code") runtime(root, code)
  else storage(root, session, address, from, watch)
}

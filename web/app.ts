import { Effect, Either, Stream } from "effect"
import { example, highlight } from "./recipe.ts"
import { mountRecording, recording } from "./replay.ts"
import { clearInvalid, showInvalid } from "./fields.ts"
import { command, parseInputs, methodCall, inspectTransaction, stateFor, versions, type Session, type ResponseData, type Detail } from "./client.ts"
import { esc, explorer, heading, navigation, node, short, tool } from "./views.ts"
import { launcher, quickSearch, type Destination } from "./commands.ts"
import { showSimulation } from "./simulation.ts"
import { details, showMoreEvents, type Pane } from "./details.ts"
import { mount as mountInspector, type Comparison } from "./inspection.ts"
import { debug, Forms, readResult, route } from "./debug.ts"
import { clearQuote, payment, preference, selectWallet, toggleUnit, transferView, walletView } from "./wallet.ts"
import { extension } from "./extension.ts"
import { eventHistory } from "./feed.ts"
import { Pages, filterLink } from "./history.ts"
import { Connection } from "./connection.ts"
import { Board } from "./board.ts"
import { icon } from "./icons.ts"
import type { Command, Method } from "../src/inputs.ts"

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const modal = $<HTMLDialogElement>("dialog")
const toast = $("#toast")
const pages = new Pages()
const editor = new Board()
let data: Session, from = ""
const connection = new Connection()
let dark = preference("theme") === "dark", busy = false
const forms = new Forms()
let watched: Comparison | undefined
let timer: ReturnType<typeof setTimeout>

function notice(text: string, failed = false, hash?: string) {
  clearTimeout(timer)
  toast.hidden = false
  toast.textContent = text
  if (hash) toast.insertAdjacentHTML("beforeend", ` <button class="plain" data-query="${esc(hash)}">View ${icon("up",14)}</button>`)
  toast.className = failed ? "failure" : ""
  timer = setTimeout(() => { toast.hidden = true }, 4200)
}

function show(title: string, body: string) {
  modal.innerHTML = `<div class="section-title"><h2 id="modal-title">${esc(title)}</h2>${tool("close","Close","close")}</div>${body}`
  if (!modal.open) modal.showModal()
}

function useAddress({ address, session }: { address: string, session: Session }) {
  if (data.session !== session.session) { location.reload(); return }
  if (from !== address || data.epoch !== session.epoch) forms.clearResults()
  from = address
  data = session
  preference("account", from)
  modal.close()
  render()
}

function network() {
  show("Chain controls", `<p>ZEVM Local · Chain ${data.chainId} · Block #${data.blocks[0].height}</p>
    ${data.fork ? `<p>Forked from <strong>${esc(data.fork.host)}</strong>, chain ${data.fork.chainId}, at block #${data.fork.block}. Writes stay on this machine.</p>` : ""}
    <div class="row"><button data-action="mine">${icon("pick")}Mine block</button>
    <button data-action="snapshot">${icon("camera")}${data.snapshot ? "Restore snapshot" : "Snapshot"}</button></div>
    <form id="advance"><label>Advance time in seconds<input name="seconds" type="number" min="1" max="31536000" value="3600" required></label>
    <button>${icon("clock")}Advance and mine</button></form>
    <button class="plain link open-recording" data-action="recording">${icon("run", 15)} Replay a test</button>
    ${watched ? `<div class="watch-controls"><button class="plain link" data-action="recheck">${icon("search", 15)} Recheck slot · ${esc(short(watched.slot))}</button>
      <button class="plain" data-action="forget-slot">Forget</button></div>` : ""}
    <p>Read-only JSON-RPC endpoint</p>
    <button class="plain mono copy" data-copy="${location.origin}/rpc">${location.origin}/rpc ${icon("copy",14)}</button>
    <p>Restarting the server resets this in-memory chain.</p>`)
}

let unmount: (() => void) | undefined
function render(update = false) {
  pages.update(data, location.hash)
  const { page, name, tab } = route(location.hash, data)
  const main = $("main")
  const screen = data.contracts.some(c => c.name === extension?.contract) ? extension : undefined
  if (unmount) {
    unmount()
    unmount = undefined
    document.body.append(toast)
  }
  if (screen && (!location.hash || location.hash === "#app")) {
    editor.detach()
    document.title = screen.title + " · Scaffold TEVM"
    document.documentElement.classList.toggle("dark", dark)
    $("header").innerHTML = navigation("app", from, dark, !!data.width, node(data), screen.title)
    const active = document.activeElement?.getAttribute("data-focus")
    main.innerHTML = heading(data, esc(screen.title)) + '<div id="application"></div>'
    main.append(toast)
    unmount = screen.mount($("#application"), data, from, (task, write) => {
      if (connection.blocked) return notice("Reconnect to ZEVM to continue", true)
      submit(task, write)
    })
    if (active) main.querySelector<HTMLElement>(`[data-focus="${CSS.escape(active)}"]`)?.focus({ preventScroll: true })
    return
  }
  document.title = (page === "code" ? (name || "Debug contracts") + " · " + tab : page === "search" ? "Explorer" : "Playground") + " · Scaffold TEVM"
  // Live changes must not replace the form node under the user's cursor.
  if (update && main.querySelector(".heading")) {
    const fresh = document.createElement("template")
    if (page === "play" && main.querySelector(".board")) {
      fresh.innerHTML = editor.view(data, from)
      editor.update()
    } else if (page === "code" && main.querySelector(".debug")) {
      fresh.innerHTML = tab === "Events" ? debug(data, name, tab, pages) : heading(data, "Debug contracts")
    } else if (page === "search" && main.querySelector("#lookup")) {
      fresh.innerHTML = explorer(data, pages)
    }
    if (fresh.content.childElementCount) {
      for (const selector of [".block", ".actions [data-action=snapshot]", "#onchain", ".funds [data-action=wallet]"]) {
        const next = fresh.content.querySelector<HTMLElement>(selector)
        const current = main.querySelector<HTMLElement>(selector)
        if (!next || !current) continue
        if (selector === ".block") current.dataset.query = next.dataset.query
        if (current.innerHTML !== next.innerHTML) current.replaceChildren(...next.childNodes)
      }
      const previous = main.querySelectorAll(".history, .details")
      fresh.content.querySelectorAll(".history, .details").forEach((node, i) => {
        const old = previous[i]
        if (old.isEqualNode(node)) return
        const selected = document.activeElement
        const focused = (selected instanceof HTMLButtonElement || selected instanceof HTMLSelectElement) && old.contains(selected) ? selected : null
        // Incoming logs may replace the surrounding panel while the user
        // types. Preserve the actual controls until the URL filter changes.
        const draft = old.querySelector("#indexed")
        const replacement = node.querySelector("#indexed")
        const keepDraft = draft && replacement && draft.getAttribute("data-applied") === replacement.getAttribute("data-applied")
        if (keepDraft) replacement.replaceWith(draft)
        const left = old.querySelector(".table-scroll")?.scrollLeft
        old.replaceWith(node)
        if (left) node.querySelector(".table-scroll")?.scrollTo(left, 0)
        if (keepDraft && selected instanceof HTMLElement && draft.contains(selected)) {
          selected.focus({ preventScroll: true })
        } else if (focused) {
          const target = [...node.querySelectorAll<HTMLButtonElement | HTMLSelectElement>("button, select")].find(b =>
            b.tagName === focused.tagName && b.name === focused.name &&
            (b instanceof HTMLSelectElement || b.className === focused.className) &&
            JSON.stringify(b.dataset) === JSON.stringify(focused.dataset))
          target?.focus({ preventScroll: true })
        }
      })
      return
    }
  }
  editor.detach()
  document.documentElement.classList.toggle("dark", dark)
  $("header").innerHTML = navigation(page, from, dark, data.width > 0, node(data), screen?.title)
  main.innerHTML = page === "code" ? debug(data, name, tab, pages) : page === "search" ?
    explorer(data, pages) : editor.view(data, from)
  if (page === "play") editor.attach(main, () => busy)
  else {
    forms.attach(main)
    const active = main.querySelector<HTMLElement>("aside button[aria-pressed=true]")
    if (active) {
      const list = active.parentElement!
      list.scrollTop = active.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 2
    }
  }
}

const refresh = Effect.gen(function* () {
  const selected = from || preference("account")
  const candidate = /^0x[0-9a-fA-F]{40}$/.test(selected) ? selected : ""
  const next = yield* stateFor(candidate, data).pipe(
    Effect.catchIf(error => !from && !!candidate && error.message === "Invalid address checksum", () => stateFor())
  )
  if (data && data.session !== next.session) {
    if (forms.edited || editor.hasDraft || modal.querySelector("form")) {
      connection.set("changed")
      return
    }
    location.reload()
    return
  }
  // A restore can replace a branch at the same height. Preserve drafts
  // and the active field, but invalidate results from the discarded chain.
  if (data && next.epoch !== data.epoch) {
    watched = undefined
    forms.clearResults()
    toast.hidden = true
    if (modal.open) {
      const transfer = modal.querySelector<HTMLFormElement>("#transfer")
      if (transfer) clearQuote(transfer)
      if (modal.querySelector(".inspection, .zoom, .recipe, [data-action=revert]")) modal.close()
    }
    notice("Snapshot restored. Results from the previous chain were cleared.")
  }
  data = next
  connection.set("online")
  if (!from) from = (data.accounts.find(a => a.address === selected.toLowerCase()) ?? data.accounts[0]).checksum
  render(true)
})

function run<A, E>(task: Effect.Effect<A, E>, done: (value: A) => void = () => {},
  output?: HTMLOutputElement, changed?: (value: A) => boolean) {
  if (busy) return
  busy = true
  document.body.setAttribute("aria-busy", "true")
  Effect.runFork(task.pipe(
    // A successful POST is final. Publish the hash and consume the quote
    // before refreshing. On a failed GET only the state read may be retried.
    Effect.tap(value => Effect.sync(() => done(value))),
    Effect.tap(value => changed?.(value) ? refresh.pipe(
      Effect.catchAll(() => Effect.sync(() => connection.set("stale")))
    ) : Effect.void),
    Effect.catchAllCause(cause => Effect.sync(() => {
      const message = String(cause).split("\n")[0].replace(/^Error: /, "")
      if (output) output.innerHTML = `<span class="error" role="alert">${icon("close", 15)}${esc(message)}</span>`
      else if (modal.open) {
        modal.querySelector(".error")?.remove()
        modal.insertAdjacentHTML("beforeend", `<p role="alert" class="error">${esc(message)}</p>`)
      } else notice(message, true)
    })),
    Effect.ensuring(Effect.sync(() => {
      busy = false
      document.body.removeAttribute("aria-busy")
      openRoute()
    }))
  ))
}

function submit(task: ReturnType<typeof command>, changes: boolean, output?: HTMLOutputElement) {
  if (busy) return
  if (output) output.textContent = "Running…"
  run(task, (result: ResponseData) => {
    modal.close()
    const height = result.block ?? data.blocks[0].height
    if (result.hash) {
      if (output) output.innerHTML = `<button type="button" class="plain link" data-query="${result.hash}">${icon("check",16)}Confirmed in block #${height} · ${short(result.hash)} ${icon("up",14)}</button>`
      else notice("Confirmed in block #" + height + " · " + short(result.hash), false, result.hash)
    } else if (result.simulation) {
      if (output) output.innerHTML = `<span class="success">${icon("check",14)}Simulated · ${Number(result.gas).toLocaleString("en-US")} gas</span>`
      show("Simulation succeeded", '<div class="inspection preview"></div>')
      showSimulation(modal, data, result, result.simulation, watch => inspect(watch.address, false, undefined, watch))
    } else if (output) output.innerHTML = readResult(result.result, height)
    else notice(String(result.result))
  }, output, () => changes)
}

const mutate = (cmd: Command) => {
  if (!connection.blocked) submit(command(data, cmd), true)
}
type OpenDetail = { query: string, result: Detail, pane: Pane, limit: number, watch?: Comparison }
const trail: OpenDetail[] = []
const routeQuery = () => /^#search\/(0x[\da-f]{40}(?:[\da-f]{24})?|\d{1,15})$/i.exec(location.hash)?.[1]
let pending = routeQuery()
const selectorRoute = () => /^#code\/[^/]+\/(?:read|write)\/(0x[0-9a-f]{8})$/i.exec(location.hash)?.[1].toLowerCase()
let jump = selectorRoute()
let displayed = location.hash
const scroll = new Map<string, number>()
history.scrollRestoration = "manual"
// A native dialog's close event may arrive after navigation. Only clear
// the permalink which actually opened this inspection.
let dialogRoute: string | undefined

function displayDetail() {
  const entry = trail.at(-1)
  if (!entry) return
  const { query, result, pane, limit } = entry
  const title = result.type === "receipt" ? "Transaction details" : result.type === "account" ? "Address details" : "Block details"
  const path = location.origin + location.pathname + "#search/" + encodeURIComponent(query)
  show(title, details(data, result, pane, path, trail.length > 1, limit))
  const root = modal.querySelector<HTMLElement>("[data-inspector]")
  if (root && result.type === "account" && result.value.address && result.value.code) {
    mountInspector(root, data, result.value.address, from, result.value.code, entry.watch)
  }
  modal.scrollTop = 0
  modal.querySelector<HTMLButtonElement>(".tabs [aria-pressed=true]")?.focus({ preventScroll: true })
}

function inspect(input: string, linked = false, lookup?: HTMLFormElement, watch?: Comparison) {
  const text = input.trim().replace(/^#(?=\d+$)/, "")
  const query = data.contracts.find(c => c.name === text)?.address ?? text
  const field = lookup?.querySelector("input")
  const message = lookup?.querySelector("output")
  const task = inspectTransaction(data, query)
  const current = () => !field || (field.isConnected && field.value === input)
  const search = field && message ? task.pipe(Effect.catchAll(error => Effect.sync(() => {
    if (!current()) return
    field.setAttribute("aria-invalid", "true")
    message.textContent = error.message
    field.focus({ preventScroll: true })
  }))) : task
  run(search, result => {
    if (!result || !current() || (linked && routeQuery() !== query)) return
    field?.removeAttribute("aria-invalid")
    message?.replaceChildren()
    if (!modal.open || !modal.querySelector(".inspection")) {
      trail.length = 0
      dialogRoute = linked ? query : undefined
    }
    if (trail.length >= 12) trail.shift()
    if (watch) watched = watch
    trail.push({ query, result, pane: watch ? "Storage" : "Overview", limit: 20, watch })
    toast.hidden = true
    displayDetail()
  })
}

function openRoute() {
  if (data && jump && !busy) {
    const [_, name] = location.hash.split("/")
    const target = data.contracts.some(c => c.name === name) &&
      document.querySelector<HTMLFormElement>(`form[data-selector="${jump}"]`)
    jump = undefined
    if (target) {
      target.scrollIntoView({ block: "center" })
      target.focus({ preventScroll: true })
    } else notice("Method unavailable in this deployment", true)
  }
  if (data && pending && !busy) {
    const query = pending
    pending = undefined
    inspect(query, true)
  }
  if (data && !busy) {
    const load = pages.load(data)
    if (load) run(load, () => render(true))
  }
}
function navigate(destination: Destination) {
  if (busy || !data) return
  modal.close()
  if ("action" in destination) {
    $(`header [data-action="${destination.action}"]`).click()
    return
  }
  const path = "query" in destination ? "search/" + destination.query : destination.route
  if (location.hash !== "#" + path) {
    location.hash = path
    return
  }
  pending = routeQuery()
  jump = selectorRoute()
  if (!pending && !jump) { window.scrollTo(0, 0); $("main").focus() }
  openRoute()
}

function launch() {
  if (!data || busy || editor.drawing || modal.open || connection.blocked) return
  show("Quick search", launcher)
  quickSearch($(".launcher"), data, navigate)
}

document.addEventListener("keydown", event => {
  if (event.key.toLowerCase() !== "k" || !((event.ctrlKey || event.metaKey) && !event.altKey) || event.isComposing) return
  event.preventDefault()
  if (event.repeat) return
  if (modal.querySelector(".launcher")) modal.close()
  else launch()
})

const switchAccount = (address: string) => run(selectWallet(address), useAddress)

function pay(form: HTMLFormElement, max = false) {
  run(payment(data, from, form, max), result => {
    if (result?.hash) {
      clearQuote(form)
      modal.close()
      notice("Sent local ETH in block #" + result.block, false, result.hash)
    }
  }, undefined, result => !!result?.hash)
}

document.addEventListener("click", event => {
  if ((event.target as Element).closest(".skip")) {
    event.preventDefault()
    $("main").focus()
    return
  }
  if ((event.target as Element).closest(".address-links a")) modal.close()
  const button = (event.target as Element).closest("button")
  if (!button || busy) return
  const d = button.dataset
  if (d.action === "reload") return location.reload()
  if (d.action === "retry") return run(refresh.pipe(Effect.catchAll(() => Effect.void)))
  if (!data) return
  const clipboard = d.action === "copy-raw" ? modal.querySelector(".raw")?.textContent : d.copy
  if (clipboard != null) return run(Effect.tryPromise(() => navigator.clipboard.writeText(clipboard)), () => {
    if (!modal.open) return notice("Copied to clipboard")
    modal.querySelector(".copied")?.remove()
    const confirmation = document.createElement("span")
    confirmation.className = "copied"
    confirmation.role = "status"
    confirmation.textContent = "Copied"
    modal.querySelector(".section-title")?.append(confirmation)
    setTimeout(() => confirmation.remove(), 1800)
  })
  if (connection.blocked && !["close", "theme", "undo", "redo", "clear", "grid", "sample", "erase"].includes(d.action ?? "") && !d.color) {
    return notice("Reconnect to ZEVM to continue", true)
  }
  if (d.user) return switchAccount(d.user)
  if (d.query) return inspect(d.query)
  if (d.page && (d.list === "transactions" || d.list === "blocks" || d.list === "events")) {
    const list = d.list
    const { name } = route(location.hash, data)
    return run(pages.move(data, list, name, d.page), () => {
      render(true)
      const target = list === "events" ? ".details" : list === "blocks" ? ".blocks" : ".history"
      $(target)?.scrollIntoView({ block: "start" })
    })
  }
  const detail = trail.at(-1)
  if (d.pane && detail) {
    detail.pane = d.pane as Pane
    displayDetail()
    return
  }
  if (editor.drawing || editor.action(d)) return
  if (d.tab || d.contract) {
    if (modal.open) modal.close()
    const { name } = route(location.hash, data)
    location.hash = "code/" + (d.contract ?? name) + "/" + (d.tab?.toLowerCase() ?? "read")
    return
  }
  switch (d.action) {
    case "example": {
      const form = button.form!
      const inputs = new FormData(form)
      const task = example(data, route(location.hash, data).name, Number(form.dataset.index), from,
        inputs.getAll("arg").map(String), String(inputs.get("value") || "0"))
      return run(task, recipe => {
        show("Effect TypeScript", `<div class="recipe">
          <p>Add <code>&lt;button id="run"&gt;Run&lt;/button&gt;</code> and <code>&lt;pre id="output"&gt;&lt;/pre&gt;</code> to your page. Paste this into your web entry point. Running it leaves the local chain unchanged.</p>
          <pre class="raw" tabindex="0">${highlight(recipe.source, esc)}</pre>
          <div class="row"><button data-action="copy-raw">${icon("copy",15)} Copy code</button>
          <button class="primary" id="try-example">${icon("run",15)} ${recipe.mode === "read" ? "Run read" : "Run simulation"}</button></div>
          <div class="example-status"></div><output role="status"></output></div>`)
        const output = $<HTMLOutputElement>(".recipe output")
        const label = $(".example-status")
        $("#try-example").onclick = () => run(recipe.action, result => {
          label.textContent = (recipe.mode === "read" ? "Read" : "Simulation") + " · Block #" + result.block + (result.gas ? " · " + Number(result.gas).toLocaleString("en-US") + " gas" : "")
          output.textContent = JSON.stringify(result, null, 2)
        }, output)
      }, form.querySelector("output")!)
    }
    case "changes": return run(Effect.tryPromise(() => import("./changes.ts")), module => {
      show("Compare builds", '<div class="build-review"></div>')
      module.mount($(".build-review"), data.session)
    })
    case "recording": return run(recording(data.session), record => {
      show("Test replay", '<div class="recording"></div>')
      mountRecording($(".recording"), data.session, record)
    })
    case "quick": return launch()
    case "retry-history": pages.retry(); return openRoute()
    case "export-events": {
      const contract = route(location.hash, data).name
      const { event, field, match } = pages.filter ?? {}
      const filter = { contract, event, field, match }
      const { epoch, chainId } = data
      return run(eventHistory(data, filter), items => {
        const link = document.createElement("a")
        const json = JSON.stringify({ chainId, epoch, filter, items }, null, 2)
        link.href = URL.createObjectURL(new Blob([json], { type: "application/json" }))
        link.download = contract + "-events.json"
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
        notice("Exported " + items.length + (items.length === 1 ? " event" : " events"))
      })
    }
    case "previous":
      trail.pop()
      return displayDetail()
    case "more-logs":
      if (detail?.result.type === "receipt") detail.limit = showMoreEvents(button, detail.result, detail.limit)
      return
    case "me": {
      const field = button.parentElement!.querySelector("input")!
      field.value = from
      field.dispatchEvent(new Event("input", { bubbles: true }))
      field.focus()
      return
    }
    case "close": return modal.close()
    case "theme":
      dark = !dark
      preference("theme", dark ? "dark" : "light")
      document.documentElement.classList.toggle("dark", dark)
      button.innerHTML = icon(dark ? "sun" : "moon")
      return
    case "wallet": return show("Local wallet", walletView(data, from))
    case "network": return network()
    case "recheck": return watched && inspect(watched.address, false, undefined, watched)
    case "forget-slot":
      watched = undefined
      network()
      return
    case "expand":
      show("PixelBoard", '<canvas class="zoom"></canvas>')
      editor.preview($("dialog canvas"))
      return
    case "paint":
    case "simulate": {
      const { method, args } = editor.transaction()
      const send = d.action === "paint"
      const task = methodCall(data, "PixelBoard", from, send ? "write" : "simulate", method, args)
      return submit(send ? task.pipe(Effect.tap(() => Effect.sync(() => editor.confirmed()))) : task, send)
    }
    case "mine": return mutate({ _tag: "Mine" })
    case "snapshot":
      if (data.snapshot) return show("Restore snapshot?", '<p>Discard all local transactions and balance changes after this snapshot.</p><button class="primary" data-action="revert">Restore snapshot</button>')
      return mutate({ _tag: "Snapshot" })
    case "revert": return mutate({ _tag: "Revert" })
    case "fund": return mutate({ _tag: "Fund", to: from })
    case "transfer": return show("Send local ETH", transferView(data, from))
    case "max": return pay($<HTMLFormElement>("#transfer"), true)
    case "unit": return run(Effect.try({ try: () => toggleUnit($<HTMLFormElement>("#transfer")), catch: e => e as Error }))
    case "connect": {
      const wallet = (window as Window & { ethereum?: { request: (p: {method: string}) => Promise<string[]> } }).ethereum
      return run(Effect.gen(function* () {
        if (!wallet) return yield* Effect.fail(Error("No browser wallet found"))
        const [address] = yield* Effect.tryPromise(() => wallet.request({ method: "eth_requestAccounts" }))
        if (!address) return yield* Effect.fail(Error("The wallet did not return an account"))
        return yield* selectWallet(address)
      }), useAddress)
    }
  }
})

document.addEventListener("submit", event => {
  event.preventDefault()
  if (connection.blocked) return notice("Reconnect to ZEVM to continue", true)
  const form = event.target as HTMLFormElement
  const fields = new FormData(form, event.submitter)
  const get = (name: string) => String(fields.get(name) ?? "")
  switch (form.id) {
    case "advance": return mutate({ _tag: "Advance", seconds: Number(get("seconds")) })
    case "transfer": return pay(form)
    case "alias": return switchAccount(get("address"))
    case "lookup": return inspect(get("query"), false, form)
    case "indexed": {
      const query = new URLSearchParams({ event: form.dataset.event!, field: get("field"), match: get("match").trim() })
      location.hash = location.hash.split("?")[0] + "?" + query
      return
    }
  }
  const mode = get("mode") as "read" | "write" | "simulate"
  const contract = route(location.hash, data).name, index = Number(form.dataset.index)
  const fn = data.contracts.find(c => c.name === contract)?.abi[index]
  if (fn?.type !== "function") return
  const args = fields.getAll("arg").map(String)
  const output = form.querySelector("output")!
  const request = command(data, { _tag: "Call", from, mode, contract, index, args, value: get("value") || "0" })
  clearInvalid(form)
  submit(parseInputs(fn as Method, args).pipe(
    Effect.tapError(error => Effect.sync(() => showInvalid(form, error, output.id))),
    Effect.flatMap(() => request)
  ), mode === "write", output)
})

document.addEventListener("input", e => {
  const lookup = (e.target as Element).closest<HTMLInputElement>("#lookup input")
  if (lookup) {
    lookup.removeAttribute("aria-invalid")
    lookup.form?.querySelector("output")?.replaceChildren()
    return
  }
  const transfer = (e.target as Element).closest<HTMLFormElement>("#transfer")
  if (transfer) return clearQuote(transfer)
  const form = (e.target as Element).closest("form.method")
  if (form) {
    clearInvalid(form)
    form.querySelector("output")?.replaceChildren()
  }
})
document.addEventListener("change", e => {
  if (e.target instanceof HTMLSelectElement && e.target.id === "deployed") {
    location.hash = "code/" + e.target.value + "/read"
    return
  }
  if (e.target instanceof HTMLSelectElement && e.target.form?.id === "indexed") {
    const selected = e.target.selectedOptions[0]
    const input = $<HTMLInputElement>("#indexed input")
    input.placeholder = selected.dataset.hint!
    input.value = ""
    $("#indexed button[data-action=me]").hidden = selected.dataset.type !== "address"
    input.focus()
    return
  }
  const select = (e.target as Element).closest<HTMLSelectElement>(".filters select")
  if (select) location.hash = filterLink(select)
})

window.addEventListener("hashchange", () => {
  toast.hidden = true
  if (modal.open) modal.close()
  pending = routeQuery()
  jump = selectorRoute()
  const filtering = displayed.split("?")[0] === location.hash.split("?")[0]
  scroll.set(displayed, window.scrollY)
  if (scroll.size > 100) scroll.delete(scroll.keys().next().value!)
  displayed = location.hash
  if (data) {
    const focus = document.activeElement
    const active = focus?.matches("#deployed") ? "#deployed" : focus?.matches("[data-tab]") ? '[data-tab][aria-pressed="true"]' :
      focus?.matches("[data-contract]") ? '[data-contract][aria-pressed="true"]' :
      focus?.matches("nav a, a.brand") ? "main" : undefined
    render(filtering)
    if (!jump && !filtering) window.scrollTo(0, scroll.get(displayed) ?? 0)
    if (active) document.querySelector<HTMLElement>(active)?.focus({ preventScroll: true })
  }
  openRoute()
})
modal.addEventListener("close", () => {
  if (modal.open) return
  modal.replaceChildren()
  if (dialogRoute && routeQuery() === dialogRoute && !pending) {
    history.replaceState(null, "", "#search")
    displayed = "#search"
  }
  dialogRoute = undefined
  trail.length = 0
})
modal.addEventListener("click", event => { if (event.target !== modal) return
  const { left, top, right, bottom } = modal.getBoundingClientRect()
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) modal.close() })
Effect.runFork(Stream.runForEach(versions, result => Effect.sync(() => {
  if (connection.changed || document.hidden) return
  if (Either.isLeft(result)) {
    if (!connection.offline) connection.set("offline")
    return
  }
  connection.diagnostics(result.right.issues)
  if (busy || editor.drawing) return
  if (!data || connection.offline || data.revision !== result.right.revision || data.session !== result.right.session) {
    run(refresh.pipe(Effect.catchAll(() => Effect.sync(() => {
      if (!connection.offline) connection.set("offline")
    }))))
  }
})))

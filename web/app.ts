import { Effect, Either, Stream } from "effect"
import { checksum, command, contract, inspectTransaction, state, versions, type Session, type ResponseData } from "./client.ts"
import { avatar, balance, color, copy, debug, draw, esc, explorer, format, navigation, playground, short, tool } from "./views.ts"
import { icon } from "./icons.ts"
import type { Command } from "../src/inputs.ts"

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const modal = $<HTMLDialogElement>("dialog")
const toast = $("#toast")
let data: Session, from = "", x = 21, y = 5, selected = 3
let grid = true, dark = localStorage.theme === "dark", busy = false, offline = false
let debugName = "PixelBoard", tab = "Read"
let timer: ReturnType<typeof setTimeout>

function notice(text: string, failed = false) {
  clearTimeout(timer)
  toast.hidden = false
  toast.textContent = text
  toast.className = failed ? "failure" : ""
  timer = setTimeout(() => { toast.hidden = true }, 4200)
}

function show(title: string, body: string) {
  modal.innerHTML = `<div class="section-title"><h2 id="modal-title">${esc(title)}</h2>${tool("close","Close","close")}</div>${body}`
  if (!modal.open) modal.showModal()
}

function useAddress(value: string) {
  from = localStorage.account = value
  modal.close()
  render()
}

function wallet() {
  show("Local wallet", `<div class="row wallet-head">${avatar(from)}${copy(from)}<button data-action="transfer">Send ETH</button></div>
    <p>Switch between funded ZEVM accounts. Balances exist only in this session.</p>
    <div class="accounts">${data.accounts.map(a => `<button class="plain" data-user="${a.address}" aria-pressed="${a.address === from.toLowerCase()}">${avatar(a.address)}<span class="mono">${short(a.address)}</span><small>${balance(a.balance)}</small></button>`).join("")}</div>
    <form id="alias"><label>Impersonate a local address<input name="address" placeholder="0x…" required></label>
    <div class="row"><button>Use address</button><button type="button" data-action="connect">Use browser wallet</button></div></form>
    <p>Only the address is used. ZEVM impersonates it locally without requesting signatures.</p>`)
}

function network() {
  show("Chain controls", `<p>ZEVM Local · Chain ${data.chainId} · Block #${data.blocks[0].height}</p>
    <div class="row"><button data-action="mine">${icon("pick")}Mine block</button>
    <button data-action="snapshot">${icon("camera")}${data.snapshot ? "Restore snapshot" : "Snapshot"}</button></div>
    <form id="advance"><label>Advance time in seconds<input name="seconds" type="number" min="1" max="31536000" value="3600" required></label>
    <button>${icon("clock")}Advance and mine</button></form>
    <p>Read-only JSON-RPC endpoint</p>
    <button class="plain mono copy" data-copy="${location.origin}/rpc">${location.origin}/rpc ${icon("copy",14)}</button>
    <p>Restarting the server resets this in-memory chain.</p>`)
}

function repaint() {
  const canvas = $<HTMLCanvasElement>("canvas")
  if (canvas) draw(canvas, data, x, y, grid)
}

function selectCell(nextX: number, nextY: number) {
  x = Math.max(0, Math.min(nextX, data.width - 1))
  y = Math.max(0, Math.min(nextY, data.height - 1))
  $<HTMLInputElement>("#x").value = String(x)
  $<HTMLInputElement>("#y").value = String(y)
  repaint()
}

function render() {
  const page = ["code","search"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "play"
  document.documentElement.classList.toggle("dark", dark)
  $("header").innerHTML = navigation(page, from, dark)
  $("main").innerHTML = page === "code" ? debug(data, debugName, tab) : page === "search" ?
    explorer(data) : playground(data, from, x, y, selected)
  const canvas = $<HTMLCanvasElement>("canvas")
  if (!canvas) return
  repaint()
  function coords(e: MouseEvent) {
    const rect = canvas.getBoundingClientRect()
    return [Math.floor((e.clientX - rect.left) * data.width / rect.width),
      Math.floor((e.clientY - rect.top) * data.height / rect.height)] as const
  }
  canvas.onclick = e => selectCell(...coords(e))
  canvas.onmousemove = e => { $("#cursor").textContent = "X " + coords(e)[0] + "   Y " + coords(e)[1] }
  canvas.onmouseleave = () => { $("#cursor").textContent = data.width + " × " + data.height + " pixels" }
  canvas.onkeydown = e => {
    if (!e.key.startsWith("Arrow")) return
    e.preventDefault()
    selectCell(x + Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft"),
      y + Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp"))
  }
  for (const key of ["x","y"]) {
    const input = $<HTMLInputElement>("#" + key)
    input.onchange = () => {
      const value = Math.trunc(input.valueAsNumber || 0)
      selectCell(key === "x" ? value : x, key === "y" ? value : y)
    }
  }
}

const refresh = Effect.gen(function* () {
  const next = yield* state
  if (data && data.session !== next.session) { location.reload(); return }
  data = next
  if (!from) from = yield* checksum(localStorage.account || data.accounts[0].address).pipe(
    Effect.orElse(() => checksum(data.accounts[0].address))
  )
  render()
})

function run<A, E>(task: Effect.Effect<A, E>, done: (value: A) => void = () => {}) {
  if (busy) return
  busy = true
  document.body.setAttribute("aria-busy", "true")
  Effect.runFork(task.pipe(
    Effect.tap(value => Effect.sync(() => done(value))),
    Effect.catchAllCause(cause => Effect.sync(() => {
      const message = String(cause).split("\n")[0].replace(/^Error: /, "")
      if (modal.open) {
        modal.querySelector(".error")?.remove()
        modal.insertAdjacentHTML("beforeend", `<p role="alert" class="error">${esc(message)}</p>`)
      } else notice(message, true)
    })),
    Effect.ensuring(Effect.sync(() => {
      busy = false
      document.body.removeAttribute("aria-busy")
    }))
  ))
}

function submit(task: ReturnType<typeof command>, changes: boolean, output?: HTMLOutputElement) {
  run(task.pipe(Effect.tap(() => changes ? refresh : Effect.void)), (result: ResponseData) => {
    modal.close()
    if (result.hash) notice("Confirmed in block #" + data.blocks[0].height + " · " + short(result.hash))
    else if (result.trace) {
      show("Simulation succeeded", `<p>No state changed. Estimated gas <strong>${Number(result.gas).toLocaleString("en-US")}</strong></p>
        ${result.result === undefined ? "" : `<pre>${format(result.result)}</pre>`}
        <h3>ZEVM call trace</h3><pre>${format(result.trace)}</pre>`)
    } else if (output) output.innerHTML = `<pre>${format(result.result)}</pre>`
    else notice(String(result.result))
  })
}

const mutate = (cmd: Command) => submit(command(cmd), true)
const inspect = (query: string) => run(inspectTransaction(data, query), result =>
  show("Explorer details", `<pre>${format(result)}</pre>`))
const switchAccount = (address: string) => run(checksum(address), useAddress)

document.addEventListener("click", event => {
  const button = (event.target as Element).closest("button")
  if (!button || !data || busy) return
  const d = button.dataset
  if (d.copy) return run(Effect.tryPromise(() => navigator.clipboard.writeText(d.copy!)), () => notice("Copied to clipboard"))
  if (d.user) return switchAccount(d.user)
  if (d.query) return inspect(d.query)
  if (d.color) {
    selected = Number(d.color)
    document.querySelectorAll("[data-color]").forEach(el => el.setAttribute("aria-pressed", String(button === el)))
    $("#hex").textContent = color(selected)
    return
  }
  if (d.tab) { tab = d.tab; render(); return }
  if (d.contract) { debugName = d.contract; tab = "Read"; render(); return }
  switch (d.action) {
    case "close": return modal.close()
    case "theme":
      dark = !dark
      localStorage.theme = dark ? "dark" : "light"
      document.documentElement.classList.toggle("dark", dark)
      button.innerHTML = icon(dark ? "sun" : "moon")
      return
    case "wallet": return wallet()
    case "network": return network()
    case "grid": grid = !grid; repaint(); return
    case "expand":
      show("PixelBoard", '<canvas class="zoom"></canvas>')
      draw($("dialog canvas"), data, x, y, grid)
      return
    case "paint":
    case "simulate": {
      const board = contract(data, "PixelBoard", from)
      const args = [x, y, selected].map(String)
      const send = d.action === "paint"
      return submit(send ? board.write("paint", args) : board.simulate("paint", args), send)
    }
    case "mine": return mutate({ _tag: "Mine" })
    case "snapshot":
      if (data.snapshot) return show("Restore snapshot?", '<p>Discard all local transactions and balance changes after this snapshot.</p><button class="primary" data-action="revert">Restore snapshot</button>')
      return mutate({ _tag: "Snapshot" })
    case "revert": return mutate({ _tag: "Revert" })
    case "fund": return mutate({ _tag: "Fund", to: from })
    case "transfer":
      return show("Send local ETH", `<form id="transfer"><label>To<input name="to" required placeholder="0x…"></label>
        <label>Amount in ETH<input name="value" required inputmode="decimal" value="0.1"></label><button class="primary">Send ETH</button></form>`)
    case "connect": {
      const wallet = (window as Window & { ethereum?: { request: (p: {method: string}) => Promise<string[]> } }).ethereum
      return run(Effect.gen(function* () {
        if (!wallet) return yield* Effect.fail(Error("No browser wallet found"))
        const [address] = yield* Effect.tryPromise(() => wallet.request({ method: "eth_requestAccounts" }))
        return yield* checksum(address)
      }), useAddress)
    }
  }
})

document.addEventListener("submit", event => {
  event.preventDefault()
  const form = event.target as HTMLFormElement
  const fields = new FormData(form, event.submitter)
  const get = (name: string) => String(fields.get(name) ?? "")
  switch (form.id) {
    case "advance": return mutate({ _tag: "Advance", seconds: Number(get("seconds")) })
    case "transfer": return mutate({ _tag: "Transfer", from, to: get("to"), value: get("value") })
    case "alias": return switchAccount(get("address"))
    case "lookup": return inspect(get("query"))
  }
  const mode = get("mode") as "read" | "write" | "simulate"
  submit(command({ _tag: "Call", from, mode, contract: debugName, index: Number(form.dataset.index),
    args: fields.getAll("arg").map(String), value: get("value") || "0" }), mode === "write", form.querySelector("output")!)
})

window.addEventListener("hashchange", () => { if (data) render() })
modal.addEventListener("close", () => { if (!modal.open) modal.replaceChildren() })
modal.addEventListener("click", event => { if (event.target !== modal) return
  const { left, top, right, bottom } = modal.getBoundingClientRect()
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) modal.close() })
Effect.runFork(Stream.runForEach(versions, result => Effect.sync(() => {
  if (Either.isLeft(result)) {
    if (!offline) notice("Connection lost. Waiting for ZEVM…", true)
    offline = true
    return
  }
  if (busy) return
  if (!data || offline || data.revision !== result.right.revision || data.session !== result.right.session) {
    offline = false
    run(refresh)
  }
})))

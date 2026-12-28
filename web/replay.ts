import { Effect } from "effect"
import type { Action, Scenario } from "../src/recording.ts"
import { esc, format, short } from "./views.ts"
import { icon } from "./icons.ts"

type Recording = Scenario & { stopped?: string }
type Result = { passed: number } | { failed: string }

function send<A>(session: string, through: number) {
  return Effect.tryPromise({
    try: async signal => {
      const response = await fetch("/api/replay", {
        signal, method: "POST", headers: { "content-type": "application/json", "if-match": '"' + session + '"' },
        body: JSON.stringify({ through })
      })
      const data = await response.json()
      if (!response.ok) throw Error(data.error || "Unable to read the current recording")
      return data as A
    },
    catch: cause => cause instanceof Error ? cause : Error("ZEVM is offline")
  }).pipe(Effect.timeout("30 seconds"))
}

export const recording = (session: string) => send<Recording>(session, 0)
const title = (action: Action) => action._tag === "Call" ? action.contract + "." + action.method.split("(")[0] :
  ({ Advance: "Advance time", Snapshot: "Take snapshot", Revert: "Restore snapshot",
    Mine: "Mine block", Fund: "Fund account", Transfer: "Transfer ETH" })[action._tag]

export function mountRecording(root: HTMLElement, session: string, record: Recording) {
  const { steps, stopped, fork } = record
  const fresh = fork ? "fresh fork at block #" + fork.block : "fresh ZEVM"
  if (!steps.length) {
    root.innerHTML = `<p>${esc(stopped || "Run a read, simulation or write, then return here to save your first test.")}</p>`
    return
  }
  let through = steps.length
  const rows = steps.map(({ action, expect }, i) => {
    const caption = (action._tag === "Call" ? action.mode + " · " : "") + expect.status
    return `<button class="plain" data-step="${i + 1}" aria-pressed="false">
      <span>${i + 1}</span><span><b>${esc(title(action))}</b>
      <small class="${expect.status}">${esc(caption)}</small></span>${icon("next", 15)}</button>`
  })
  root.innerHTML = `<p>Select the last step to include. Replay starts on a ${fresh} and leaves this chain unchanged.</p>
    ${stopped ? `<p class="replay-warning">${esc(stopped)}</p>` : ""}
    <div class="replay-grid">
      <div class="steps" role="group" aria-label="Last step to include">${rows.join("")}</div>
      <section aria-label="Selected step"></section>
    </div>
    <output aria-live="polite"></output>
    <div class="replay-actions"><button class="primary" id="replay"></button>
      <button id="save-case" disabled>${icon("download",16)} Save test</button></div>
    <p class="privacy">Check all inputs and addresses, including restored steps. Save the JSON in <code>scenarios/</code> and run <code>bun run test</code>.${fork ? " Set <code>FORK_URL</code> when you run it, or this case is skipped." : ""}</p>`
  const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const run = find<HTMLButtonElement>("#replay")
  const save = find<HTMLButtonElement>("#save-case")
  const status = find("output")
  const group = find(".steps")
  const choices = [...group.querySelectorAll("button")]
  const count = () => through + (through === 1 ? " step" : " steps")
  const select = (number: number) => {
    through = number
    const { action, expect } = steps[number - 1]
    for (const [i, button] of choices.entries()) button.setAttribute("aria-pressed", String(i + 1 === number))
    const events = expect.events?.map(e => [e.emitter, e.eventName].filter(Boolean).join("."))
    const from = "from" in action ? action.from : undefined
    const types = action._tag === "Call" ? action.method.slice(action.method.indexOf("(")).replaceAll(",", ", ") : ""
    const summary = expect.message || (events?.length ? events.slice(0, 3).join(", ") +
      (events.length > 3 ? " and " + (events.length - 3) + " more" : "") :
      expect.result === undefined ? "No events" : (typeof expect.result === "string" ? expect.result : JSON.stringify(expect.result)).slice(0, 140))
    find("section").innerHTML = `<span class="step-label">Step ${number} of ${steps.length}</span>
      <h3>${esc(title(action))}${types ? `<code>${esc(types)}</code>` : ""}</h3>
      ${from ? `<div class="mono">${esc(short(from))}</div>` : ""}
      <div class="assertion ${expect.status}"><strong>${expect.status === "rejected" ? "Expected rejection" : "Expected result"}</strong>
        <div>${esc(summary)}</div></div>
      <details><summary>Inputs and assertions</summary><pre>${format(steps[number - 1])}</pre></details>`
    status.textContent = ""
    status.className = ""
    save.disabled = true
    run.innerHTML = icon("run", 16) + " Replay " + count()
  }
  group.addEventListener("click", event => {
    const value = (event.target as Element).closest("button")?.dataset.step
    if (value && !run.disabled) select(Number(value))
  })
  select(through)
  const reveal = () => {
    const selected = choices[through - 1].getBoundingClientRect()
    const bounds = group.getBoundingClientRect()
    if (selected.bottom > bounds.bottom) group.scrollTop += selected.bottom - bounds.bottom + 6
    else if (selected.top < bounds.top) group.scrollTop -= bounds.top - selected.top + 6
  }
  reveal()
  const resize = new ResizeObserver(reveal)
  resize.observe(group)
  root.closest("dialog")?.addEventListener("close", () => resize.disconnect(), { once: true })
  run.onclick = () => {
    if (run.disabled) return
    run.disabled = save.disabled = true
    status.textContent = "Replaying on a " + fresh + "…"
    status.className = ""
    Effect.runFork(send<Result>(session, through).pipe(
      Effect.catchAll(() => Effect.succeed({ failed: "Could not finish replay. Check the local node and try again." })),
      Effect.tap(result => Effect.sync(() => {
        if (!root.isConnected) return
        const ok = "passed" in result
        status.className = ok ? "verified" : "failed"
        status.textContent = ok ? count() + " passed on a fresh chain." : result.failed
        run.disabled = false
        save.disabled = !ok
      }))
    ))
  }
  save.onclick = () => {
    if (save.disabled) return
    const selected: Scenario = { version: 1, ...(fork && { fork }), steps: steps.slice(0, through) }
    const file = new Blob([JSON.stringify(selected, null, 2) + "\n"], { type: "application/json" })
    const link = document.createElement("a")
    link.download = "scenario-" + through + ".json"
    link.href = URL.createObjectURL(file)
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
}

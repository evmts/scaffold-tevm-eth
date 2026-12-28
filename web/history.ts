import { Effect } from "effect"
import type { Activity, Block, HistoryResult, Log, Page, PageRequest } from "../src/history.ts"
import { command, type Session } from "./client.ts"
import { icon } from "./icons.ts"

type List = PageRequest["list"]

type Filter = Pick<PageRequest, "list" | "contract" | "address" | "kind" | "event" | "field" | "match">

export function historyFilter(hash: string): Filter | undefined {
  const [path, query] = hash.split("?")
  const params = new URLSearchParams(query)
  if (path === "#search") {
    const kind = params.get("kind")
    const address = params.get("address") || undefined
    const action = kind === "Call" || kind === "Transfer" || kind === "Deploy" ? kind : undefined
    if (action || address) return { list: "transactions", contract: "", address, kind: action }
  }
  const events = /^#code\/([^/]+)\/events$/.exec(path)
  const event = params.get("event")
  if (events && event) {
    const filter: Filter = { list: "events", contract: events[1], event }
    if (params.has("field") || params.has("match")) {
      return { ...filter, field: params.get("field") ?? "", match: params.get("match") ?? "" }
    }
    return filter
  }
}

export function filterLink(select: HTMLSelectElement) {
  const params = new URLSearchParams()
  for (const input of select.closest(".filters")!.querySelectorAll("select")) {
    if (input.value) params.set(input.name, input.value)
  }
  const path = select.name === "event" ? location.hash.split("?")[0] : "#search"
  return path + (params.size ? "?" + params : "")
}

// Older pages stay anchored when another client mines. The first page is
// always live. A chain restore invalidates every cursor, even at equal height.
export class Pages {
  private epoch = -1
  private stacks = new Map<string, HistoryResult[]>()

  filter?: Filter
  private revision = -1
  private latest?: HistoryResult
  error?: string

  update(session: Session, hash: string) {
    const filter = historyFilter(hash)
    if (session.epoch !== this.epoch || JSON.stringify(filter) !== JSON.stringify(this.filter)) {
      if (session.epoch !== this.epoch) this.stacks.clear()
      else {
        // Changing the transaction or event filter leaves block browsing intact.
        for (const view of [this.filter, filter]) {
          if (view) this.stacks.delete(view.list === "events" ? "events/" + view.contract : view.list)
        }
      }
      this.filter = filter
      this.revision = -1
      this.latest = undefined
      this.error = undefined
    }
    this.epoch = session.epoch
  }

  // Only the active filter needs an extra query. A late response from
  // another route must never replace the current selection.
  load(session: Session) {
    const selected = this.filter
    if (!selected || this.revision === session.revision) return
    this.revision = session.revision
    return command(session, { _tag: "History", ...selected, cursor: "", epoch: session.epoch }).pipe(
      Effect.match({
        onFailure: error => {
          if (selected === this.filter) this.error = error.message
        },
        onSuccess: ({ result }) => {
          if (selected !== this.filter) return
          this.error = undefined
          this.latest = result as HistoryResult
        }
      })
    )
  }

  retry() { this.revision = -1 }

  get pending() { return this.filter && !this.error && !this.latest }

  transactions(session: Session): Page<Activity> {
    const current = this.stacks.get("transactions")?.at(-1)
    const latest = this.filter?.list !== "transactions" ? session.transactions :
      this.latest?.list === "transactions" ? this.latest.page : { total: 0, next: null, items: [] }
    return current?.list === "transactions" ? { ...current.page, total: latest.total } : latest
  }

  blocks(session: Session): Page<Block> {
    const current = this.stacks.get("blocks")?.at(-1)
    return current?.list === "blocks" ? current.page : {
      items: session.blocks, total: session.blocks[0].height - session.first + 1, next: session.nextBlock
    }
  }

  events(session: Session, contract: string): Page<Log> {
    const current = this.stacks.get("events/" + contract)?.at(-1)
    const latest = this.filter?.list !== "events" ? session.logs[contract] :
      this.latest?.list === "events" ? this.latest.page : { total: 0, next: null, items: [] }
    return current?.list === "events" ? { ...current.page, total: latest.total } : latest
  }

  move(session: Session, list: List, contract: string, direction: string) {
    const key = list === "events" ? list + "/" + contract : list
    const stack = this.stacks.get(key) ?? []
    if (direction === "latest") return Effect.sync(() => { this.stacks.delete(key) })
    if (direction === "newer") return Effect.sync(() => { stack.pop() })
    const current = list === "events" ? this.events(session, contract) :
      list === "blocks" ? this.blocks(session) : this.transactions(session)
    if (!current.next) return Effect.void
    const filter = this.filter
    const params = filter?.list === list ? filter : { list, contract }
    return command(session, { _tag: "History", ...params, cursor: current.next, epoch: session.epoch }).pipe(
      Effect.map(({ result }) => {
        if (filter !== this.filter) return
        stack.push(result as HistoryResult)
        this.stacks.set(key, stack)
      })
    )
  }
}

export function pager(list: List, page: Page<unknown>, total: number) {
  if (total === page.items.length) return ""
  const last = total - (page.next ? Number(page.next.split(".")[0]) : 0)
  const first = last - page.items.length + 1
  const control = (action: string, label: string, disabled = false) =>
    `<button class="plain" data-list="${list}" data-page="${action}" ${disabled ? "disabled" : ""}>${label}</button>`
  return `<div class="pager">
    <span aria-live="polite">${first}–${last} of ${total}</span>
    <div class="row">${first > 1 ? control("latest", "Latest") : ""}
      ${control("newer", icon("next", 14) + "Newer", first === 1)}
      ${control("older", "Older" + icon("next",14), !page.next)}
    </div></div>`
}

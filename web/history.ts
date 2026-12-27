import { Effect } from "effect"
import type { Activity, Block, HistoryResult, Log, Page, PageRequest } from "../src/history.ts"
import { command, type Session } from "./client.ts"
import { icon } from "./icons.ts"

type List = PageRequest["list"]

// Older pages stay anchored when another client mines. The first page is
// always live. A chain restore invalidates every cursor, even at equal height.
export class Pages {
  private epoch = -1
  private stacks = new Map<string, HistoryResult[]>()

  update(session: Session) {
    if (session.epoch !== this.epoch) this.stacks.clear()
    this.epoch = session.epoch
  }

  transactions(session: Session): Page<Activity> {
    const current = this.stacks.get("transactions")?.at(-1)
    return current?.list === "transactions" ? current.page : session.transactions
  }

  blocks(session: Session): Page<Block> {
    const current = this.stacks.get("blocks")?.at(-1)
    return current?.list === "blocks" ? current.page : {
      items: session.blocks, total: session.blocks[0].height + 1, next: session.nextBlock
    }
  }

  events(session: Session, contract: string): Page<Log> {
    const current = this.stacks.get("events/" + contract)?.at(-1)
    return current?.list === "events" ? current.page : session.logs[contract]
  }

  move(session: Session, list: List, contract: string, direction: string) {
    const key = list === "events" ? list + "/" + contract : list
    const stack = this.stacks.get(key) ?? []
    if (direction === "latest") return Effect.sync(() => { this.stacks.delete(key) })
    if (direction === "newer") return Effect.sync(() => { stack.pop() })
    const current = list === "events" ? this.events(session, contract) :
      list === "blocks" ? this.blocks(session) : this.transactions(session)
    if (!current.next) return Effect.void
    return command(session, { _tag: "History", contract, list, cursor: current.next, epoch: session.epoch }).pipe(
      Effect.map(({ result }) => {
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

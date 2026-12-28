import { Effect, Option, Stream } from "effect"
import type { ContractName } from "../src/deploy.ts"
import type { EventArgs, EventName, FieldName } from "../src/bindings.ts"
import type { FeedPage, Log } from "../src/history.ts"
import { command, nextPoll, type Session } from "./client.ts"

export type EventFilter = Readonly<{
  contract: string
  event?: string
  field?: string
  match?: string
}>

type Position = { offset: number, epoch: number, through?: number, idle?: boolean }

function read(session: Session, filter: EventFilter, position: Position) {
  const { epoch, offset, through } = position
  return command(session, { ...filter, _tag: "Feed", offset, epoch, through }).pipe(
    Effect.map(response => response.result as FeedPage)
  )
}

// Capture the first page's high-water mark. A writer can append while the
// caller is exporting, but changing branch invalidates the entire export.
export function eventHistory(session: Session, filter: EventFilter) {
  return Effect.gen(function* () {
    const items: Log[] = []
    let position: Position = { offset: 0, epoch: session.epoch }
    while (true) {
      const page = yield* read(session, filter, position)
      if (page.reset) return yield* Effect.fail(Error("Snapshot restored. Refresh and export again."))
      items.push(...page.items)
      if (page.offset === page.through) return items
      position = { epoch: page.epoch, offset: page.offset, through: page.through }
    }
  })
}

// A subscriber owns a cursor. Interruption cancels either the in-flight
// HTTP request or the sleep. Consumers replace their cache on every reset.
export function watchEvents(session: Session, filter: EventFilter) {
  const start: Position = { epoch: -1, offset: 0 }
  return Stream.unfoldEffect(start, pos => Effect.gen(function* () {
    yield* nextPoll(pos.idle ? 1000 : 0)
    const page = yield* read(session, filter, pos)
    const next: Position = { epoch: page.epoch, offset: page.offset, idle: page.offset === page.through }
    return Option.some([page, next] as const)
  })).pipe(Stream.filter(page => page.reset || page.items.length > 0))
}

type Decoded<N extends ContractName, E extends EventName<N>> = Omit<Log, "args" | "eventName" | "emitter"> & {
  emitter: N, eventName: E, args: EventArgs<N, E>
}

// Prefer a generated binding when the contract is known at build time.
// The raw functions above also support user-selected contracts in Debug.
export function events<N extends ContractName, E extends EventName<N>>(session: Session, contract: N, event: E,
  where?: { field: FieldName<N, E>, match: string }) {
  const filter = { contract, event, ...where }
  const decode = (items: Log[]) => items as Decoded<N, E>[]
  return {
    history: eventHistory(session, filter).pipe(Effect.map(decode)),
    stream: watchEvents(session, filter).pipe(Stream.map(page => ({ ...page, items: decode(page.items) })))
  }
}

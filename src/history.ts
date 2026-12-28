import {
  AbiCodec, getBalance, getBlockByHash, getBlockByNumber, getBlockNumber, getCode, getTransactionByHash,
  getTransactionCount, getTransactionReceipt, type Address, type Hex, type LogObject
} from "@tevm/effect"
import { Effect } from "effect"
import { Address as VoltaireAddress } from "@tevm/voltaire/Address"
import type { Deployment } from "./deploy.ts"
import type { Fork } from "./fork.ts"
import { indexedFields } from "./topics.ts"
import { account, invalid, parse, validate, type Command } from "./inputs.ts"

type Pending = Pick<LogObject, "address" | "topics" | "data">
const emptyHash: Hex = `0x${"0".repeat(64)}`

export const decodeLogs = (logs: readonly (LogObject | Pending)[], contracts: readonly Deployment[]) => Effect.gen(function* () {
  const codec = yield* AbiCodec
  return yield* Effect.forEach(logs, (log): Effect.Effect<{ eventName: string, args: object, emitter?: string }> => {
    const emitter = contracts.find(c => c.address === log.address)
    if (!emitter) return Effect.succeed({ eventName: "Log", args: log, emitter: undefined })
    // The codec's LogObject type requires mined metadata. The ABI only uses
    // topics and data. Never return placeholder hashes in the decoded result.
    const input: LogObject = "transactionHash" in log ? log : {
      ...log, removed: false, logIndex: "0x0", transactionIndex: "0x0", blockNumber: "0x0",
      blockHash: emptyHash, transactionHash: emptyHash
    }
    return codec.decodeEventLog(emitter.abi, input).pipe(
      Effect.map(({ eventName, args }) => ({ eventName, args, emitter: emitter.name })),
      Effect.orElseSucceed(() => ({ eventName: "Log", args: log, emitter: emitter.name }))
    )
  })
})

const transaction = (hash: Hex, contracts: readonly Deployment[]) => Effect.gen(function* () {
  const receipt = yield* getTransactionReceipt(hash)
  if (!receipt) return yield* Effect.fail(invalid("Transaction not found"))
  const target = receipt.contractAddress ?? receipt.to
  const contract = contracts.find(c => c.address === target)
  const events = yield* decodeLogs(receipt.logs, contracts)
  const decoded = {
    hash, block: Number(receipt.blockNumber), gas: Number(receipt.gasUsed),
    ok: receipt.status === "0x1", from: receipt.from, to: target, contract: contract?.name,
    kind: receipt.contractAddress ? "Deploy" : contract ? "Call" : "Transfer", events
  }
  return { decoded, receipt }
})

type Decoded = Effect.Success<ReturnType<typeof transaction>>["decoded"]
export type Activity = Omit<Decoded, "events"> & { timestamp: number, eventName?: string, eventCount: number }
export type Log = Decoded["events"][number] & { hash: Hex, block: number, index: number, timestamp: number }
export type Block = { height: number, hash: Hex, timestamp: number, gas: number, transactionCount: number, upstream?: boolean }
export type Page<T> = { items: T[], total: number, next: string | null }
const pageSize = 12

// An exclusive cursor names the last item already displayed. The offset is
// measured from genesis, so appending new items never shifts an older page.
function page<T>(rows: T[], id: (row: T) => string, cursor = ""): Page<T> {
  const end = cursor ? Number(cursor.split(".")[0]) : rows.length
  if (cursor && (!Number.isSafeInteger(end) || end < 0 || end >= rows.length || cursor !== end + "." + id(rows[end]))) {
    throw invalid("History changed. Return to the latest page.")
  }
  const start = Math.max(0, end - pageSize)
  return {
    items: rows.slice(start, end).reverse(), total: rows.length,
    next: start > 0 ? start + "." + id(rows[start]) : null
  }
}

export type PageRequest = Extract<Command, { _tag: "History" }>
type FeedRequest = Extract<Command, { _tag: "Feed" }>
export type FeedPage = { epoch: number, reset: boolean, items: Log[], through: number, offset: number }

function topicWord(field: ReturnType<typeof indexedFields>[number], raw: string) {
  if (field.hashed) {
    if (!/^0x[0-9a-f]{64}$/i.test(raw)) throw invalid("Enter the 32-byte indexed topic hash")
    return raw.toLowerCase()
  }
  const value = parse(field, raw)
  if (typeof value === "string") return "0x" + value.slice(2).toLowerCase().padStart(64, "0")
  if (value instanceof Uint8Array) return "0x" + raw.slice(2).toLowerCase().padEnd(64, "0")
  if (typeof value === "bigint" || typeof value === "boolean") {
    return "0x" + BigInt.asUintN(256, BigInt(value)).toString(16).padStart(64, "0")
  }
  throw invalid("Unsupported indexed field")
}

// All lists hold references to the same rows. The empty key selects the
// unfiltered timeline. A new filter never scans or copies the full history.
function index<T extends { block: number }>() {
  const lists = new Map<string, T[]>()
  return {
    get: (key: string) => lists.get(key) ?? [],
    add(key: string, row: T) {
      const list = lists.get(key)
      if (list) list.push(row)
      else lists.set(key, [row])
    },
    trim(height: number) {
      for (const [key, list] of lists) {
        while (list.length && list.at(-1)!.block > height) list.pop()
        if (!list.length) lists.delete(key)
      }
    }
  }
}

// The studio lock is the sole writer. A block becomes visible only after
// every receipt has decoded. Reverts trim all three indexes before reuse.
// The first block is genesis or the block a fork started from. ZEVM reports a
// forked block without its transactions, so mark it instead of counting zero.
export function makeHistory(contracts: readonly Deployment[], first = 0) {
  const blocks: Block[] = []
  const transactions = index<Activity>()
  const events = index<Log>()
  let epoch = 0
  const blockPage = (cursor?: string) => page(blocks, row => row.hash, cursor)
  const transactionPage = (cursor?: string, address?: string, kind = "") =>
    page(transactions.get((address ? account(address) : "") + kind), row => row.hash, cursor)
  const fields = new Map<string, ReturnType<typeof indexedFields>>()
  for (const c of contracts) {
    for (const item of c.abi) {
      if (item.type === "event" && typeof item.name === "string") fields.set(c.name + "/" + item.name, indexedFields(c, item.name))
    }
  }
  function matching(name: string, event = "", field?: string, match?: string) {
    if (!contracts.some(c => c.name === name)) throw invalid("Unknown contract")
    if (event.includes("/")) throw invalid("Invalid event name")
    const key = name + "/" + event
    if (field === undefined && match === undefined) return events.get(key)
    const selected = fields.get(key)?.find(p => p.name === field)
    if (!selected || !match) throw invalid("Choose a named indexed field and enter a value")
    return events.get(key + "/" + selected.topic + "/" + topicWord(selected, match.trim()))
  }
  const eventPage = (name: string, cursor?: string, event?: string, field?: string, match?: string) =>
    page(matching(name, event, field, match), row => row.hash + "-" + row.index, cursor)
  const trim = (height: number) => {
    epoch++
    if (blocks.length > height - first + 1) blocks.length = height - first + 1
    transactions.trim(height)
    events.trim(height)
  }
  const sync = Effect.gen(function* () {
    const head = Number(yield* getBlockNumber())
    if (head - first + 1 < blocks.length) trim(head)
    for (let height = first + blocks.length; height <= head; height++) {
      const b = yield* getBlockByNumber(BigInt(height))
      if (!b) return yield* Effect.fail(invalid("Missing block " + height))
      const receipts = height === first ? [] : yield* Effect.forEach(b.transactions, hash => transaction(hash, contracts))
      for (const { decoded, receipt } of receipts) {
        const { events: logs, ...tx } = decoded
        const timestamp = Number(b.timestamp)
        const activity = { ...tx, eventName: logs[0]?.eventName, eventCount: logs.length, timestamp }
        // Count a transfer to oneself exactly once.
        for (const key of new Set(["", tx.from.toLowerCase(), tx.to?.toLowerCase() ?? ""])) {
          transactions.add(key, activity)
          transactions.add(key + tx.kind, activity)
        }
        logs.forEach((entry, index) => {
          if (!entry.emitter) return
          const row = { ...entry, hash: tx.hash, block: tx.block, index, timestamp }
          events.add(entry.emitter + "/", row)
          const key = entry.emitter + "/" + entry.eventName
          events.add(key, row)
          for (const { topic } of fields.get(key) ?? []) {
            const word = receipt.logs[index].topics[topic]
            if (word) events.add(key + "/" + topic + "/" + word.toLowerCase(), row)
          }
        })
      }
      blocks.push({ height, hash: b.hash, gas: Number(b.gasUsed), timestamp: Number(b.timestamp), transactionCount: receipts.length,
        ...(first > 0 && height === first ? { upstream: true } : {}) })
    }
  })

  const state = sync.pipe(Effect.map(() => {
    const latest = blockPage()
    return {
      epoch, blocks: latest.items, nextBlock: latest.next, transactions: transactionPage(),
      logs: Object.fromEntries(contracts.map(c => [c.name, eventPage(c.name)]))
    }
  }))
  const read = (request: PageRequest) => sync.pipe(Effect.andThen(validate(() => {
    if (epoch !== request.epoch) throw invalid("Snapshot restored. Return to the latest page.")
    switch (request.list) {
      case "blocks": return { list: request.list, page: blockPage(request.cursor) }
      case "transactions": return { list: request.list, page: transactionPage(request.cursor, request.address, request.kind) }
      case "events": return { list: request.list, page: eventPage(request.contract, request.cursor, request.event, request.field, request.match) }
    }
  })))
  // Ascending reads use a count from genesis. An export fixes its upper
  // bound on the first page. A subscriber can leave it open to follow writes.
  const feed = (request: FeedRequest) => sync.pipe(Effect.andThen(validate((): FeedPage => {
    const rows = matching(request.contract, request.event, request.field, request.match)
    const reset = request.epoch !== epoch
    const start = reset ? 0 : request.offset
    const through = reset ? rows.length : request.through ?? rows.length
    if (start < 0 || through < start || through > rows.length) throw invalid("Invalid event range")
    const offset = Math.min(through, start + 64)
    return { epoch, reset, items: rows.slice(start, offset), offset, through }
  })))
  return { state, read, feed, trim, get epoch() { return epoch } }
}

export type HistoryResult = Effect.Success<ReturnType<ReturnType<typeof makeHistory>["read"]>>

export const inspect = (query: string, contracts: readonly Deployment[], fork?: Fork) => Effect.gen(function* () {
  const elsewhere = fork ? ` This fork of ${fork.host} starts at block #${fork.block}.` : ""
  if (/^0x[0-9a-f]{64}$/i.test(query)) {
    const hash = query.toLowerCase() as Hex
    const tx = yield* getTransactionByHash(hash)
    if (tx) return { ...yield* transaction(hash, contracts), transaction: tx }
    const block = yield* getBlockByHash(hash, true)
    if (!block) return yield* Effect.fail(invalid("Transaction or block not found." + elsewhere))
    return block
  }
  if (/^#?\d{1,15}$/.test(query)) {
    const block = yield* getBlockByNumber(BigInt(query.replace(/^#/, "")), true)
    if (!block) return yield* Effect.fail(invalid("Block not found." + elsewhere))
    return block
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(query)) {
    return yield* Effect.fail(invalid("Enter a block number, 20-byte address or 32-byte hash"))
  }
  const address: Address = yield* validate(() => account(query))
  return {
    address, checksum: VoltaireAddress.toChecksummed(VoltaireAddress.from(address)),
    balanceWei: yield* getBalance(address), nonce: yield* getTransactionCount(address), code: yield* getCode(address)
  }
})

export type Inspection = Effect.Success<ReturnType<typeof inspect>>

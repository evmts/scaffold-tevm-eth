import type { Detail, Session } from "./client.ts"
import { units } from "../src/units.ts"
import { icon, type Icon } from "./icons.ts"
import { signature } from "../src/signature.ts"
import { avatar, copy, esc, format, short } from "./views.ts"

export type Pane = "Overview" | "Code" | "Storage" | "Events" | "Raw JSON"
const number = (value: string | bigint | number) => BigInt(value).toLocaleString("en-US")
const ether = (wei: string | bigint) => `<span title="${number(wei)} wei">${units(wei)} ETH</span>`
const pair = (key: string, value: string) => `<dt>${esc(key)}</dt><dd>${value}</dd>`
const link = (q: string, title = short(q)) =>
  `<button type="button" class="plain link mono" data-query="${esc(q)}">${esc(title)} ${icon("up", 13)}</button>`
const address = (value: string) => `<span class="row party">${avatar(value)}${link(value)}
  <button type="button" class="plain" aria-label="Copy address" title="${esc(value)}" data-copy="${esc(value)}">${icon("copy",14)}</button></span>`

export const argumentList = (items: readonly unknown[] | object, names: readonly string[] = [], links = true) => {
  const rows = Object.entries(items)
  if (!rows.length) return '<p>No arguments</p>'
  return `<dl class="values">${rows.map(([key, value], i) => {
    const label = names[i] || (Array.isArray(items) ? "Argument " + (i + 1) : key)
    if (typeof value === "string" && /^0x[0-9a-f]{40}$/i.test(value)) return pair(label, links ? address(value) : copy(value))
    if (Array.isArray(value) && value.every(n => typeof n === "number" || typeof n === "bigint")) {
      return pair(label, `<code>[${value.join(", ")}]</code>`)
    }
    return pair(label, `<code>${format(value)}</code>`)
  }).join("")}</dl>`
}

function hero(glyph: Icon, title: string, id: string, note: string) {
  return `<div class="detail-hero"><span class="glyph">${icon(glyph,23)}</span>
    <div><h3>${esc(title)}</h3>${copy(id)}</div>${note}</div>`
}

type Receipt = Extract<Detail, { type: "receipt" }>
function eventRows(d: Receipt, start: number, end: number) {
  return d.value.decoded.events.slice(start, end).map((event, i) =>
    `<article><h3 tabindex="-1"><small>${start + i}</small>${esc(event.eventName)}</h3>${argumentList(event.args)}</article>`).join("")
}

const moreLabel = (remaining: number) => `Show ${Math.min(20, remaining)} more event${remaining === 1 ? "" : "s"}`

function eventList(d: Receipt, limit: number) {
  const more = d.value.decoded.events.length - limit
  return `<div class="log-list">${eventRows(d, 0, limit)}
    ${more > 0 ? `<button data-action="more-logs">${moreLabel(more)}</button><span class="sr-only" role="status"></span>` : ""}</div>`
}

export function showMoreEvents(button: HTMLButtonElement, d: Receipt, start: number) {
  const list = button.parentElement!
  const total = d.value.decoded.events.length
  const end = Math.min(start + 20, total)
  const added = end - start
  button.insertAdjacentHTML("beforebegin", eventRows(d, start, end))
  list.querySelectorAll<HTMLElement>("h3")[start].focus()
  if (end === total) button.remove()
  else button.textContent = moreLabel(total - end)
  list.querySelector("[role=status]")!.textContent =
    `${added} event${added === 1 ? "" : "s"} added. ${end} of ${total} shown.`
  return end
}

function receipt(s: Session, d: Receipt) {
  const { decoded: tx, transaction, receipt } = d.value
  if (!receipt || !transaction) return '<p>Transaction unavailable.</p>'
  const label = tx.contract ? (tx.kind === "Deploy" ? "Deploy " : "") + tx.contract : tx.kind
  const target = s.contracts.find(c => c.address === tx.to)
  const item = target?.abi.find(fn => fn.type === "function" &&
    Object.entries(target.selectors).some(([sig, selector]) =>
      signature(fn) === sig && selector === transaction.input.slice(0,10)))
  const names = item?.type === "function" ? item.inputs.map(input => input.name) : []
  const price = receipt.effectiveGasPrice ?? transaction.gasPrice
  const fee = price === undefined ? "" : pair("Network fee", ether(BigInt(price) * BigInt(receipt.gasUsed)))
  const destination = tx.to ? address(tx.to) : "Contract creation"
  return `${hero(tx.kind === "Transfer" ? "send" : tx.kind === "Deploy" ? "block" : "code",
    label + (d.call ? "." + d.call.method : ""), tx.hash,
    `<span class="${tx.ok ? "success" : "error"}">${icon(tx.ok ? "check" : "close",14)}${tx.ok ? "Success" : "Reverted"}</span>`)}
    <dl class="facts">
      ${pair("Block", link(String(tx.block), "#" + tx.block))}
      ${pair("From", address(tx.from))}
      ${pair(tx.kind === "Deploy" ? "Created" : "To", destination)}
      ${pair("Value", ether(transaction.value))}
      ${pair("Gas used", number(tx.gas) + " / " + number(transaction.gas))}
      ${fee}
      ${pair("Nonce", number(transaction.nonce))}
    </dl>
    ${d.call ? `<section class="decoded"><h3>Decoded input <code>${esc(transaction.input.slice(0,10))}</code></h3>
      ${argumentList(d.call.params, names)}</section>` : ""}
    ${tx.events.length ? `<button class="plain link event-link" data-pane="Events">${icon("activity",16)}
      View ${tx.events.length} event${tx.events.length === 1 ? "" : "s"} ${icon("arrow",15)}</button>` : ""}`
}

function account(s: Session, d: Extract<Detail, { type: "account" }>) {
  const { address, checksum, balanceWei, nonce, code } = d.value
  if (!address || balanceWei === undefined || nonce === undefined) return "<p>Address unavailable.</p>"
  const contract = s.contracts.find(c => c.address === address)
  const size = code ? Math.max(0, (code.length - 2) / 2) : 0
  return `${hero(size ? "block" : "wallet", contract?.name ?? (size ? "Contract" : "Account"), checksum, avatar(address))}
    <dl class="facts">
      ${pair("Address", `<code>${esc(checksum)}</code>`)}
      ${pair("Balance", ether(balanceWei))}
      ${pair("Wei", number(balanceWei))}
      ${pair("Nonce", number(nonce))}
      ${pair("Bytecode", number(size) + " bytes")}
      ${contract?.hash ? pair("Deployment", link(contract.hash)) : ""}
    </dl>
    <div class="address-links"><a href="#search?address=${address}">View transactions ${icon("arrow",15)}</a>
      ${contract ? `<button class="plain link" data-contract="${esc(contract.name)}">Debug contract ${icon("arrow",15)}</button>
        <button class="plain link" data-contract="${esc(contract.name)}" data-tab="Events">View events ${icon("arrow",15)}</button>` : ""}
    </div>`
}

function block(s: Session, d: Extract<Detail, { type: "block" }>) {
  const b = d.value
  const n = Number(b.number)
  const start = s.fork?.block === n
  const date = new Date(Number(b.timestamp) * 1000)
  return `${hero("block", "Block #" + n, b.hash, "")}
    <dl class="facts">
      ${pair("Timestamp", date.toISOString().replace("T", " ").replace(".000Z", " UTC"))}
      ${n > s.first ? pair("Parent", link(String(n-1), "#" + (n-1))) : ""}
      ${pair("Gas used", number(b.gasUsed) + " / " + number(b.gasLimit))}
      ${b.baseFeePerGas ? pair("Base fee", units(b.baseFeePerGas, 9) + " gwei") : ""}
      ${pair("Size", number(b.size) + " bytes")}
    </dl>
    <section class="decoded"><h3>Transactions ${start ? "" : `<code>${b.transactions.length}</code>`}</h3>
      ${start ? `<p>This fork starts here. Look up earlier activity on an explorer for chain ${s.fork!.chainId}.</p>` : b.transactions.length ? b.transactions.map(tx => link(typeof tx === "string" ? tx : tx.hash)).join(" ") : "<p>No transactions in this block.</p>"}
    </section>`
}

export function details(s: Session, d: Detail, pane: Pane, url: string, back: boolean, limit = 20) {
  const eventCount = d.type === "receipt" ? d.value.decoded.events.length : 0
  const hasCode = d.type === "account" && d.value.code && d.value.code.length > 2
  const panes: Pane[] = hasCode ? ["Overview", "Code", "Storage", "Raw JSON"] : eventCount ? ["Overview", "Events", "Raw JSON"] : ["Overview", "Raw JSON"]
  const tabs = `<div class="tabs">
    ${back ? '<button class="plain" data-action="previous" aria-label="Go back">' + icon("undo",16) + '</button>' : ""}
    ${panes.map(key => `<button class="plain" data-pane="${key}" aria-pressed="${pane === key}">${key}${key === "Events" ? " (" + eventCount + ")" : ""}</button>`).join("")}
    <button class="plain permalink" data-copy="${esc(url)}" title="Copy link" aria-label="Copy link">${icon("link",16)}</button>
  </div>`
  const raw = d.type === "receipt" ? { call: d.call, ...d.value } : d.value
  const body = hasCode && (pane === "Code" || pane === "Storage") ? `<div data-inspector="${pane}">Loading ${pane.toLowerCase()}…</div>` :
    pane === "Raw JSON" ? `<button class="plain link raw-copy" data-action="copy-raw">${icon("copy",14)} Copy JSON</button><pre class="raw">${format(raw)}</pre>` :
    d.type === "receipt" ? (pane === "Events" ? eventList(d, limit) : receipt(s, d)) :
    d.type === "account" ? account(s, d) : block(s, d)
  return `<div class="inspection">${tabs}${body}</div>`
}

import { pager, type Pages } from "./history.ts"
import { icon, logo, type Icon } from "./icons.ts"
import type { Session } from "./client.ts"
import type { Activity } from "../src/studio.ts"

export const esc = (v: unknown) => String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;")
export const short = (value: string) => value.slice(0, 6) + "…" + value.slice(-4)
export const format = (value: unknown) => esc(typeof value === "string" ? value : JSON.stringify(value, (_, v) => typeof v === "bigint" ? String(v) : v, 2))
export const balance = (wei: string) => {
  const amount = BigInt(wei)
  if (amount > 0n && amount < 10n ** 14n) return amount.toLocaleString("en-US") + " wei"
  const decimals = String(amount % 10n ** 18n).padStart(18, "0").slice(0, 4).replace(/0+$/, "")
  return (amount / 10n ** 18n).toLocaleString("en-US") + (decimals ? "." + decimals : "") + " ETH"
}
export const copy = (address: string) => `<button class="plain mono copy" data-copy="${esc(address)}" aria-label="Copy ${esc(address)}" title="Copy ${esc(address)}">${short(esc(address))} ${icon("copy", 14)}</button>`
export const tool = (name: Icon, label: string, action: string) =>
  `<button class="plain tool" data-action="${action}" title="${label}" aria-label="${label}">${icon(name)}</button>`

const colors = [
  ["Mist", "EDE9FF"], ["Snow", "FFFFFF"], ["Lilac", "C5B6FF"], ["Violet", "7147F9"],
  ["Midnight", "302452"], ["Blue", "477CFF"], ["Sky", "5DCBFF"], ["Teal", "21BEA1"],
  ["Mint", "75E6B0"], ["Sun", "FFCC45"], ["Orange", "FF8E40"], ["Rose", "FF95BE"],
  ["Pink", "ED5BB4"], ["Red", "FF5B65"], ["Slate", "9199B4"], ["Black", "171824"]
]
export const color = (i: number) => "#" + colors[i][1]
export const colorName = (i: number) => colors[i][0]
const palette = [13,10,9,8,7,6,5,3,12,11,2,0,1,14,4,15]

const avatarPalettes = [
  ["#c1e9fc", "#87b9ff", "#344784", "#4e7cd8"],
  ["#c9fae4", "#61d5c9", "#086960", "#21ac91"],
  ["#ffe6ba", "#faac83", "#c0386c", "#fa7784"],
  ["#e0d3ff", "#ed98c5", "#7645fa", "#9f81ff"]
]

export function avatar(address: string) {
  const shades = avatarPalettes[parseInt(address[2], 16) % avatarPalettes.length]
  const squares = Array.from({ length: 25 }, (_, i) => {
    const nibble = parseInt(address[2 + Math.floor(i / 5) * 3 + Math.abs(2 - i % 5)], 16)
    return `<i style="background:${shades[nibble % 4]}"></i>`
  })
  return `<span class="avatar" aria-hidden="true">${squares.join("")}</span>`
}

export const node = (s: Session) => s.fork ? "Fork #" + s.fork.block : "ZEVM Local"
export const navigation = (page: string, user: string, dark: boolean, playground: boolean, label: string, app?: string) => {
  const tabs = [["play", "Playground"], ["code", "Debug contracts"], ["search", "Explorer"]] as const
  return `<div class="bar">
    <a href="${app ? "#app" : playground ? "#play" : "#code"}" class="brand">${logo}<span>Scaffold <b>TEVM</b></span></a>
    <nav aria-label="Workspace">
      ${app ? `<a href="#app" ${page === "app" ? 'aria-current="page"' : ""}>${icon("play",17)}${esc(app)}</a>` : ""}
      ${tabs.slice(playground ? 0 : 1).map(([key, title]) => `<a href="#${key}" ${page === key ? 'aria-current="page"' : ""}>${icon(key, 17)}${title}</a>`).join("")}</nav>
    <div class="row user">
      <button class="plain quick" data-action="quick" aria-label="Quick search" aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" title="Quick search">${icon("search",17)}<kbd>${navigator.userAgent.includes("Macintosh") ? "⌘" : "Ctrl"} K</kbd></button>
      <button class="plain network" data-action="network"><i class="dot"></i>${esc(label)} ${icon("down", 14)}</button>
      <button data-action="wallet" class="account" aria-label="Local wallet for ${esc(short(user))}">${avatar(user)}<span class="mono">${short(user)}</span>${icon("down", 14)}</button>
      ${tool(dark ? "sun" : "moon", "Toggle theme", "theme")}
    </div></div>`
}

export const heading = (s: Session, title: string) => `<div class="heading">
  <div class="row"><h1>${title}</h1>
    <button class="plain block" data-query="${s.blocks[0].height}">${icon("block", 16)} Block #${s.blocks[0].height}</button>
  </div>
  <div class="row actions">
    <button data-action="mine">${icon("pick", 16)}Mine block</button>
    <button data-action="snapshot">${s.snapshot ? icon("back", 16) + "Restore snapshot" : icon("camera", 16) + "Snapshot"}</button>
    ${tool("sliders", "Chain controls", "network")}
  </div></div>`

export function utc(timestamp: number) {
  const date = new Date(timestamp * 1000).toISOString()
  return `<time datetime="${date}">${date.slice(0,10)} ${date.slice(11,19)} UTC</time>`
}

export function filterSelect(name: string, label: string, options: Map<string, string>, selected?: string) {
  if (selected && !options.has(selected)) options.set(selected, selected)
  return `<select name="${name}" aria-label="${label}" class="${selected ? "active" : ""}">
    <option value="">${label}</option>${Array.from(options, ([value, text]) =>
      `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(text)}</option>`).join("")}</select>`
}

export function filterTools(pages: Pages, total: number, items: string, controls: string, reset: string) {
  const status = pages.error ? "Unavailable" : pages.pending ? "Loading…" : total.toLocaleString("en-US") + " " + items
  return `<div class="filters">
    <span role="status">${status}</span>${controls}
    ${pages.filter ? `<a href="${esc(reset)}" aria-label="Clear filters" title="Clear filters">${icon("close",16)}</a>` : ""}
  </div>${pages.error ? `<p class="empty" role="alert">${esc(pages.error)}
    <button data-action="retry-history">Retry</button></p>` : ""}`
}

function transactionFilters(s: Session, pages: Pages, total: number) {
  const parties = new Map<string, string>()
  for (const contract of s.contracts) parties.set(contract.address, contract.name)
  for (const a of s.accounts) parties.set(a.address, short(a.checksum))
  const selected = pages.filter?.address
  if (selected && !parties.has(selected)) parties.set(selected, short(selected))
  const kinds = new Map([["Call", "Calls"], ["Deploy", "Deployments"], ["Transfer", "Transfers"]])
  return filterTools(pages, total, total === 1 ? "transaction" : "transactions",
    filterSelect("kind", "All actions", kinds, pages.filter?.kind) +
    filterSelect("address", "All addresses", parties, selected), "#search")
}

export const activity = (transactions: Activity[], compact = false, footer = "", filters = "", empty = "No transactions yet.") => `<section class="card history">
  <div class="section-title"><h2>${icon("activity", 20)}${compact ? "Recent activity" : "Transactions"}</h2>
  ${compact ? `<a href="#search">View explorer ${icon("arrow", 15)}</a>` : filters}</div>
  <div class="table-scroll"><table><thead><tr><th>Action</th><th>Transaction</th><th class="wide">From</th><th class="wide">Gas used</th><th>Block</th><th>Status</th></tr></thead>
  <tbody>${transactions.map(tx => `<tr>
    <td><button class="plain tx" data-query="${tx.hash}"><span class="tx-icon">${icon(tx.kind === "Deploy" ? "block" : tx.kind === "Transfer" ? "send" : "code", 16)}</span>${esc(tx.eventName ?? tx.kind)} ${esc(tx.contract ?? "")}${tx.eventCount > 1 ? `<small class="count">×${tx.eventCount}</small>` : ""}</button></td>
    <td><button class="plain link mono" data-query="${tx.hash}">${short(tx.hash)}${icon("up", 13)}</button>${compact ? "" : utc(tx.timestamp)}</td>
    <td class="wide"><button class="plain mono" data-query="${tx.from}">${short(tx.from)}</button></td>
    <td class="wide mono">${tx.gas.toLocaleString("en-US")}</td>
    <td><button class="plain mono" data-query="${tx.block}">#${tx.block}</button></td>
    <td><span class="${tx.ok ? "success" : "error"}">${icon(tx.ok ? "check" : "close", 13)}${tx.ok ? "Success" : "Reverted"}</span></td></tr>`).join("")}
  </tbody></table></div>${transactions.length || !empty ? "" : `<p class="empty">${empty}</p>`}${footer}</section>`

export function playground(s: Session, account: string, x: number, y: number, selected: number) {
  const contract = s.contracts.find(c => String(c.name) === "PixelBoard")!
  const funds = s.accounts.find(a => a.address.toLowerCase() === account.toLowerCase())
  return `${heading(s, "Playground")}
    <div class="workspace">
      <section class="card board">
        <div class="section-title"><div class="row"><h2>PixelBoard</h2>${copy(contract.address)}</div>
        <div class="row tools" role="group" aria-label="Drawing tools">${tool("undo", "Undo stroke", "undo")}${tool("redo", "Redo stroke", "redo")}<i></i>${tool("sample", "Pick a color", "sample")}${tool("erase", "Erase to mist", "erase")}<i></i>${tool("grid", "Toggle grid", "grid")}${tool("expand", "Enlarge board", "expand")}</div></div>
        <div id="cell-description" class="sr-only" role="status" aria-atomic="true"></div>
        <canvas aria-describedby="cell-description" width="1400" height="800" aria-label="PixelBoard. Drag to draw, or move with arrow keys and press Space to paint. Press Z to undo, Shift Z to redo, or Alt Space to sample." tabindex="0"></canvas>
        <div class="board-info"><span id="draft" hidden><strong aria-live="polite"></strong><button class="plain link" data-action="clear">Clear</button></span><span id="position">${icon("cross", 15)}<span id="cursor">${s.width} × ${s.height} pixels</span></span>
        <span id="onchain"><i class="dot"></i>Onchain <b>·</b> ${s.edits} edit${s.edits === 1 ? "" : "s"}</span></div>
      </section>
      <section class="card panel">
        <h2>${icon("brush", 21)} Paint a pixel</h2>
        <p>Pick a color, then tap or drag to draw.</p>
        <div class="field-head">Coordinates</div>
        <div class="coords">${["x", "y"].map((key, i) => `<label>${key.toUpperCase()}<input type="number" id="${key}" min="0" max="${(i ? s.height : s.width)-1}" value="${i ? y : x}" required></label>`).join("")}</div>
        <div class="field-head">Color <span class="mono" id="hex">${color(selected)}</span></div>
        <div class="palette" role="group" aria-label="Paint color" aria-describedby="palette-help">${palette.map(i => `<button style="--swatch:${color(i)};color:${[3,4,5,15].includes(i) ? "white" : "#29194c"}" tabindex="${selected === i ? 0 : -1}" title="${colors[i][0]}" aria-label="${colors[i][0]}" aria-pressed="${selected === i}" data-color="${i}">${icon("check", 22)}</button>`).join("")}</div>
        <span class="sr-only" id="palette-help">Use arrow keys to select a color. Home and End move to the first and last swatches.</span>
        <div class="panel-bottom">
          <div class="funds"><button class="plain" data-action="wallet">${icon("wallet",16)}${funds ? balance(funds.balance) : "Local alias"}</button>
          <button class="plain link" data-action="fund">${icon("drop",15)}Faucet</button></div>
          <div class="row send"><button data-action="simulate">${icon("run", 16)}Simulate</button>
            <button class="primary" data-action="paint">${icon("send", 16)}<span>Paint pixel</span></button></div>
        </div>
      </section>
    </div>
    ${activity(s.transactions.items.slice(0, 5), true)}`
}

export function draw(canvas: HTMLCanvasElement, s: Session, x: number, y: number, grid: boolean, draft: ReadonlyMap<number, number>) {
  const ctx = canvas.getContext("2d")!
  const size = 50
  if (canvas.width !== s.width * size) canvas.width = s.width * size
  if (canvas.height !== s.height * size) canvas.height = s.height * size
  s.pixels.forEach((original, i) => {
    const c = draft.get(i) ?? original
    const left = (i % s.width) * size, top = Math.floor(i / s.width) * size
    ctx.fillStyle = color(c)
    ctx.fillRect(left, top, size, size)
    if (grid) {
      ctx.strokeStyle = c === 0 ? "#dcd5f6" : "rgba(91,65,165,0.11)"
      ctx.lineWidth = 1.5
      ctx.strokeRect(left, top, size, size)
    }
  })
  ctx.strokeStyle = "#fff"
  ctx.lineWidth = 10
  ctx.strokeRect(x*size+2, y*size+2, size-4, size-4)
  ctx.strokeStyle = "#6339ed"
  ctx.lineWidth = 5
  ctx.strokeRect(x*size+2, y*size+2, size-4, size-4)
}

export function explorer(s: Session, pages: Pages) {
  const transactions = pages.transactions(s)
  const blocks = pages.blocks(s)
  return `${heading(s,"Explorer")}
    <form id="lookup">
      <div class="row"><input name="query" aria-label="Contract name, block, address or transaction hash"
        list="deployments" autocomplete="off" spellcheck="false" aria-describedby="lookup-message"
        placeholder="Address, name, hash or #" required>
        <button class="primary" aria-label="Search">${icon("search")}<span>Search</span></button></div>
      <datalist id="deployments">${s.contracts.map(c =>
        `<option value="${esc(c.name)}">${short(c.address)}</option>`).join("")}</datalist>
      <output id="lookup-message" aria-live="polite"></output>
    </form>
    ${activity(transactions.items, false, pager("transactions", transactions, transactions.total),
      transactionFilters(s, pages, transactions.total), pages.error || pages.pending ? "" : "No matching transactions.")}
    <section class="card history blocks"><div class="section-title"><h2>${icon("layers")}Blocks</h2></div>
    <div class="table-scroll"><table><thead><tr><th>Block</th><th>Hash</th><th>Time</th><th>Gas used</th><th>Transactions</th></tr></thead>
    <tbody>${blocks.items.map(b => `<tr><td><button class="plain link" data-query="${b.height}">#${b.height}</button></td>
    <td><button class="plain mono" title="Inspect block by hash" data-query="${b.hash}">${short(b.hash)}</button></td><td>${utc(b.timestamp)}</td>
    <td>${b.gas.toLocaleString("en-US")}</td><td>${b.upstream ? "Upstream" : b.transactionCount}</td></tr>`).join("")}</tbody></table></div>${pager("blocks", blocks, s.blocks[0].height - s.first + 1)}</section>`
}

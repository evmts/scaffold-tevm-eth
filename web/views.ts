import { icon, logo, type Icon } from "./icons.ts"
import type { Session } from "./client.ts"
import type { Method } from "../src/inputs.ts"
import type { Activity } from "../src/studio.ts"

export const esc = (v: unknown) => String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;")
export const short = (value: string) => value.slice(0, 6) + "…" + value.slice(-4)
export const format = (value: unknown) => esc(typeof value === "string" ? value : JSON.stringify(value, (_, v) => typeof v === "bigint" ? String(v) : v, 2))
export const balance = (wei: string) => {
  const amount = BigInt(wei)
  const decimals = String(amount % 10n ** 18n).padStart(18, "0").slice(0, 4).replace(/0+$/, "")
  return (amount / 10n ** 18n).toLocaleString("en-US") + (decimals ? "." + decimals : "") + " ETH"
}
export const copy = (address: string) => `<button class="plain mono copy" data-copy="${esc(address)}" title="Copy ${esc(address)}">${short(esc(address))} ${icon("copy", 14)}</button>`
export const tool = (name: Icon, label: string, action: string) =>
  `<button class="plain tool" data-action="${action}" title="${label}" aria-label="${label}">${icon(name)}</button>`

const colors = [
  ["Mist", "EDE9FF"], ["Snow", "FFFFFF"], ["Lilac", "C5B6FF"], ["Violet", "7147F9"],
  ["Midnight", "302452"], ["Blue", "477CFF"], ["Sky", "5DCBFF"], ["Teal", "21BEA1"],
  ["Mint", "75E6B0"], ["Sun", "FFCC45"], ["Orange", "FF8E40"], ["Rose", "FF95BE"],
  ["Pink", "ED5BB4"], ["Red", "FF5B65"], ["Slate", "9199B4"], ["Black", "171824"]
]
export const color = (i: number) => "#" + colors[i][1]
const palette = [13,10,9,8,7,6,5,3,12,11,2,0,1,14,4,15]

export function avatar(address: string) {
  const squares = Array.from({ length: 25 }, (_, i) => {
    const nibble = parseInt(address[2 + Math.floor(i / 5) * 3 + Math.abs(2 - i % 5)], 16)
    return `<i style="background:${["#e0d3ff", "#ed98c5", "#7645fa", "#9f81ff"][nibble % 4]}"></i>`
  })
  return `<span class="avatar" aria-hidden="true">${squares.join("")}</span>`
}

export const navigation = (page: string, user: string, dark: boolean) => {
  const tabs = [["play", "Playground"], ["code", "Debug contracts"], ["search", "Explorer"]] as const
  return `<div class="bar">
    <a href="#play" class="brand">${logo}<span>Scaffold <b>TEVM</b></span></a>
    <nav>${tabs.map(([key, title]) => `<a href="#${key}" ${page === key ? 'aria-current="page"' : ""}>${icon(key, 17)}${title}</a>`).join("")}</nav>
    <div class="row user">
      <button class="plain network" data-action="network"><i class="dot"></i>ZEVM Local ${icon("down", 14)}</button>
      <button data-action="wallet" class="account">${avatar(user)}<span class="mono">${short(user)}</span>${icon("down", 14)}</button>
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

export const activity = (transactions: Activity[], compact = false) => `<section class="card history">
  <div class="section-title"><h2>${icon("activity", 20)}${compact ? "Recent activity" : "Transactions"}</h2>
  ${compact ? `<a href="#search">View explorer ${icon("arrow", 15)}</a>` : ""}</div>
  <div class="table-scroll"><table><thead><tr><th>Action</th><th>Transaction</th><th class="wide">From</th><th class="wide">Gas used</th><th>Block</th><th>Status</th></tr></thead>
  <tbody>${transactions.map(tx => `<tr>
    <td><button class="plain tx" data-query="${tx.hash}"><span class="tx-icon">${icon(tx.kind === "Deploy" ? "block" : tx.kind === "Transfer" ? "send" : "code", 16)}</span>${esc(tx.events[0]?.eventName ?? tx.kind)} ${esc(tx.contract ?? "")}</button></td>
    <td><button class="plain link mono" data-query="${tx.hash}">${short(tx.hash)}${icon("up", 13)}</button></td>
    <td class="wide"><button class="plain mono" data-query="${tx.from}">${short(tx.from)}</button></td>
    <td class="wide mono">${tx.gas.toLocaleString("en-US")}</td>
    <td><button class="plain mono" data-query="${tx.block}">#${tx.block}</button></td>
    <td><span class="${tx.ok ? "success" : "error"}">${icon(tx.ok ? "check" : "close", 13)}${tx.ok ? "Success" : "Reverted"}</span></td></tr>`).join("")}
  </tbody></table></div>${transactions.length ? "" : '<p class="empty">No transactions in these blocks.</p>'}</section>`

export function playground(s: Session, account: string, x: number, y: number, selected: number) {
  const contract = s.contracts.find(c => c.name === "PixelBoard")!
  const funds = s.accounts.find(a => a.address.toLowerCase() === account.toLowerCase())
  return `${heading(s, "Playground")}
    <div class="workspace">
      <section class="card board">
        <div class="section-title"><div class="row"><h2>PixelBoard</h2>${copy(contract.address)}</div>
        <div class="row tools">${tool("undo", "Undo stroke", "undo")}${tool("redo", "Redo stroke", "redo")}<i></i>${tool("sample", "Pick a color", "sample")}${tool("erase", "Erase to mist", "erase")}<i></i>${tool("grid", "Toggle grid", "grid")}${tool("expand", "Enlarge board", "expand")}</div></div>
        <canvas width="1400" height="800" aria-label="PixelBoard. Drag to draw, or move with arrow keys and press Space to paint. Press Z to undo." tabindex="0"></canvas>
        <div class="board-info"><span id="draft" hidden><strong aria-live="polite"></strong><button class="plain link" data-action="clear">Clear</button></span><span id="position">${icon("cross", 15)}<span id="cursor">${s.width} × ${s.height} pixels</span></span>
        <span><i class="dot"></i>Onchain <b>·</b> ${s.edits} edit${s.edits === 1 ? "" : "s"}</span></div>
      </section>
      <section class="card panel">
        <h2>${icon("brush", 21)} Paint a pixel</h2>
        <p>Pick a color, then tap or drag to draw.</p>
        <div class="field-head">Coordinates</div>
        <div class="coords">${["x", "y"].map((key, i) => `<label>${key.toUpperCase()}<input type="number" id="${key}" min="0" max="${(i ? s.height : s.width)-1}" value="${i ? y : x}" required></label>`).join("")}</div>
        <div class="field-head">Color <span class="mono" id="hex">${color(selected)}</span></div>
        <div class="palette">${palette.map(i => `<button style="--swatch:${color(i)};color:${[3,4,5,7,12,13,14,15].includes(i) ? "white" : "#29194c"}" title="${colors[i][0]}" aria-label="${colors[i][0]}" aria-pressed="${selected === i}" data-color="${i}">${icon("check", 22)}</button>`).join("")}</div>
        <div class="panel-bottom">
          <div class="funds"><button class="plain" data-action="wallet">${icon("wallet",16)}${funds ? balance(funds.balance) : "Local alias"}</button>
          <button class="plain link" data-action="fund">${icon("drop",15)}Faucet</button></div>
          <div class="row send"><button data-action="simulate">${icon("run", 16)}Simulate</button>
            <button class="primary" data-action="paint">${icon("send", 16)}<span>Paint pixel</span></button></div>
        </div>
      </section>
    </div>
    ${activity(s.blocks.flatMap(b => b.transactions).slice(0, 5), true)}`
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

export function debug(s: Session, name: string, tab: string) {
  const c = s.contracts.find(c => c.name === name)!
  const methods = c.abi.flatMap((item, index) => {
    if (item.type !== "function") return []
    const method = item as Method
    const read = ["view", "pure"].includes(method.stateMutability)
    if (read !== (tab === "Read")) return []
    const inputs = method.inputs.map((p, i) => `<label>${esc(p.name || "Argument " + i)} <code>${esc(p.type)}</code>
      <input name="arg" aria-label="${esc(p.name || "Argument " + i)}" placeholder="${p.type === "address" ? "0x…" : esc(p.type)}"></label>`)
    return [`<form data-index="${index}" class="method"><h3>${esc(method.name)}<span>()</span></h3>
      ${inputs.join("")}
      ${method.stateMutability === "payable" ? '<label>Value in ETH<input name="value" value="0" inputmode="decimal"></label>' : ""}
      <div class="row">${read ? "" : '<button name="mode" value="simulate">Simulate</button>'}
      <button class="primary" name="mode" value="${tab.toLowerCase()}">${tab}</button></div><output></output></form>`]
  })
  const events = s.blocks.flatMap(b => b.transactions.filter(tx => tx.contract === name)
    .flatMap(tx => tx.events.map(e => `<article><h3>${esc(e.eventName)} <button class="plain link" data-query="${tx.hash}">#${tx.block}</button></h3><pre>${format(e.args)}</pre></article>`)))
  const content = tab === "ABI" ? `<pre>${format(c.abi)}</pre>` : tab === "Events" ?
    events.join("") || '<p class="empty">No events in the last 30 blocks.</p>' : methods.join("") || '<p class="empty">No methods available.</p>'
  return `${heading(s,"Debug contracts")}<div class="debug">
    <aside class="card">${s.contracts.slice().reverse().map(item => `<button class="plain" data-contract="${esc(item.name)}" aria-pressed="${item === c}">${icon("block")}${esc(item.name)}</button>`).join("")}</aside>
    <section class="card details"><div class="section-title"><h2>${esc(c.name)}</h2>${copy(c.address)}</div>
    <div class="tabs">${["Read","Write","Events","ABI"].map(t => `<button class="plain" data-tab="${t}" aria-pressed="${t === tab}">${t}</button>`).join("")}</div>
    ${content}</section></div>`
}

export function explorer(s: Session) {
  return `${heading(s,"Explorer")}
    <form id="lookup" class="row"><input name="query" aria-label="Block, address or transaction" placeholder="Block number, address or transaction hash" required><button class="primary">${icon("search")}Search</button></form>
    ${activity(s.blocks.flatMap(b => b.transactions))}
    <section class="card history blocks"><div class="section-title"><h2>${icon("layers")}Latest blocks</h2></div>
    <div class="table-scroll"><table><thead><tr><th>Block</th><th>Hash</th><th>Time</th><th>Gas used</th><th>Transactions</th></tr></thead>
    <tbody>${s.blocks.map(b => `<tr><td><button class="plain link" data-query="${b.height}">#${b.height}</button></td>
    <td class="mono">${short(b.hash)}</td><td>${new Date(b.timestamp * 1000).toLocaleTimeString()}</td>
    <td>${b.gas.toLocaleString("en-US")}</td><td>${b.transactions.length}</td></tr>`).join("")}</tbody></table></div></section>`
}

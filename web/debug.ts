import type { Method, Parameter } from "../src/inputs.ts"
import type { Session } from "./client.ts"
import { pager, type Pages } from "./history.ts"
import { shape } from "./fields.ts"
import { icon } from "./icons.ts"
import { indexedFields } from "../src/topics.ts"
import { signature, solidityType } from "../src/signature.ts"
import { copy, esc, filterSelect, filterTools, format, heading, short, utc } from "./views.ts"

import type { Deployment } from "../src/deploy.ts"
const tabs = ["Read", "Write", "Events", "ABI"]

export function route(hash: string, data: Session) {
  const [page, name, kind] = hash.slice(1).split("?")[0].split("/")
  const home = data.width ? "PixelBoard" : data.contracts[0]?.name ?? ""
  return {
    page: page === "search" ? page : page === "code" || !data.width ? "code" : "play",
    name: data.contracts.find(c => c.name === name)?.name ?? home,
    tab: tabs.find(tab => tab.toLowerCase() === kind) ?? "Read"
  }
}

function parameter(p: Parameter, i: number) {
  const name = esc(p.name || "Argument " + (i + 1))
  const label = `<span>${name} <code>${esc(solidityType(p))}</code></span>`
  const attrs = `name="arg" aria-label="${name}"`
  if (p.type === "bool") return `<label>${label}<select ${attrs}><option>false</option><option>true</option></select></label>`
  const numeric = /^u?int\d*$/.test(p.type)
  const json = p.type.includes("[") || p.type === "tuple"
  const hint = json ? "JSON array" : p.type === "address" || p.type.startsWith("bytes") ? "0x…" : numeric ? "0" : "Enter " + esc(p.type)
  const field = `<input ${attrs} placeholder="${hint}" ${numeric && p.type.startsWith("uint") ? 'inputmode="numeric"' : ""} autocomplete="off" spellcheck="false">`
  if (p.type === "address") {
    return `<div class="address-field"><label>${label}${field}</label><button class="plain link" type="button" data-action="me">Use mine</button></div>`
  }
  if (json) return `<div><label>${label}${field}</label>${shape(p)}</div>`
  return `<label>${label}${field}</label>`
}

function method(c: Deployment, fn: Method, index: number, read: boolean) {
  const sig = signature(fn)
  const selector = c.selectors[sig]
  const notice = c.notices[sig]
  const payable = fn.stateMutability === "payable"
  const fields = fn.inputs.map(parameter)
  if (payable) fields.push('<label><span>Value <code>ETH</code></span><input name="value" value="0" inputmode="decimal"></label>')
  const returns = fn.outputs.map(solidityType).join(", ")
  const description = notice ? `<p>${esc(notice)}</p>` : ""
  const actions = read ? `<button class="read" name="mode" value="read">${icon("run", 14)}Read</button>` :
    `<button name="mode" value="simulate">${icon("run", 14)}Simulate</button>
    <button class="primary" name="mode" value="write">${icon("send", 15)}Write</button>`
  return `<form data-selector="${esc(selector ?? "")}" tabindex="-1" aria-label="${esc(c.name + "." + sig)}" data-index="${index}" data-key="${esc(c.name + "/" + sig)}" class="method${fields.length ? "" : " simple"}">
    <div class="function-info">
      <div class="signature"><h3>${esc(fn.name)}<span>${esc(sig.slice(fn.name.length))}</span></h3>
        ${payable ? '<span class="payable">Payable</span>' : ""}
        ${selector ? `<button type="button" class="plain mono selector" data-copy="${esc(selector)}" title="Copy function selector">${esc(selector)} ${icon("copy", 12)}</button>` : ""}
        <button type="button" class="plain link" data-action="example" title="Show a typed Effect example">${icon("code", 14)} Effect TS</button>
      </div>
      ${description}
    </div>
    ${fields.length ? `<div class="arguments${fn.inputs.every(p => /^u?int(8|16|32)$/.test(p.type)) && !payable && fields.length <= 3 ? " compact" : ""}">${fields.join("")}</div>` : ""}
    <div class="row invoke">
      ${returns ? `<span class="returns">${icon("arrow", 14)} <code>${esc(returns)}</code></span>` : ""}
      ${actions}
    </div>
    <output id="result-${index}" aria-live="polite"></output>
  </form>`
}

function eventSearch(contract: Deployment, pages: Pages) {
  const { event, field, match } = pages.filter ?? {}
  if (!event) return ""
  const fields = indexedFields(contract, event)
  if (!fields.length) return ""
  const hint = (p: typeof fields[number]) => p.hashed ? "32-byte topic hash" : p.type === "address" ? "0x address" : "Exact " + p.type
  const options = fields.map(p => `<option value="${esc(p.name)}" ${p.name === field ? "selected" : ""}
    data-type="${esc(p.type)}" data-hint="${esc(hint(p))}">${esc(p.name)} · ${esc(p.type)}</option>`)
  const selected = fields.find(p => p.name === field) ?? fields[0]
  const reset = "#code/" + contract.name + "/events?event=" + encodeURIComponent(event)
  return `<form id="indexed" aria-label="Filter by indexed value" data-event="${esc(event)}" data-applied="${esc(JSON.stringify([event, field, match]))}">
    <select name="field" aria-label="Indexed field">${options.join("")}</select>
    <input name="match" autocomplete="off" spellcheck="false" aria-label="Indexed value" placeholder="${esc(hint(selected))}" value="${esc(match ?? "")}" required>
    <button type="button" class="plain link" data-action="me" ${selected.type === "address" ? "" : "hidden"}>Use mine</button>
    <button type="submit">${icon("search",15)} Apply</button>
    ${field ? `<a href="${esc(reset)}" aria-label="Clear indexed value">Clear</a>` : ""}
  </form>`
}

function eventList(s: Session, name: string, pages: Pages) {
  const logs = pages.events(s, name)
  const options = new Map<string, string>()
  const contract = s.contracts.find(c => c.name === name)!
  for (const item of contract.abi) {
    if (item.type === "event") options.set(item.name, item.name)
  }
  const filters = filterTools(pages, logs.total, logs.total === 1 ? "event" : "events",
    `<button data-action="export-events" title="Download all matching events, oldest first" ${!logs.total || pages.error ? "disabled" : ""}>${icon("download",15)} Export JSON</button>` +
    filterSelect("event", "All events", options, pages.filter?.event), "#code/" + name + "/events") + eventSearch(contract, pages)
  if (!logs.items.length) return filters + (pages.pending || pages.error ? "" : '<p class="empty">No matching events.</p>')
  return filters + logs.items.map(e => `<article class="event">
    <div class="section-title"><h3>${esc(e.eventName)} <small>Log ${e.index}</small></h3>
      <button class="plain link mono" data-query="${e.hash}">#${e.block} · ${short(e.hash)} ${icon("up",13)}</button>
    </div>${utc(e.timestamp)}<pre>${format(e.args)}</pre></article>`).join("") + pager("events", logs, logs.total)
}

export function debug(s: Session, name: string, tab: string, pages: Pages) {
  const absent = s.absent.length ? `<p class="absent">Not on this chain: ${esc(s.absent.join(", "))}. ${s.fork ? `Check the address on chain ${s.fork.chainId}.` : "Start with <code>bun run fork</code>."}</p>` : ""
  const c = s.contracts.find(c => c.name === name)
  if (!c) return heading(s, "Debug contracts") + absent + `<section class="card empty">
    <h2>No contracts deployed</h2>
    <p>Add a Solidity contract under <code>contracts/</code> and check <code>contracts/deploy.json</code>.
    Set <code>includeRemaining</code> to <code>true</code> to deploy all compiled contracts.</p>
    <a class="link" href="#search">Open explorer ${icon("arrow", 16)}</a></section>`
  const methods = c.abi.flatMap((item, index) => {
    if (item.type !== "function") return []
    const read = ["view", "pure"].includes(item.stateMutability)
    if (read !== (tab === "Read")) return []
    return [method(c, item as Method, index, read)]
  })
  const content = tab === "ABI" ?
    `<div class="abi"><div class="row"><button class="plain link" data-action="changes">${icon("activity",14)} Compare builds</button><button class="plain link" data-copy="${esc(JSON.stringify(c.abi, null, 2))}">${icon("copy",14)}Copy ABI</button></div><pre>${format(c.abi)}</pre></div>` :
    tab === "Events" ? eventList(s, name, pages) : methods.join("") || '<p class="empty">No methods available.</p>'
  const choices = s.contracts.slice().reverse()
  const picker = choices.length > 3 || choices.some(entry => entry.name.length > 22)
  return `${heading(s,"Debug contracts")}${absent}<div class="debug">
    ${picker ? `<label class="deploy-picker">Deployed contracts (${choices.length})
      <select id="deployed">${choices.map(item => `<option ${item === c ? "selected" : ""} value="${esc(item.name)}">${esc(item.name)}</option>`).join("")}</select>
    </label>` : ""}
    <aside class="card"><div class="aside-label">Deployed contracts</div>
      ${choices.map(item => `<button class="plain" data-contract="${esc(item.name)}" aria-pressed="${item === c}">
        ${icon("block",19)}<span>${esc(item.name)}<small class="mono">${short(item.address)}</small></span>${icon("next",15)}</button>`).join("")}
    </aside>
    <section class="card details"><div class="contract-title">
      <div><div class="row"><h2>${esc(c.name)}</h2>${copy(c.address)}</div>
        <p>${icon("code",14)}${esc(c.source)}</p></div>
      <div class="record-tools">
        <button class="plain link" data-action="recording">${icon("run",15)} Test replay</button>
        ${c.hash ? `<button class="plain link" data-query="${c.hash}">Deployment ${icon("up",14)}</button>` : ""}
      </div>
    </div>
    <div class="tabs">${tabs.map(t => `<button class="plain" data-tab="${t}" aria-pressed="${t === tab}">${t}</button>`).join("")}</div>
    ${content}</section></div>`
}

// Hold the actual form controls while switching contracts. This also keeps
// browser validation, a pending response and the last read tied to its method.
export class Forms {
  private forms = new Map<string, HTMLFormElement>()

  attach(main: HTMLElement) {
    for (const form of main.querySelectorAll<HTMLFormElement>("form[data-key], #lookup")) {
      const key = form.dataset.key ?? form.id
      const retained = this.forms.get(key)
      if (retained) form.replaceWith(retained)
      else this.forms.set(key, form)
    }
  }

  get edited() {
    return [...this.forms.values()].some(form =>
      [...form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input,select")].some(input =>
        input instanceof HTMLInputElement ? input.defaultValue !== input.value : input.selectedIndex > 0))
  }

  clearResults() {
    for (const form of this.forms.values()) {
      if (form.classList.contains("method")) form.querySelector("output")?.replaceChildren()
    }
  }
}

export const readResult = (value: unknown, at: number) => {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2)
  return `<div class="result"><div class="section-title"><strong>Result · Block #${at}</strong>
    <button type="button" class="plain link" data-copy="${esc(text)}">${icon("copy",14)} Copy</button></div>
    <pre>${format(value)}</pre></div>`
}

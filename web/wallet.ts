import { Effect } from "effect"
import { checksum, command, stateFor, type Session } from "./client.ts"
import { avatar, balance, copy, esc, short } from "./views.ts"
import { icon } from "./icons.ts"
import { parseEth, units } from "../src/units.ts"

export function preference(key: string, value?: string) {
  try {
    if (value !== undefined) localStorage.setItem(key, value)
    return localStorage.getItem(key) ?? ""
  } catch {
    // Third-party frames and private profiles may deny storage entirely.
    return ""
  }
}

export const selectWallet = (input: string) => Effect.gen(function* () {
  const address = yield* checksum(input.trim())
  const session = yield* stateFor(address)
  return { address, session }
})

const active = (s: Session, address: string) => s.accounts.find(a => a.address.toLowerCase() === address.toLowerCase())!

export function walletView(s: Session, address: string) {
  const wallet = active(s, address)
  return `<div class="wallet-summary">
    <div class="row">${avatar(address)}${copy(address)}
      <button class="plain link" data-query="${address}">${wallet.alias ? "Local alias" : "Account"} ${icon("up",14)}</button></div>
    <strong>${units(wallet.balance)} <small>ETH</small></strong>
    <div class="row"><button class="primary" data-action="transfer">${icon("send",16)}Send ETH</button>
    <button data-action="fund">${icon("drop",15)}Add 1 ETH</button></div>
  </div>
  <h3>Funded accounts</h3>
  <div class="accounts">${s.accounts.filter(a => !a.alias).map(a => `<button class="plain" data-user="${a.address}" aria-pressed="${a.address === address.toLowerCase()}">${avatar(a.address)}<span class="mono">${short(a.address)}</span><small title="${units(a.balance)} ETH">${balance(a.balance)}</small></button>`).join("")}</div>
  <form id="alias"><label>Impersonate a local address<input name="address" placeholder="0x…" required spellcheck="false" autocomplete="off"></label>
  <div class="row"><button>Use address</button><button type="button" data-action="connect">Use browser wallet</button></div></form>
  <p>Only the address is used. ZEVM impersonates it locally without requesting signatures.</p>`
}

export function transferView(s: Session, address: string) {
  return `<form id="transfer" data-unit="ETH">
    <div class="sender">${avatar(address)}<code>${short(address)}</code><span>${units(active(s, address).balance)} ETH</span></div>
    <label>To<input name="to" list="recipients" required spellcheck="false" placeholder="0x…" autocomplete="off"></label>
    <datalist id="recipients">${s.accounts.filter(a => a.address !== address.toLowerCase()).map(a =>
      `<option value="${a.address}">${short(a.address)} · ${balance(a.balance)}</option>`).join("")}</datalist>
    <div><div class="section-title"><label for="amount">Amount</label>
      <button type="button" class="plain link" data-action="max">Max</button></div>
      <div class="amount"><input id="amount" name="value" required inputmode="decimal" value="0.1">
        <button type="button" class="plain" data-action="unit" title="Switch ETH and wei">ETH ${icon("swap",16)}</button>
      </div></div>
    <output aria-live="polite"></output>
    <button class="primary" type="submit">Review transfer</button>
  </form>`
}

export function convert(input: string, from: string) {
  if (!input) return ""
  if (from === "wei") {
    if (!/^\d{1,78}$/.test(input) || BigInt(input) >= 2n ** 256n) throw Error("Enter a whole number of wei")
    return units(input)
  }
  const wei = parseEth(input)
  if (wei === undefined) throw Error("Enter ETH with at most 18 decimal places")
  return String(wei)
}

const amount = (form: HTMLFormElement) => form.querySelector<HTMLInputElement>("#amount")!
const recipient = (form: HTMLFormElement) => form.querySelector<HTMLInputElement>("[name=to]")!
const submit = (form: HTMLFormElement) => form.querySelector<HTMLButtonElement>("[type=submit]")!

export function clearQuote(form: HTMLFormElement) {
  form.querySelector("output")!.replaceChildren()
  form.parentElement?.querySelector(".error")?.remove()
  submit(form).textContent = "Review transfer"
  delete form.dataset.quote
  delete form.dataset.cap
}

export function toggleUnit(form: HTMLFormElement) {
  const field = amount(form)
  const unit = form.dataset.unit!
  const next = unit === "ETH" ? "wei" : "ETH"
  const converted = convert(field.value.trim(), unit)
  clearQuote(form)
  field.value = converted
  field.inputMode = next === "wei" ? "numeric" : "decimal"
  form.dataset.unit = next
  form.querySelector("[data-action=unit]")!.innerHTML = next + " " + icon("swap",16)
}

type Quote = { value: string, gas: string, gasPrice: string, fee: string }
const key = (form: HTMLFormElement) => JSON.stringify([recipient(form).value, amount(form).value, form.dataset.unit])

export const payment = (s: Session, address: string, form: HTMLFormElement, max = false) => Effect.gen(function* () {
  const to = yield* checksum(recipient(form).value.trim())
  const field = amount(form)
  const unit = form.dataset.unit!
  const input = field.value.trim()
  const value = max ? "max" : unit === "wei"
    ? yield* Effect.try({ try: () => convert(input, unit), catch: cause => cause as Error })
    : input
  const transfer = { from: address, to, value }
  const start = key(form)
  if (!max && form.dataset.quote === start && form.dataset.cap) {
    return yield* command(s, { _tag: "Transfer", ...transfer, feeCap: form.dataset.cap })
  }
  const response = yield* command(s, { _tag: "Quote", ...transfer })
  if (!form.isConnected || key(form) !== start) return
  const quote = response.result as Quote
  clearQuote(form)
  recipient(form).value = to
  if (max) field.value = unit === "wei" ? quote.value : units(quote.value)
  form.dataset.quote = key(form)
  form.dataset.cap = quote.fee
  submit(form).innerHTML = icon("send",16) + " Send ETH"
  form.querySelector("output")!.innerHTML = `<div class="quote">
    <p>Send <strong>${units(quote.value)} ETH</strong> to</p>
    <code>${esc(to)}</code>
    <p>Gas limit <strong>${Number(quote.gas).toLocaleString("en-US")}</strong> at ${units(quote.gasPrice,9)} gwei</p>
    <p>Maximum fee <strong>${units(quote.fee)} ETH</strong></p>
    <p>Total up to <strong>${units(BigInt(quote.value) + BigInt(quote.fee))} ETH</strong></p>
  </div>`
})

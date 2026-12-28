import { strict as assert } from "node:assert"
import { readFileSync, readdirSync } from "node:fs"
import { Effect } from "effect"
import { deploymentTargets } from "../src/export.ts"
import { artifacts } from "../src/generated.ts"
import { chrome, type Chrome } from "./chrome.ts"
import { accessibility } from "./accessibility.ts"

// Runs before the static module. No extension, private key or real network.
function inject() {
  const events = new Map<string, () => void>()
  const state = {
    requests: [] as string[], sends: [] as Record<string, string>[], events, chain: "0x1",
    code: "0x6001", fail: "", pending: false
  }
  const hash = "0x" + "ac".repeat(32)
  const ethereum = {
    on: (name: string, listener: () => void) => events.set(name, listener),
    removeListener: (name: string) => events.delete(name),
    async request({ method, params }: { method: string, params: Record<string, string>[] }) {
      state.requests.push(method)
      if (state.fail === method) throw method === "eth_sendTransaction" ? { code: 4001 } : Error("mock revert")
      switch (method) {
        case "eth_accounts": case "eth_requestAccounts": return ["0x" + "10".repeat(20)]
        case "eth_chainId": return state.chain
        case "eth_getCode": return state.code
        case "eth_call": return "0x" + "0".repeat(63) + "5"
        case "eth_estimateGas": return "0x10000"
        case "eth_sendTransaction": state.sends.push(params[0]); return hash
        case "eth_getTransactionReceipt": {
          const tx = state.sends.at(-1)!
          return state.pending ? null : {
            transactionHash: hash, status: "0x1", blockNumber: "0x2", gasUsed: "0x6010",
            to: tx.to ?? null, from: tx.from, contractAddress: tx.to ? null : "0x" + "20".repeat(20)
          }
        }
        default: throw Error(method)
      }
    }
  }
  window.addEventListener("eip6963:requestProvider", () => {
    for (const provider of [ethereum, ethereum, { ...ethereum }]) {
      const info = { name: provider === ethereum ? "Test wallet" : "<img src=x>" }
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: { info, provider } }))
    }
  })
  Object.assign(window, { state, ethereum })
}

async function exercise(browser: Chrome, url: string) {
  const { send, evaluate, wait, viewport, press: click, assertHealthy } = browser
  const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`
  const set = (selector: string, value: string) => evaluate(`(() => {
    const el = ${q(selector)}
    el.value = ${JSON.stringify(value)}
    if (el.value !== ${JSON.stringify(value)}) throw Error("Invalid selection")
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", {bubbles:true}))
  })()`)
  const check = (message: string, selector = "#status") => wait(`${q(selector)}?.innerText.includes(${JSON.stringify(message)})`)
  const capture = async (name: string, width: number) => {
    await viewport(width, 920)
    assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"), name + " overflow at " + width)
    await accessibility(browser, name + " " + width)
    if (!process.env.SCREENSHOTS) return
    const { data } = await send<{ data: string }>("Page.captureScreenshot", { format: "png" })
    await Bun.write(`${process.env.SCREENSHOTS}/${name}-${width}.png`, Buffer.from(data, "base64"))
  }
  await send("Runtime.enable")
  await send("Page.enable")
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${inject.toString()})()` })
  await send("Page.navigate", { url })
  await wait(`${q("#mark svg")} && ${q("#contract")}?.options.length > 1`)
  for (const width of [320, 390, 768, 1024, 1440]) await capture("console", width)
  assert.deepEqual(await evaluate("state.requests"), [])
  assert.equal(await evaluate(q("#wallet") + ".options.length"), 2)
  assert.equal(await evaluate(q("#wallet img")), null)
  await set("#chain", "5")
  await click("#connect")
  await check("Wrong network")
  assert.deepEqual(await evaluate("state.requests"), ["eth_chainId"])
  await set("#chain", "1")
  await set("#contract", "")
  await set("#abi", "[")
  await click("#apply")
  await check("valid JSON ABI")
  const abi = [
    { type: "function", name: "count", stateMutability: "view", inputs: [], outputs: [{type:"uint256"}] },
    { type: "function", name: "prices", stateMutability: "view", inputs: [
      { name: "rows", type: "tuple[]", components: [{ name: "price", type: "uint256" }, { name: "qty", type: "uint8" }] }
    ], outputs: [{type:"uint256"}] },
    { type: "function", name: "pay", stateMutability: "payable", inputs: [{name:"message",type:"string"}], outputs: [] }
  ]
  await set("#abi", JSON.stringify(abi))
  await click("#apply")
  await set("#address", "0x" + "20".repeat(20))
  await set("#method", "prices((uint256,uint8)[])")
  await viewport(320, 920)
  await click(".json-help summary")
  await check("price, qty", ".json-help")
  await set('[name="arg"]', '[[0,2],[9007199254740993,1]]')
  await click("#invoke")
  await check("rows[1].price")
  await check("double quotes")
  await wait("document.activeElement.matches('#args [aria-invalid=true]')")
  assert.deepEqual(await evaluate("state.requests"), ["eth_chainId"])
  await wait("document.querySelector('#status').getBoundingClientRect().bottom <= innerHeight + 1")
  await capture("tuple-error", 320)
  await set('[name="arg"]', '[[0,2],["9007199254740993",1]]')
  assert.equal(await evaluate(q("#args [aria-invalid]")), null)
  await click("#invoke")
  await check('"5"')
  await viewport(1440, 920)
  await set("#method", "count()")
  await click("#verification summary")
  await click("#check-code")
  await check("Observed hash", "#observed")
  const hash = await evaluate<string>(q("#observed code") + ".textContent")
  assert.match(hash, /^0x[0-9a-f]{64}$/)
  await set("#pin", "0x" + "ab".repeat(32))
  const readsBefore = await evaluate("state.requests.filter(m => m === 'eth_call').length")
  await click("#invoke")
  await check("Runtime hash mismatch")
  assert.equal(await evaluate("state.requests.filter(m => m === 'eth_call').length"), readsBefore)
  await set("#pin", hash)
  await viewport(320, 920)
  await click("#check-code")
  await check("Runtime hash matched", "#observed")
  await capture("runtime-check", 320)
  await viewport(1440, 920)
  await click("#verification summary")
  await evaluate('state.code = "0x"')
  await click("#invoke")
  await check("No contract code")
  await evaluate('state.code = "0x6001"')
  await click("#invoke")
  await check('"5"')
  await click("#reader summary")
  await set("#endpoint", url + "public")
  await evaluate('state.chain = "0x2"')
  await click("#invoke")
  await check('"42"')
  assert.equal(await evaluate("state.requests.includes('eth_requestAccounts')"), false)
  await evaluate('state.chain = "0x1"')
  await click("#connect")
  await check("Connected")
  await set("#wallet", "1")
  await check("Connect wallet", "#connect")
  await set("#wallet", "0")
  await click("#connect")
  await check("Connected")
  await set("#method", "pay(string)")
  await set('[name="arg"]', "<img src=x>")
  await set("#amount", "0.000000000000000001")
  await evaluate('state.fail = "eth_call"')
  await click("#invoke")
  await check("mock revert")
  await evaluate('state.fail = ""')
  await click("#invoke")
  await check("1 wei", "#review")
  await check("Matched " + hash, "#review")
  assert.equal(await evaluate("document.querySelector('#review img')"), null)
  await evaluate("state.events.get('accountsChanged')()")
  await check("Wallet changed")
  assert.ok(await evaluate("!document.querySelector('dialog').open && state.sends.length === 0"))
  await click("#connect")
  await check("Connected")
  await click("#invoke")
  await wait("document.querySelector('dialog').open")
  await capture("review", 1440)
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] })
  await capture("review-dark", 320)
  await evaluate('state.fail = "eth_sendTransaction"')
  await click("#submit")
  await check("declined")
  await evaluate('state.fail = "eth_getTransactionReceipt"')
  await click("#invoke")
  await click("#submit")
  await check("Receipt unavailable", "#history")
  await check("0x" + "ac".repeat(32), "#history")
  await evaluate('state.fail = ""; state.pending = true')
  await click("#history button")
  await check("Pending confirmation", "#history")
  await evaluate("state.pending = false")
  await click("#history button")
  await check("Confirmed in block 2", "#history")
  assert.equal(await evaluate("state.sends.length"), 1)
  assert.equal(await evaluate("state.sends[0].value"), "0x1")
  await click("#deploy")
  await click("#invoke")
  await check("Creation bytecode", "#review")
  await click("#submit")
  await check("Open ", "#history")
  await click("#history button")
  assert.equal(await evaluate(q("#address") + ".value"), "0x" + "20".repeat(20))
  assert.equal(await evaluate("state.sends.length"), 2)
  assert.equal(await evaluate("state.sends[1].to"), undefined)
  await evaluate("scrollTo(0,0)")
  await capture("console-dark", 390)
  await assertHealthy()
}

const suite = Effect.gen(function* () {
  const contract = Object.keys(artifacts)[0]
  if (contract) {
    const target = { contract, chainId: "1", address: "0x" + "20".repeat(20), runtimeHash: "0x" + "AB".repeat(32) }
    assert.equal(deploymentTargets([target])[0].runtimeHash, target.runtimeHash.toLowerCase())
    assert.throws(() => deploymentTargets([{ ...target, endpoint: "https://example.invalid" }]), /Invalid/)
    assert.throws(() => deploymentTargets([{ ...target, runtimeHash: "0xab" }]), /Invalid/)
    assert.throws(() => deploymentTargets([target, { ...target, runtimeHash: "0x" + "11".repeat(32) }]), /Conflicting/)
    assert.equal(deploymentTargets([target, { ...target, chainId: "2", runtimeHash: "0x" + "11".repeat(32) }]).length, 2)
  }
  const files = readdirSync("site")
  const policy = readFileSync("site/_headers", "utf8").match(/Content-Security-Policy: ([^\n]+)/)![1]
  const unexpected: string[] = [], reads: string[] = []
  const server = yield* Effect.acquireRelease(Effect.sync(() => Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const name = new URL(request.url).pathname.slice(1) || "index.html"
      if (name === "public" && request.method === "POST") {
        const { id, method } = await request.json()
        reads.push(method)
        return Response.json({ id, jsonrpc: "2.0", result: method === "eth_chainId" ? "0x1" :
          method === "eth_getCode" ? "0x6001" : "0x" + "0".repeat(62) + "2a" })
      }
      if (request.method !== "GET" || !files.includes(name) || name === "_headers") {
        unexpected.push(name)
        return new Response("", { status: 404 })
      }
      return new Response(Bun.file("site/" + name), { headers: { "Content-Security-Policy": policy } })
    }
  })), server => Effect.sync(() => server.stop(true)))
  const browser = yield* chrome
  yield* Effect.tryPromise(() => exercise(browser, server.url.href))
  assert.deepEqual(reads, ["eth_chainId", "eth_getCode", "eth_call", "eth_chainId"])
  assert.deepEqual(unexpected, [])
  console.log("PASS  static console, wallet-free RPC reads, stale reviews, one-wei payment, receipt retry and deployment")
})
await Effect.runPromise(Effect.scoped(suite))

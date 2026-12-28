// Run the deployment plan in Chrome with an injected wallet that sends to a real, isolated ZEVM.
import { strict as assert } from "node:assert"
import { copyFileSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { getAccounts, Transport } from "@tevm/effect"
import { Effect } from "effect"
import { LocalChain } from "../src/stack.ts"
import { accessibility } from "./accessibility.ts"
import { chrome } from "./chrome.ts"
import { isDevelopmentAccount } from "../web/plan.ts"
import { projectCopy } from "./workspace.ts"

// Runs before the page. It holds no key and forwards every request.
function inject(wallet: string) {
  const ethereum = { async request(request: object) {
    const response = await fetch(wallet, { method: "POST", body: JSON.stringify(request) })
    const { result, error } = await response.json()
    if (error) throw error
    return result
  } }
  Object.assign(window, { ethereum })
}

const main = Effect.gen(function* () {
  const cwd = yield* projectCopy
  const bun = (...args: string[]) => assert.equal(Bun.spawnSync([process.execPath, ...args], { cwd, stderr: "inherit" }).exitCode, 0, args.join(" "))
  // With a compiler, use a plan whose second step needs the first one, a
  // payment and another person's address. Otherwise deploy the project's own.
  const linked = !!Bun.which("solc")
  if (linked) {
    copyFileSync("test/fixtures/Samples.sol", join(cwd, "contracts/Samples.sol"))
    writeFileSync(join(cwd, "contracts/deploy.json"), JSON.stringify({ includeRemaining: false, steps: [
      { name: "SampleVault" },
      { name: "SampleLink", from: 2, valueWei: "1", args: [{ contract: "SampleVault" }, { account: 1 }, String(2n ** 220n)] }
    ] }))
    bun("src/compile.ts")
  }
  writeFileSync(join(cwd, "web/targets.json"), "[]\n")
  const targets = () => JSON.parse(readFileSync(join(cwd, "web/targets.json"), "utf8")) as Record<string, string>[]

  const transport = yield* Transport
  const accounts = yield* getAccounts()
  assert.ok(accounts.every(isDevelopmentAccount), "web/plan.ts must know every local account")
  const owner = "0x" + "Ab".repeat(20).toLowerCase()
  const state = { mined: true, code: {} as Record<string, string>, sends: [] as Record<string, string>[] }
  const rpc = (method: string, params: unknown[] = []) => Effect.runPromise(transport.rpc(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })))
    .then(text => JSON.parse(text!) as { result?: any, error?: object })
  const wallet = yield* Effect.acquireRelease(Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const { method, params } = await request.json() as { method: string, params: any[] }
    if (method === "eth_sendTransaction") {
      state.sends.push(params[0])
      // A wallet checks the chain itself. ZEVM rejects the field.
      assert.equal(params[0].chainId, "0x384")
      delete params[0].chainId
    }
    const reply = method === "eth_requestAccounts" || method === "eth_accounts" ? { result: [accounts[3]] }
      : method === "eth_getTransactionReceipt" && !state.mined ? { result: null }
      : method === "eth_getCode" && state.code[params[0].toLowerCase()] ? { result: state.code[params[0].toLowerCase()] }
      : await rpc(method, params)
    return Response.json(reply, { headers: { "access-control-allow-origin": "*" } })
  } })), server => Effect.promise(() => server.stop(true)))

  const child = yield* Effect.acquireRelease(
    Effect.sync(() => Bun.spawn([process.execPath, "src/launch.ts"], { cwd, env: { ...process.env, PORT: "0" }, stdout: "pipe", stderr: "inherit" })),
    child => Effect.promise(async () => { child.kill(); await child.exited }))
  const url = yield* Effect.tryPromise(async () => {
    let output = ""
    for await (const chunk of child.stdout) {
      output += new TextDecoder().decode(chunk)
      const found = /Open (http:\S+) /.exec(output)
      if (found) return found[1]
    }
    throw Error("The deployment page did not start\n" + output)
  })

  const { send, evaluate, wait, viewport, press, assertHealthy } = yield* chrome
  yield* Effect.tryPromise(async () => {
    const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`
    // The page can show a checksummed address. The saved file is lowercase.
    const check = (selector: string, text: string) => wait(`${q(selector)}?.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`)
    const set = (selector: string, value: string) => evaluate(`(() => { const el = ${q(selector)}; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event("input", { bubbles: true })) })()`)
    const row = (index: number) => `#steps li:nth-child(${index})`
    const capture = async (page: string) => {
      for (const width of [320, 768, 1440]) {
        await viewport(width, 920)
        assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"), page + " overflows at " + width)
        await accessibility({ send, evaluate }, page + " " + width)
        if (!process.env.SCREENSHOTS) continue
        const { data } = await send<{ data: string }>("Page.captureScreenshot", { format: "png" })
        await Bun.write(`${process.env.SCREENSHOTS}/${page}-${width}.png`, Buffer.from(data, "base64"))
      }
    }
    await send("Page.enable")
    await send("Runtime.enable")
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${inject.toString()})(${JSON.stringify(wallet.url.href)})` })
    await send("Page.navigate", { url })
    await wait(q(row(1)))
    const count = await evaluate<number>("document.querySelectorAll('#steps li').length")
    if (linked) await check(row(2), "Deploy SampleVault first")
    if (linked) assert.equal(await evaluate(`!!${q(row(2) + " button")}`), false)
    await capture("deploy-plan")

    await set("#chain", "900")
    await press(row(1) + " button")
    await check("#status", "Connect your wallet")
    await press("#connect")
    await check("#status", "Connected")
    // Reload while the first deployment is unconfirmed.
    state.mined = false
    await press(row(1) + " button")
    await check("#review", "Deploy ")
    await press("#submit")
    await check("#history", "Pending confirmation")
    await check(row(1), "Submitted")
    assert.equal(await evaluate(`!!${q(row(1) + " button")}`), false)
    assert.deepEqual(targets(), [])
    await send("Page.reload")
    await check("#history", "Pending confirmation")
    await check(row(1), "Submitted")
    assert.equal(await evaluate(q("#chain") + ".value"), "900")
    state.mined = true
    await press("#history button")
    await check(row(1), "Deployed at 0x")
    await check("#progress", `1 of ${count} deployed on chain 900`)
    assert.equal(state.sends.length, 1)
    const [saved] = targets()
    assert.equal(saved.chainId, "900")
    assert.match(saved.runtimeHash, /^0x[0-9a-f]{64}$/)
    assert.ok((await rpc("eth_getCode", [saved.address, "latest"])).result.length > 2)

    if (linked) {
      await press("#connect")
      await check("#status", "Connected")
      await press(row(2) + " button")
      await check("#status", "replaces local account 1")
      await set("#account-1", accounts[1])
      await press(row(2) + " button")
      await check("#status", "Anyone can sign")
      await set("#account-1", owner)
      // Choosing a deployment on another chain clears the address. So does typing.
      await set("#chain", "901")
      assert.equal(await evaluate(q("#account-1") + ".value"), "")
      await set("#account-1", owner)
      await evaluate(`(() => { const el = ${q("#target")}; el.value = "0"; el.dispatchEvent(new Event("change", { bubbles: true })) })()`)
      assert.equal(await evaluate(q("#chain") + ".value"), "900")
      assert.equal(await evaluate(q("#account-1") + ".value"), "")
      await press("#connect")
      await check("#status", "Connected")
      await set("#account-1", owner)
      // Someone else's code at the saved address must stop the next step.
      state.code[saved.address.toLowerCase()] = "0x6001"
      await press(row(2) + " button")
      await check("#status", "Runtime hash mismatch")
      assert.equal(state.sends.length, 1)
      delete state.code[saved.address.toLowerCase()]
      await press(row(2) + " button")
      await check("#review", "1 wei")
      await capture("deploy-review")
      await press("#submit")
      await check(row(2), "Deployed at 0x")
      const link = targets()[1]
      const read = async (selector: string) => "0x" + (await rpc("eth_call", [{ to: link.address, data: selector }, "latest"])).result.slice(-40)
      assert.equal(await read("0x8da5cb5b"), owner.toLowerCase(), "owner()")
      assert.equal(await read("0xfbfa77cf"), saved.address.toLowerCase(), "vault()")
      assert.equal(await read("0x02d05d3f"), accounts[3].toLowerCase(), "creator()")
      // A second deployment replaces its entry and leaves the other one alone.
      await press(row(1) + " button")
      await check("#review", "Deploy SampleVault")
      await press("#submit")
      await wait(`!${q(row(1))}.innerText.toLowerCase().includes(${JSON.stringify(saved.address.toLowerCase())}) && ${q(row(1))}.innerText.includes("Deployed at")`)
      assert.deepEqual(targets().map(t => t.contract), ["SampleVault", "SampleLink"])
      assert.notEqual(targets()[0].address, saved.address)
      assert.deepEqual(targets()[1], link)
    }
    // A reload reads the saved file, not this tab.
    await send("Page.reload")
    await check(row(1), "Deployed at " + targets()[0].address)
    await check("#progress", `${linked ? 2 : 1} of ${count}`)
    await capture("deploy-done")
    await assertHealthy()

    const post = (body: unknown, headers: Record<string, string>) => fetch(url + "deployments", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } })
    const before = targets(), origin = new URL(url).origin
    assert.equal((await post(saved, {})).status, 403)
    assert.equal((await post(saved, { origin: "https://example.org" })).status, 403)
    assert.equal((await fetch(url, { headers: { host: "example.org" } })).status, 403)
    const local = await fetch(url.replace("127.0.0.1", "localhost"), { redirect: "manual" })
    assert.deepEqual([local.status, local.headers.get("location")], [307, url])
    assert.equal((await post({ ...saved, contract: "Missing" }, { origin })).status, 400)
    assert.deepEqual(targets(), before)
    console.log("PASS  deployment plan with a browser wallet, a reload before confirmation and saved addresses")
  })
})
await Effect.runPromise(main.pipe(Effect.scoped, Effect.provide(LocalChain)))

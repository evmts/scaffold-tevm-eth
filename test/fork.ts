// Drive the studio in Chrome against a fork of a second local node.
import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { parseExternal } from "../src/external.ts"
import { resolveFork } from "../src/fork.ts"
import { serve } from "../src/server.ts"
import { chain } from "../src/stack.ts"
import { accessibility } from "./accessibility.ts"
import { chrome } from "./chrome.ts"
import { upstream } from "./upstream.ts"

const main = Effect.gen(function* () {
  const { base, state } = yield* upstream
  const { contracts } = yield* Effect.promise(state)
  const target = contracts[0]
  const fork = (yield* resolveFork({ FORK_URL: base + "rpc?key=secret" }))!
  const imports = parseExternal({
    Upstream: { address: target.address, abi: target.abi },
    Elsewhere: { address: "0x" + "42".repeat(20), abi: [] }
  })
  yield* Effect.gen(function* () {
    const { server } = yield* serve(0, fork, imports)
    const { send, evaluate, wait, viewport, press, assertHealthy } = yield* chrome
    yield* Effect.tryPromise(async () => {
      const check = (selector: string, text: string) =>
        wait(`document.querySelector(${JSON.stringify(selector)})?.innerText.includes(${JSON.stringify(text)})`)
      const inspect = async (page: string) => {
        for (const width of [320, 1440]) {
          await viewport(width, 920)
          await accessibility({ send, evaluate }, page + " " + width)
          assert.equal(await evaluate("document.documentElement.scrollWidth"), width, page + " overflows at " + width)
          if (process.env.SCREENSHOTS) {
            const frame = await send<{ data: string }>("Page.captureScreenshot", { format: "png" })
            await Bun.write(`${process.env.SCREENSHOTS}/${page}-${width}.png`, Buffer.from(frame.data, "base64"))
          }
        }
      }
      await send("Page.enable")
      await send("Runtime.enable")
      await send("Emulation.setScrollbarsHidden", { hidden: true })
      await send("Page.navigate", { url: server.url.href + "#code/Upstream/read" })
      await check(".contract-title", "contracts/external.json")
      assert.equal(await evaluate("document.querySelectorAll('.record-tools [data-query]').length"), 0)
      await check("header .network", "Fork #" + fork.block)
      await wait("document.querySelector('.absent')?.textContent.includes('Elsewhere. Check the address on chain 900')")
      await inspect("fork-debug")
      assert.equal(await evaluate("document.querySelector('.absent').checkVisibility()"), true)
      await press("header .network")
      await check("dialog", "Forked from " + fork.host)
      assert.equal(await evaluate("document.body.innerHTML.includes('secret')"), false)
      await press("dialog [data-action=mine]")
      await check(".block", "#" + (fork.block + contracts.length + 1))
      await press("[data-action=recording]")
      await check("dialog", "fresh fork at block #" + fork.block)
      await press("#replay")
      await check(".recording output", "1 step passed")
      await press("dialog [data-action=close]")
      await press('nav [href="#search"]')
      await check(".blocks tbody tr:last-child", "Upstream")
      await inspect("fork-explorer")
      await press(".blocks tbody tr:last-child button")
      await check("dialog", "This fork starts here")
      assert.equal(await evaluate("document.querySelector('dialog').innerText.includes('Parent')"), false)
      await press("dialog [data-action=close]")
      await assertHealthy()
      console.log("PASS  forked chain, external contract, upstream block and replay at the original block")
    })
  }).pipe(Effect.provide(chain(fork)))
})
await Effect.runPromise(main.pipe(Effect.scoped))

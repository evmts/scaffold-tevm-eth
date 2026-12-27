import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { serve } from "../src/server.ts"
import type { State } from "../src/studio.ts"
import { LocalChain } from "../src/stack.ts"
import { chrome, type Chrome } from "./chrome.ts"

async function exercise({ send, evaluate, wait, viewport, errors }: Chrome, url: URL) {
  const selector = (s: string) => `document.querySelector(${JSON.stringify(s)})`
  const click = async (s: string) => {
    await wait(`${selector(s)} && !document.body.hasAttribute('aria-busy')`)
    await evaluate(`${selector(s)}.click()`)
  }
  const action = (name: string) => click(`[data-action="${name}"]`)
  const check = (s: string, text: string) =>
    wait(`${selector(s)}?.innerText.includes(${JSON.stringify(text)})`)
  const key = async (key: string, code: string, modifiers = 0) => {
    for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { key, code, type, modifiers })
  }
  const capture = async (page: string, width: number) => {
    if (!process.env.SCREENSHOTS) return
    const screenshot = await send<{ data: string }>("Page.captureScreenshot", { format: "png" })
    await Bun.write(`${process.env.SCREENSHOTS}/${page}-${width}.png`, Buffer.from(screenshot.data, "base64"))
  }
  const layout = async (page: string) => {
    for (const width of [320, 390, 768, 1024, 1440]) {
      await viewport(width, 920)
      const [actual, available] = await evaluate<number[]>("[document.documentElement.scrollWidth,document.documentElement.clientWidth]")
      assert.equal(actual, available, `Horizontal page overflow on ${page} at ${width}px`)
      await capture(page, width)
    }
  }
  await send("Runtime.enable")
  await send("Emulation.setScrollbarsHidden", { hidden: true })
  await send("Page.navigate", { url: url.href })
  await check("main", "Paint a pixel")
  await layout("playground")
  await action("snapshot")
  await check("main", "Restore snapshot")
  await click('[data-color="7"]')
  const r = await evaluate<{ x: number, y: number, width: number, height: number }>("document.querySelector('canvas').getBoundingClientRect().toJSON()")
  const point = (type: string, column: number) => send("Input.dispatchMouseEvent", {
    type, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1,
    x: r.x + (column + .5) * r.width / 28, y: r.y + .5 * r.height / 16
  })
  await point("mousePressed", 0)
  await point("mouseMoved", 4)
  await point("mouseReleased", 4)
  await check("#draft", "5 pixels")
  await action("undo")
  await wait("document.querySelector('#draft').hidden")
  await action("redo")
  await check("#draft", "5 pixels")
  await evaluate("document.querySelector('canvas').focus()")
  await key("ArrowRight", "ArrowRight")
  await key(" ", "Space")
  await check("#draft", "6 pixels")
  await viewport(320, 840)
  assert.ok(await evaluate("document.querySelector('.send').scrollWidth <= document.querySelector('.send').clientWidth"))
  await viewport(1440, 920)
  await key("z", "KeyZ")
  await check("#draft", "5 pixels")
  await key("Z", "KeyZ", 8)
  await check("#draft", "6 pixels")
  await action("simulate")
  await check("dialog", "Simulation succeeded")
  await check(".board-info", "0 edits")
  await action("close")
  await action("paint")
  await check(".board-info", "6 edits")
  await wait("document.querySelector('#draft').hidden")
  await check(".block", "#3")
  await click(".tx")
  await check("dialog", "PixelBoard.paintBatch")
  await check("dialog", "Decoded input")
  await check("dialog", "cells")
  await check("dialog", "colors")
  const permalink = await evaluate<string>("document.querySelector('.permalink').dataset.copy")
  assert.ok(permalink.startsWith(url.href + "#search/0x"))
  await capture("receipt", 1440)
  await viewport(320, 800)
  await capture("receipt", 320)
  const fits = async () => assert.ok(await evaluate("document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth"), "Dialog overflow")
  await fits()
  await click('dialog [data-pane="Events"]')
  await check("dialog", "Painted")
  await capture("logs", 320)
  await fits()
  assert.equal(await evaluate("document.querySelectorAll('dialog article').length"), 6)
  await click('dialog [data-pane="Raw JSON"]')
  await check("dialog pre", '"status": "0x1"')
  await click('dialog [data-pane="Overview"]')
  await click('dialog [data-query="3"]')
  await check("dialog", "Block #3")
  await action("previous")
  await check("dialog", "PixelBoard.paintBatch")
  await click('dialog .party [data-query]')
  await check("dialog", "Address details")
  await check("dialog", "Balance")
  await fits()
  await viewport(1440, 920)
  await action("close")
  await send("Page.navigate", { url: permalink })
  await check("dialog", "PixelBoard.paintBatch")
  await action("close")
  await click('nav a[href="#play"]')
  await check("main", "Paint a pixel")
  await action("snapshot")
  await action("revert")
  await check(".board-info", "0 edits")
  await check(".block", "#2")
  console.log("PASS  pointer and keyboard strokes, undo, simulation, batch receipt and snapshot restore")

  await click('nav a[href="#code"]')
  await check("main", "PixelBoard")
  await click('[data-tab="Write"]')
  await wait("document.querySelector('input[aria-label=x]')")
  await layout("debug")
  await evaluate(`(() => {
    const form = document.querySelector("input[aria-label='x']").form
    for (const [key, value] of Object.entries({ x: 28, y: 0, color: 0 })) form.querySelector('[aria-label="' + key + '"]').value = value
    form.querySelector('[value="simulate"]').click()
  })()`)
  await check("body", "Outside the board")
  await check(".block", "#2")
  const mineElsewhere = async () => {
    const response = await fetch(new URL("/api", url), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ _tag: "Mine" })
    })
    assert.equal(response.status, 200)
  }
  const focus = async (selector: string, text: string) => {
    await wait(`document.querySelector(${JSON.stringify(selector)})`)
    await evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)})
      input.focus()
      input.value = ${JSON.stringify(text)}
      input.setSelectionRange(1, 3)
    })()`)
  }
  const selection = () => evaluate("[document.activeElement.value,document.activeElement.selectionStart,document.activeElement.selectionEnd]")
  await click('[data-contract="Guestbook"]')
  await click('[data-tab="Write"]')
  await focus('[aria-label="note"]', "Hello ∆")
  await mineElsewhere()
  await check(".block", "#3")
  assert.deepEqual(await selection(), ["Hello ∆", 1, 3])
  await click('[data-tab="Read"]')
  await action("me")
  await click('.method [value="read"]')
  await check("output", "Result · Block #3")
  await mineElsewhere()
  await check(".block", "#4")
  await check("output", "Result · Block #3")
  await click('[data-tab="Write"]')
  await wait("location.hash === '#code/Guestbook/write' && document.querySelector('[aria-label=note]')?.value === 'Hello ∆'")
  await evaluate("document.querySelector('[name=value]').value = '0.000000000000000001'")
  await click('.method [value="write"]')
  await check("output", "Confirmed in block #5")
  await click('[data-tab="Read"]')
  await click('.method [value="read"]')
  await check("output", "Result · Block #5")
  assert.equal(await evaluate("document.querySelector('output pre').innerText"), "1")
  console.log("PASS  preserved form selection, historical read, typed address control and one-wei write")
  await click('nav a[href="#search"]')
  await check("main", "Transactions")
  await focus("#lookup input", "0x123")
  await mineElsewhere()
  await check(".block", "#6")
  assert.deepEqual(await selection(), ["0x123", 1, 3])
  await layout("explorer")
  await action("snapshot")
  await check("main", "Restore snapshot")
  const session = await (await fetch(new URL("/api/state", url))).json() as State
  const guestbook = session.contracts.find(c => c.name === "Guestbook")!
  const index = guestbook.abi.findIndex(f => f.type === "function" && f.name === "sign")
  for (let i = 0; i < 13; ++i) {
    const response = await fetch(new URL("/api", url), {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ _tag: "Call", contract: guestbook.name, index, from: session.accounts[0].address,
        mode: "write", value: "0", args: ["Entry " + i] })
    })
    assert.equal(response.status, 200)
  }
  await check(".block", "#19")
  await check(".history .pager", "1–12 of 16")
  await click('[data-list="transactions"][data-page="older"]')
  await check(".history .pager", "13–16 of 16")
  await check(".history", "Deploy PixelBoard")
  await mineElsewhere()
  await check(".block", "#20")
  await check(".history .pager", "13–16 of 16")
  await click('[data-list="blocks"][data-page="older"]')
  await check(".blocks .pager", "13–21 of 21")
  await click('[data-list="transactions"][data-page="latest"]')
  await check(".history .pager", "1–12 of 16")
  await evaluate("location.hash = '#code/Guestbook/events'")
  await check(".details .pager", "1–12 of 14")
  await click('[data-list="events"][data-page="older"]')
  await check(".details .pager", "13–14 of 14")
  await check(".details", "Hello ∆")
  await action("snapshot")
  await action("revert")
  await check(".block", "#6")
  await wait("document.querySelectorAll('.event').length === 1")
  await check(".details", "Hello ∆")
  console.log("PASS  stable transaction, block and log pages, then canonical history on rollback")
  await action("theme")
  await wait("document.documentElement.classList.contains('dark')")
  assert.deepEqual(errors, [])
  console.log("PASS  rejected simulation, three pages at five widths, dark mode and no uncaught browser errors")
}

const main = Effect.gen(function* () {
  const { server } = yield* serve(0)
  const browser = yield* chrome
  yield* Effect.tryPromise(() => exercise(browser, server.url)).pipe(Effect.timeout("90 seconds"))
})
await Effect.runPromise(main.pipe(Effect.scoped, Effect.provide(LocalChain)))

// Minimal Chrome DevTools client for this app's real-browser acceptance tests.
// Each run owns one temporary profile, one isolated browser and one loopback tab.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { Effect } from "effect"

const browserPath = () => {
  const path = process.env.CHROME_PATH ?? Bun.which("google-chrome") ?? Bun.which("chromium")
    ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  if (!Bun.which(path)) throw Error("Install Chrome or set CHROME_PATH to its executable")
  return path
}

function protocol(socket: WebSocket) {
  let seq = 0
  const errors: string[] = []
  const pending = new Map<number, { resolve: (r: unknown) => void, reject: (e: Error) => void }>()
  socket.onmessage = event => {
    const { id, result, error, method, params } = JSON.parse(event.data)
    if (method === "Runtime.exceptionThrown") {
      const detail = params.exceptionDetails
      errors.push(detail.exception?.description ?? detail.text)
    }
    const listener = pending.get(id)
    if (!listener) return
    pending.delete(id)
    if (error) listener.reject(Error(error.message))
    else listener.resolve(result)
  }
  socket.onclose = () => {
    for (const listener of pending.values()) listener.reject(Error("Chrome disconnected"))
    pending.clear()
  }
  const send = <A = unknown>(method: string, params = {}) => new Promise<A>((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve: value => resolve(value as A), reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async <T = unknown>(expression: string) => {
    const response = await send<{ result: { value: T }, exceptionDetails?: { exception?: { description: string } } }>(
      "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? expression)
    return response.result.value
  }
  const wait = async (expression: string) => {
    const deadline = Date.now() + 12_000
    while (Date.now() < deadline) {
      if (errors.length) throw Error(errors.join("\n"))
      if (await evaluate(expression)) return
      await Bun.sleep(40)
    }
    throw Error(`Timed out waiting for ${expression}\n${await evaluate("document.body?.innerText.slice(0,1000)")}`)
  }
  const viewport = (width: number, height: number) =>
    send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false })
  // Route pointer input through Chrome's real hit testing. A DOM click
  // would silently bypass a dialog, a loading overlay or a disabled control.
  const press = async (selector: string) => {
    const target = `document.querySelector(${JSON.stringify(selector)})`
    await wait(`${target} && !${target}.matches(":disabled") && !document.body.hasAttribute("aria-busy")`)
    const { x, y } = await evaluate<{ x: number, y: number }>(`(async () => {
      const node = ${target}
      node.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" })
      await new Promise(requestAnimationFrame)
      const rect = node.getBoundingClientRect()
      const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2
      const hit = document.elementFromPoint(x, y)
      if (!hit || !node.contains(hit)) throw Error("Obscured " + ${JSON.stringify(selector)} + " by " + (hit?.tagName ?? "viewport"))
      return { x, y }
    })()`)
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y })
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 })
    }
  }
  return { send, evaluate, wait, viewport, errors, press }
}

export type Chrome = ReturnType<typeof protocol>

export const chrome = Effect.gen(function* () {
  const profile = yield* Effect.acquireRelease(
    Effect.sync(() => mkdtempSync(join(tmpdir(), "tevm-chrome-"))),
    dir => Effect.sync(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  )
  const proc = yield* Effect.acquireRelease(
    Effect.sync(() => Bun.spawn([browserPath(), "--headless=new", "--no-first-run",
      "--disable-background-networking", "--disable-default-apps", "--disable-sync",
      "--disable-component-update", "--disable-extensions", "--use-mock-keychain", "--password-store=basic",
      "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
      "--user-data-dir=" + profile, "about:blank"], { stdout: "ignore", stderr: process.env.CHROME_DEBUG ? "inherit" : "ignore" })),
    proc => Effect.promise(async () => {
      if (proc.exitCode === null) proc.kill()
      await proc.exited
    })
  )
  const url = yield* Effect.tryPromise(async signal => {
    const file = join(profile, "DevToolsActivePort")
    while (!signal.aborted && proc.exitCode === null) {
      if (existsSync(file)) {
        const [port] = readFileSync(file, "utf8").split("\n")
        if (/^\d+$/.test(port)) {
          const list = await fetch("http://127.0.0.1:" + port + "/json/list", { signal })
          const tabs = await list.json() as { type: string, webSocketDebuggerUrl: string }[]
          const tab = tabs.find(t => t.type === "page")
          if (tab) return tab.webSocketDebuggerUrl
        }
      }
      await Bun.sleep(50)
    }
    throw Error("Chrome stopped before opening a tab")
  // Launching the browser on a busy developer machine can take longer
  // than a page load. Keep this deadline separate from interaction timeouts.
  }).pipe(Effect.timeout("75 seconds"))
  const socket = yield* Effect.acquireRelease(
    Effect.sync(() => new WebSocket(url)), socket => Effect.sync(() => socket.close())
  )
  yield* Effect.tryPromise(() => new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve()
    socket.onerror = () => reject(Error("Cannot connect to Chrome"))
  })).pipe(Effect.timeout("10 seconds"))
  return protocol(socket)
})

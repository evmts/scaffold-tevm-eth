// Minimal Chrome DevTools client for this app's real-browser acceptance tests.
// Each run owns one temporary profile, one isolated browser and one loopback tab.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { Effect, Exit } from "effect"

const browserPath = () => {
  const path = process.env.CHROME_PATH ?? Bun.which("google-chrome") ?? Bun.which("chromium")
    ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  if (!Bun.which(path)) throw Error("Install Chrome or set CHROME_PATH to its executable")
  return path
}

function protocol(socket: WebSocket) {
  let seq = 0
  const errors: string[] = []
  // Keep request metadata only. Wallet addresses, RPC parameters, response
  // bodies and URL query strings do not belong in diagnostics.
  const requests = new Map<string, string>()
  const counts = new Map<string, number>()
  const count = (operation: string) => counts.get(operation) ?? 0
  const expected: string[] = []
  const rpcBodies = new Set<string>()
  const checks = new Set<Promise<void>>()
  const checkReply = async (requestId: string, label: string) => {
    try {
      const { body, base64Encoded } = await send<{ body: string, base64Encoded: boolean }>(
        "Network.getResponseBody", { requestId })
      const response = JSON.parse(base64Encoded ? Buffer.from(body, "base64").toString() : body)
      const replies: unknown[] = Array.isArray(response) ? response : [response]
      if (!replies.length) throw Error()
      for (const reply of replies) {
        if (!reply || typeof reply !== "object" || !("jsonrpc" in reply) || reply.jsonrpc !== "2.0") throw Error()
        if ("error" in reply) errors.push(label + " JSON-RPC error")
        else if (!("result" in reply)) throw Error()
      }
    } catch { errors.push(label + " unreadable response") }
  }
  const expectBadInput = (command: string) => expected.push("POST /api " + command + " 400")
  let blocked: string | undefined
  function networkFailure(message: string) {
    if (expected[0] === message) expected.shift()
    else errors.push(message)
  }
  const network = (method: string, params: {
    requestId: string, request: { url: string, method: string, postData?: string },
    response: { status: number }, blockedReason?: string, errorText?: string, canceled?: boolean
  }) => {
    const id = params.requestId
    if (method === "Network.requestWillBeSent") {
      const url = new URL(params.request.url)
      if (!["127.0.0.1", "localhost"].includes(url.hostname)) return
      let name = params.request.method + " " + url.pathname
      if (url.pathname === "/api" && params.request.postData) {
        try {
          const operation = JSON.parse(params.request.postData)._tag
          if (typeof operation === "string" && /^[A-Za-z]+$/.test(operation)) name += " " + operation
        } catch {}
      }
      requests.set(id, name)
      counts.set(name, count(name) + 1)
    }
    const label = requests.get(id)
    if (!label) return
    if (method === "Network.responseReceived" && params.response.status >= 400) {
      networkFailure(label + " " + params.response.status)
    }
    if (method === "Network.responseReceived" && ["POST /rpc", "POST /public"].includes(label) && params.response.status === 200) {
      rpcBodies.add(id)
    }
    if (method === "Network.loadingFinished" && rpcBodies.has(id)) {
      const check = checkReply(id, label)
      checks.add(check)
      void check.finally(() => checks.delete(check))
    }
    if (method === "Network.loadingFailed" && !params.canceled &&
        !(label === "GET " + blocked && params.blockedReason === "inspector")) {
      networkFailure(label + " " + params.errorText)
    }
    if (method === "Network.loadingFailed" || method === "Network.loadingFinished") {
      rpcBodies.delete(id)
      requests.delete(id)
    }
  }
  const pending = new Map<number, { resolve: (r: unknown) => void, reject: (e: Error) => void }>()
  socket.onmessage = event => {
    const { id, result, error, method, params } = JSON.parse(event.data)
    if (method?.startsWith("Network.")) network(method, params)
    if (method === "Runtime.consoleAPICalled" && ["error", "assert"].includes(params.type)) {
      errors.push("console." + params.type + " in the browser")
    }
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
  const hit = async (selector: string) => {
    const target = `document.querySelector(${JSON.stringify(selector)})`
    await wait(`${target}?.getClientRects().length && !${target}.matches(":disabled") && !document.body.hasAttribute("aria-busy")`)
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
    return { x, y }
  }
  const press = async (selector: string) => {
    const { x, y } = await hit(selector)
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y })
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 })
    }
  }
  const tap = async (selector: string) => {
    await send("Emulation.setTouchEmulationEnabled", { enabled: true })
    try {
      const point = await hit(selector)
      await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] })
      await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
    } finally { await send("Emulation.setTouchEmulationEnabled", { enabled: false }) }
  }
  const block = async (path?: "/api/state" | "/api/version") => {
    if (path) blocked = path
    await send("Network.setBlockedURLs", { urls: path ? ["*" + path + "*"] : [] })
    blocked = path
  }
  async function assertHealthy() {
    await evaluate("true")
    await Promise.all(checks)
    if (errors.length) throw Error(errors.join("\n"))
    if (expected.length) throw Error("Expected a validation response for " + expected.join(", "))
  }
  return { send, evaluate, wait, viewport, count, errors, press, tap, block, expectBadInput, assertHealthy }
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
  const browser = protocol(socket)
  yield* Effect.tryPromise(() => browser.send("Network.enable"))
  // Only capture failures when explicitly requested, while the profile and
  // socket are alive. A diagnostic failure must not obscure the original.
  yield* Effect.addFinalizer(exit => {
    const directory = process.env.SCREENSHOTS
    if (!Exit.isFailure(exit) || !directory) return Effect.void
    return Effect.tryPromise(async () => {
      const screenshot = await browser.send<{ data: string }>("Page.captureScreenshot", { format: "png" })
      await Bun.write(join(directory, "failure-" + Date.now() + ".png"), Buffer.from(screenshot.data, "base64"))
    }).pipe(Effect.timeout("3 seconds"), Effect.ignore)
  })
  return browser
})

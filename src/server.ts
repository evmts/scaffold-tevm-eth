import { watch } from "node:fs"
import { Transport } from "@tevm/effect"
import { Cause, Effect, Semaphore } from "effect"
import { LocalChain } from "./stack.ts"
import { makeStudio } from "./studio.ts"
import { compile } from "./compile.ts"
import { build } from "./build.ts"

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data, (_, value) =>
  typeof value === "bigint" ? String(value) :
  value instanceof Uint8Array ? "0x" + Buffer.from(value).toString("hex") : value
), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } })

const assets = new Map([["/", "index.html"], ["/app.js", "app.js"], ["/style.css", "style.css"]])
const chunk = /^\/chunk-[a-z0-9]{8,32}\.js$/
const acceptsGzip = (request: Request) => (request.headers.get("accept-encoding") ?? "").split(",")
  .some(token => /^gzip(?:\s*;\s*q=[01](?:\.\d+)?)?$/i.test(token.trim()) &&
    !/q=0(?:\.0+)?\s*$/i.test(token))

const readMethods = new Set([
  "eth_chainId", "eth_blockNumber", "eth_getBalance", "eth_getCode", "eth_getStorageAt",
  "eth_getBlockByNumber", "eth_getBlockByHash", "eth_getTransactionByHash", "eth_getTransactionReceipt",
  "eth_getTransactionCount", "eth_getLogs", "eth_call", "eth_estimateGas", "eth_gasPrice"
])

export type BuildIssue = { source: "Solidity" | "Browser", message: string }

export const application = Effect.gen(function* () {
  const studio = yield* makeStudio
  const transport = yield* Transport
  const context = yield* Effect.context<Effect.Services<typeof studio.state>>()
  let session = crypto.randomUUID()
  const problems = new Map<BuildIssue["source"], string>()
  const report = (source: BuildIssue["source"], message?: string) => {
    if (message) problems.set(source, message.slice(0, 4096))
    else problems.delete(source)
  }
  const request = (req: Request) => Effect.gen(function* () {
    const url = new URL(req.url)
    const origin = req.headers.get("origin")
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || (origin && origin !== url.origin)) {
      return new Response("Local requests only", { status: 403 })
    }
    const hashed = chunk.test(url.pathname)
    const file = hashed ? url.pathname.slice(1) : assets.get(url.pathname)
    if (req.method === "GET" && file) {
      const asset = Bun.file("dist/" + file)
      if (!(yield* Effect.promise(() => asset.exists()))) {
        if (hashed) return new Response("Not found", { status: 404 })
        return new Response(problems.get("Browser") ?? "Building the app. Refresh in a moment.", {
          status: 503, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }
        })
      }
      const compressed = Bun.file("dist/" + file + ".gz")
      const gzip = acceptsGzip(req) && (yield* Effect.promise(() => compressed.exists()))
      return new Response(gzip ? compressed : asset, { headers: {
        "content-type": asset.type, "vary": "Accept-Encoding",
        ...(gzip ? { "content-encoding": "gzip" } : {}),
        "cache-control": hashed ? "private, max-age=86400, immutable" : "no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'"
      } })
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      const address = url.searchParams.get("account") ?? undefined
      return json({ ...yield* studio.stateFor(address), session })
    }
    if (req.method === "GET" && url.pathname === "/api/version") return json({
      session, revision: yield* studio.revision,
      issues: [...problems].map(([source, message]) => ({ source, message }))
    })
    if (req.method !== "POST") return new Response("Not found", { status: 404 })
    if (req.headers.get("content-type")?.split(";")[0] !== "application/json") return new Response(null, { status: 415 })
    const body = yield* Effect.tryPromise({ try: () => req.json(), catch: () => Error("Invalid JSON") })
    if (url.pathname === "/api") {
      const expected = req.headers.get("if-match")
      if (origin && !expected) return json({ error: "Reload to connect to this session" }, 428)
      if (expected && expected !== '"' + session + '"') {
        return json({ error: "Local session changed. Reload before sending another command." }, 412)
      }
      return json(yield* studio.run(body))
    }
    if (url.pathname === "/rpc") {
      const rpc = body as { method?: string, id?: unknown } | null
      if (!rpc?.method || !readMethods.has(rpc.method)) {
        return json({ jsonrpc: "2.0", id: rpc?.id ?? null, error: { code: -32601, message: "Read-only RPC" } })
      }
      return new Response(yield* transport.rpc(JSON.stringify(body)), { headers: { "content-type": "application/json" } })
    }
    return new Response("Not found", { status: 404 })
  })

  const fetch = (req: Request) => Effect.runPromise(request(req).pipe(
    Effect.provideContext(context),
    Effect.catch(error => Effect.succeed(json({ error: error.message }, 400))),
    Effect.catchCause(cause => Effect.logError(Cause.pretty(cause)).pipe(Effect.as(json({ error: "Internal error" }, 500))))
  ))
  return { fetch, report, refresh: () => { session = crypto.randomUUID() } }
})

export const serve = (port: number) => Effect.gen(function* () {
  const { fetch, report, refresh } = yield* application
  const server = yield* Effect.acquireRelease(
    Effect.try(() => Bun.serve({ hostname: "127.0.0.1", port, maxRequestBodySize: 128 * 1024, fetch })),
    server => Effect.promise(() => server.stop(true))
  )
  return { server, report, refresh }
})

const main = Effect.gen(function* () {
  const dev = Bun.argv.includes("--dev")
  if (!dev) yield* build
  const { server, report, refresh } = yield* serve(Number(process.env.PORT ?? 5173))
  if (dev) {
    const mutex = yield* Semaphore.make(1)
    const check = <E>(source: BuildIssue["source"], task: Effect.Effect<unknown, E>) =>
      mutex.withPermits(1)(task).pipe(
        Effect.tap(() => Effect.sync(() => report(source))),
        Effect.catchCause(cause => Effect.gen(function* () {
          const message = Cause.pretty(cause)
          report(source, message)
          yield* Effect.logError(message)
        }))
      )
    // Keep the previous successful artifacts usable through a compiler error.
    yield* check("Solidity", compile(false))
    // Some watchers coalesce and repeat notifications. Only reset browser
    // clients when the bytes served by this process actually changed.
    let previous: string | undefined
    const bundle = check("Browser", build.pipe(Effect.tap(digest => Effect.sync(() => {
      if (previous !== undefined && previous !== digest) refresh()
      previous = digest
    }))))
    yield* bundle
    for (const dir of ["contracts", "web"]) {
      const change = dir === "contracts" ? check("Solidity", compile(false)) : bundle
      let scheduled: ReturnType<typeof setTimeout> | undefined
      yield* Effect.acquireRelease(
        Effect.sync(() => watch(dir, { recursive: true }, (_, file) => {
          if (!file || !/\.(sol|ts|css|html)$/.test(file) || file.includes("node_modules")) return
          clearTimeout(scheduled)
          scheduled = setTimeout(() => { Effect.runFork(change) }, 100)
        })),
        watcher => Effect.sync(() => { clearTimeout(scheduled); watcher.close() })
      )
    }
  }
  yield* Effect.log("Scaffold TEVM running at " + server.url)
  yield* Effect.never
})

if (import.meta.main) await Effect.runPromise(main.pipe(Effect.scoped, Effect.provide(LocalChain)))

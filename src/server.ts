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
const readMethods = new Set([
  "eth_chainId", "eth_blockNumber", "eth_getBalance", "eth_getCode", "eth_getStorageAt",
  "eth_getBlockByNumber", "eth_getBlockByHash", "eth_getTransactionByHash", "eth_getTransactionReceipt",
  "eth_getTransactionCount", "eth_getLogs", "eth_call", "eth_estimateGas", "eth_gasPrice"
])

export const application = Effect.gen(function* () {
  const studio = yield* makeStudio
  const transport = yield* Transport
  const context = yield* Effect.context<Effect.Services<typeof studio.state>>()
  let session = crypto.randomUUID()
  const request = (req: Request) => Effect.gen(function* () {
    const url = new URL(req.url)
    const origin = req.headers.get("origin")
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || (origin && origin !== url.origin)) {
      return new Response("Local requests only", { status: 403 })
    }
    const file = assets.get(url.pathname)
    if (req.method === "GET" && file) {
      return new Response(Bun.file("dist/" + file), { headers: {
        "cache-control": "no-store", "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'"
      } })
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      const address = url.searchParams.get("account") ?? undefined
      return json({ ...yield* studio.stateFor(address), session })
    }
    if (req.method === "GET" && url.pathname === "/api/version") return json({ session, revision: yield* studio.revision })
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
  return { fetch, refresh: () => { session = crypto.randomUUID() } }
})

export const serve = (port: number) => Effect.gen(function* () {
  const { fetch, refresh } = yield* application
  const server = yield* Effect.acquireRelease(
    Effect.try(() => Bun.serve({ hostname: "127.0.0.1", port, maxRequestBodySize: 128 * 1024, fetch })),
    server => Effect.promise(() => server.stop(true))
  )
  return { server, refresh }
})

const main = Effect.gen(function* () {
  yield* build
  const { server, refresh } = yield* serve(Number(process.env.PORT ?? 5173))
  yield* Effect.log("Scaffold TEVM running at " + server.url)
  if (Bun.argv.includes("--dev")) {
    const mutex = yield* Semaphore.make(1)
    for (const dir of ["contracts", "web"]) {
      const change = dir === "contracts" ? compile(true) : build.pipe(Effect.tap(() => Effect.sync(refresh)))
      yield* Effect.acquireRelease(
        Effect.sync(() => watch(dir, { recursive: true }, (_, file) => {
          if (!file || !/\.(sol|ts|css|html)$/.test(file)) return
          Effect.runFork(mutex.withPermits(1)(change).pipe(Effect.catchCause(cause => Effect.logError(Cause.pretty(cause)))))
        })),
        watcher => Effect.sync(() => watcher.close())
      )
    }
  }
  yield* Effect.never
})

if (import.meta.main) await Effect.runPromise(main.pipe(Effect.scoped, Effect.provide(LocalChain)))

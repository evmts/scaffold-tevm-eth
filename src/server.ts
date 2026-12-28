import { watch } from "node:fs"
import { parseError } from "./rpc.ts"
import { Cause, Effect, Semaphore } from "effect"
import { publicRpc, resolveFork, type Fork } from "./fork.ts"
import { chain } from "./stack.ts"
import { createStudio } from "./studio.ts"
import { compile } from "./compile.ts"
import { build } from "./build.ts"
import { changesFrom } from "./report.ts"
import { artifacts, localPlan } from "./generated.ts"
import { replay } from "./replay.ts"

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data, (_, value) =>
  typeof value === "bigint" ? String(value) :
  value instanceof Uint8Array ? "0x" + Buffer.from(value).toString("hex") : value
), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } })

const assets = new Map([["/", "index.html"], ["/app.js", "app.js"], ["/style.css", "style.css"]])
const chunk = /^\/chunk-[a-z0-9]{8,32}\.js$/
const acceptsGzip = (request: Request) => (request.headers.get("accept-encoding") ?? "").split(",")
  .some(token => /^gzip(?:\s*;\s*q=[01](?:\.\d+)?)?$/i.test(token.trim()) &&
    !/q=0(?:\.0+)?\s*$/i.test(token))

export type BuildIssue = { source: "Solidity" | "Browser", message: string }

export const createApplication = (fork?: Fork, imports?: Parameters<typeof createStudio>[1]) => Effect.gen(function* () {
  const studio = yield* createStudio(fork, imports)
  const context = yield* Effect.context<Effect.Services<typeof studio.state>>()
  const verifier = yield* Semaphore.make(1)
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
      const { contracts, ...state } = yield* studio.stateFor(address)
      // Deployments are immutable within one session. New sessions always
      // send the complete ABI, even at the same block height and revision.
      const reuse = req.headers.get("x-scaffold-contracts") === session
      return json({ ...state, contracts: reuse ? undefined : contracts, session })
    }
    if (req.method === "GET" && url.pathname === "/api/version") return json({
      session, revision: yield* studio.revision,
      issues: [...problems].map(([source, message]) => ({ source, message }))
    })
    if (req.method !== "POST") return new Response("Not found", { status: 404 })
    if (req.headers.get("content-type")?.split(";")[0] !== "application/json") return new Response(null, { status: 415 })
    if (url.pathname === "/rpc") {
      return yield* Effect.tryPromise(() => req.json()).pipe(
        Effect.flatMap(studio.rpc),
        Effect.match({
          onFailure: () => json(parseError),
          onSuccess: reply => reply === undefined ? new Response(null, { status: 204 }) : json(reply)
        })
      )
    }
    const body = yield* Effect.tryPromise({ try: () => req.json(), catch: () => Error("Invalid JSON") })
    if (url.pathname === "/api" || url.pathname === "/api/replay" || url.pathname === "/api/changes") {
      const expected = req.headers.get("if-match")
      if (origin && !expected) return json({ error: "Reload to connect to this session" }, 428)
      if (expected && expected !== '"' + session + '"') {
        return json({ error: "Local session changed. Reload before sending another command." }, 412)
      }
      if (url.pathname === "/api/changes") {
        if (!expected) return json({ error: "Missing studio session." }, 428)
        if (body?.base !== "HEAD" && body?.base !== "HEAD^1") return json({ error: "Choose HEAD or its first parent." }, 400)
        return json(yield* verifier.withPermits(1)(changesFrom(body.base, artifacts, localPlan)))
      }
      if (url.pathname === "/api/replay") {
        if (!expected) return json({ error: "Missing studio session." }, 428)
        const recording = yield* studio.recording
        if (body?.through === 0) return json(recording)
        const through = body?.through
        if (!Number.isInteger(through) || through < 1 || through > recording.steps.length) {
          return json({ error: "Choose a recorded step." }, 400)
        }
        // Only replay a prefix of this server's own captured actions.
        const scenario = { ...recording, steps: recording.steps.slice(0, through) }
        return yield* verifier.withPermits(1)(replay(scenario, fork)).pipe(
          Effect.match({ onSuccess: result => json(result), onFailure: error => json({ failed: error.message }) })
        )
      }
      return json(yield* studio.run(body))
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

export const application = createApplication()

export const serve = (port: number, fork?: Fork, imports?: Parameters<typeof createStudio>[1]) => Effect.gen(function* () {
  const { fetch, report, refresh } = yield* createApplication(fork, imports)
  const server = yield* Effect.acquireRelease(
    Effect.try({
      try: () => Bun.serve({ hostname: "127.0.0.1", port, maxRequestBodySize: 128 * 1024, fetch }),
      catch: cause => (cause as { code?: string }).code === "EADDRINUSE"
        ? Error(`Port ${port} is in use. Choose another one, for example PORT=${port + 1} bun run dev.`) : Error(String(cause))
    }),
    server => Effect.promise(() => server.stop(true))
  )
  return { server, report, refresh }
})

const main = (fork?: Fork) => Effect.gen(function* () {
  const dev = Bun.argv.includes("--dev")
  if (!dev) yield* build
  const { server, report, refresh } = yield* serve(Number(process.env.PORT ?? 5173), fork)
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
          if (!file || !/\.(sol|json|ts|css|html)$/.test(file) || file.includes("node_modules")) return
          clearTimeout(scheduled)
          scheduled = setTimeout(() => { Effect.runFork(change) }, 100)
        })),
        watcher => Effect.sync(() => { clearTimeout(scheduled); watcher.close() })
      )
    }
  }
  if (fork) yield* Effect.log(`Forked chain ${fork.chainId} from ${fork.host} at block ${fork.block}`)
  yield* Effect.log("Scaffold TEVM running at " + server.url)
  yield* Effect.never
})

if (import.meta.main) {
  // `bun run fork [url]` is `bun run dev` with a default upstream. Setting the
  // variable here also points deployment checks at the same network.
  const flag = Bun.argv.indexOf("--fork")
  if (flag > 0) process.env.FORK_URL = Bun.argv[flag + 1] ?? (process.env.FORK_URL || publicRpc)
  await Effect.runPromise(resolveFork(process.env).pipe(
    Effect.flatMap(fork => main(fork).pipe(Effect.scoped, Effect.provide(chain(fork)))),
    Effect.catch(error => Effect.sync(() => {
      console.error("Scaffold TEVM could not start. " + error.message)
      process.exitCode = 1
    }))
  ))
}

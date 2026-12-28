import { createHash } from "node:crypto"
import { readFileSync, renameSync, writeFileSync } from "node:fs"
import { Effect } from "effect"
import { deploymentOrder } from "./deploy.ts"
import { bundle, deploymentTargets, policy, targetsFile, type LivePlan } from "./export.ts"
import type { External } from "./external.ts"
import { artifacts, external, localPlan } from "./generated.ts"

type Target = { contract: string, chainId: string, address: string, runtimeHash?: string }

// Keep one entry per contract and chain, in place. Git has the earlier ones.
export function recordDeployment(entry: unknown) {
  const [target] = deploymentTargets([entry])
  const saved = JSON.parse(readFileSync(targetsFile, "utf8")) as Target[]
  const same = (item: Target) => item.contract === target.contract && item.chainId === target.chainId
  const next = saved.some(same) ? saved.map(item => same(item) ? target : item) : [...saved, target]
  deploymentTargets(next)
  // The new name does not end in .json, so a running dev server ignores it.
  const staged = targetsFile + ".next"
  writeFileSync(staged, JSON.stringify(next, null, 2) + "\n")
  renameSync(staged, targetsFile)
}

export const livePlan = Effect.gen(function* () {
  const steps = yield* deploymentOrder(artifacts, localPlan)
  // Projects can share this port. Keep their pending transactions apart.
  const id = createHash("sha256").update(process.cwd()).digest("hex").slice(0, 16)
  const addresses = Object.fromEntries(Object.entries<External>(external).map(([name, { address }]) => [name, address]))
  return { id, steps, external: addresses } satisfies LivePlan
})

const types: Record<string, string> = { html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css" }
const reply = (error: string, status: number) => Response.json({ error }, { status, headers: { "cache-control": "no-store" } })

// Serve the standalone console on loopback with the deployment plan. The
// browser wallet signs. This process sees addresses and hashes, never a key.
export const serveLaunch = (port: number) => Effect.gen(function* () {
  const plan = yield* livePlan
  let assets = yield* bundle(plan)
  const request = async (req: Request) => {
    const url = new URL(req.url), origin = req.headers.get("origin")
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || (origin && origin !== url.origin)) return reply("Local requests only", 403)
    // Browsers keep pending transactions per address. Use one address.
    if (req.method === "GET" && url.hostname === "localhost") return Response.redirect(`http://127.0.0.1:${url.port}${url.pathname}`, 307)
    if (req.method === "POST" && url.pathname === "/deployments") {
      if (!origin || req.headers.get("content-type") !== "application/json") return reply("Local requests only", 403)
      try { recordDeployment(await req.json()) }
      catch (error) { return reply((error as Error).message, 400) }
      assets = await Effect.runPromise(bundle(plan))
      return Response.json({ saved: targetsFile })
    }
    const name = url.pathname.slice(1) || "index.html", asset = assets.get(name)
    if (req.method !== "GET" || !asset) return new Response("Not found", { status: 404 })
    return new Response(asset as Uint8Array<ArrayBuffer>, { headers: {
      "content-type": types[name.split(".").at(-1)!], "content-security-policy": policy,
      "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store"
    } })
  }
  return yield* Effect.acquireRelease(
    Effect.try({
      try: () => Bun.serve({ hostname: "127.0.0.1", port, maxRequestBodySize: 4096, fetch: request }),
      catch: cause => (cause as { code?: string }).code === "EADDRINUSE"
        ? Error(`Port ${port} is in use. Choose another one, for example PORT=${port + 1} bun run deploy.`) : Error(String(cause))
    }),
    server => Effect.promise(() => server.stop(true))
  )
})

if (import.meta.main) await Effect.runPromise(Effect.gen(function* () {
  const server = yield* serveLaunch(Number(process.env.PORT ?? 5174))
  yield* Effect.log("Open " + server.url + " to deploy with your browser wallet")
  yield* Effect.never
}).pipe(Effect.scoped, Effect.catch(error => Effect.sync(() => {
  console.error(error.message)
  process.exitCode = 1
}))))

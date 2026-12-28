import { createHash } from "node:crypto"
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs"
import { Effect } from "effect"
import { artifacts } from "./generated.ts"
import { account } from "./inputs.ts"

export const policy = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; img-src data:; style-src 'self'; script-src 'self'; connect-src https: http://127.0.0.1:* http://localhost:*"
const headers = `/*
  Content-Security-Policy: ${policy}
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Cache-Control: no-cache
`
const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")
const fileName = /^(?:index\.html|launch\.(?:js|css)|chunk-[a-z0-9]+\.js)$/

export function deploymentTargets(targets: unknown) {
  if (!Array.isArray(targets)) throw Error("Expected an array in web/targets.json")
  const pins = new Map<string, string>()
  return targets.map((t, i) => {
    if (typeof t?.contract !== "string" || !Object.hasOwn(artifacts, t.contract) ||
      typeof t.chainId !== "string" || !/^[1-9]\d{0,77}$/.test(t.chainId) ||
      typeof t.address !== "string" || Object.keys(t).some(k => !["contract", "address", "chainId", "runtimeHash"].includes(k)) ||
      t.runtimeHash !== undefined && (typeof t.runtimeHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(t.runtimeHash))) {
      throw Error("Invalid web/targets.json entry " + (i + 1) + ". Provide contract, decimal chainId string, address and optionally a 32-byte runtimeHash.")
    }
    const address = account(t.address), runtimeHash = t.runtimeHash?.toLowerCase()
    if (runtimeHash) {
      const key = t.chainId + "/" + address.toLowerCase()
      if (pins.has(key) && pins.get(key) !== runtimeHash) throw Error("Conflicting runtime hashes for " + key)
      pins.set(key, runtimeHash)
    }
    return { contract: t.contract, chainId: t.chainId, address, runtimeHash }
  })
}

export const targetsFile = "web/targets.json"
export const savedTargets = () => deploymentTargets(JSON.parse(readFileSync(targetsFile, "utf8")))

// The published site never contains the deployment plan. Only the local
// deployment page passes one.
export type LivePlan = { id: string, steps: readonly PlanStep[], external: Readonly<Record<string, string>> }
export type PlanStep = { name: string, from?: number, args?: readonly unknown[], valueWei?: string }

// Refuse unknown files, symlinks and edited assets. Only replace output from
// a previous successful export, even if the user already has a site folder.
function previous() {
  if (!lstatSync("site", { throwIfNoEntry: false })) return []
  if (!lstatSync("site").isDirectory()) throw Error("Expected a site directory")
  const files = readdirSync("site")
  if (!files.length) return []
  if (files.some(f => !lstatSync("site/" + f).isFile()) || !files.includes("_headers")) throw Error("Unmanaged files in site/")
  const old = readFileSync("site/_headers", "utf8")
  if (!old.startsWith("# Scaffold TEVM assets\n")) throw Error("Unrecognized site/_headers")
  const names = files.filter(n => n !== "_headers").sort()
  const expected = manifest(names, name => readFileSync("site/" + name))
  if (names.some(n => !fileName.test(n)) || old !== expected) throw Error("Modified or extra files in site/. Move them before exporting.")
  return names
}

const manifest = (files: string[], read: (name: string) => Uint8Array) =>
  "# Scaffold TEVM assets\n" + files.map(name => "# " + digest(read(name)) + " " + name + "\n").join("") + headers

export const bundle = (plan?: LivePlan) => Effect.gen(function* () {
  // Do not bundle source paths or anything else from the generated module.
  const contracts = Object.entries(artifacts).map(([name, { abi, bytecode, notices }]) => ({ name, abi, bytecode, notices }))
  const targets = yield* Effect.try({ try: savedTargets, catch: cause => cause as Error })
  const result = yield* Effect.tryPromise(() => Bun.build({
    entrypoints: ["web/launch.ts"], target: "browser", minify: true, splitting: true,
    naming: { chunk: "chunk-[hash].[ext]" }, define: { __PROJECT__: JSON.stringify({ targets, contracts, plan }) }
  }))
  if (!result.success) return yield* Effect.fail(Error(result.logs.join("\n")))
  const assets = new Map<string, Uint8Array>()
  for (const output of result.outputs) {
    const name = output.path.slice(2)
    if (!fileName.test(name)) return yield* Effect.fail(Error("Unexpected asset " + name))
    assets.set(name, yield* Effect.tryPromise(async () => new Uint8Array(await output.arrayBuffer())))
  }
  for (const [name, file] of [["index.html", "web/launch.html"], ["launch.css", "web/launch.css"]]) {
    assets.set(name, readFileSync(file))
  }
  return assets
})

export const exportSite = Effect.gen(function* () {
  const assets = yield* bundle()
  return yield* Effect.try(() => {
    const old = previous()
    const names = [...assets.keys()].sort()
    mkdirSync("site", { recursive: true })
    const temp = mkdtempSync("site/.staging-")
    try {
      for (const [file, bytes] of assets) writeFileSync(temp + "/" + file, bytes)
      writeFileSync(temp + "/_headers", manifest(names, file => assets.get(file)!))
      for (const file of [...names.filter(name => name !== "index.html"), "index.html", "_headers"]) {
        renameSync(temp + "/" + file, "site/" + file)
      }
      for (const name of old) if (!assets.has(name)) unlinkSync("site/" + name)
    } finally {
      for (const file of readdirSync(temp)) unlinkSync(temp + "/" + file)
      rmdirSync(temp)
    }
    return names
  })
})

if (import.meta.main) await Effect.runPromise(exportSite.pipe(
  Effect.tap(files => Effect.sync(() => console.log("Static assets in site/\n" + files.join("\n"))))
))

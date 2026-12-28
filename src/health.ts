import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Effect } from "effect"
import { compilerPlan } from "./compile.ts"
import { bunCheck } from "./doctor.ts"
import { resolveFork } from "./fork.ts"

type Check = { id: string, status: "pass" | "fail" | "info", message: string }
export type Report = { ok: boolean, checks: Check[] }
type Options = { compiler: boolean, factory: boolean }
type Manifest = {
  name: string, dependencies?: Record<string, string>, devDependencies?: Record<string, string>
}

const check = (id: string, ok: boolean, message: string): Check => ({ id, status: ok ? "pass" : "fail", message })
const json = (file: string) => JSON.parse(readFileSync(file, "utf8"))
const frozen = "bun install --frozen-lockfile"

export function dependencies(path: "" | "web" | ".smithers", root = "."): Check {
  const id = path || "app"
  const dir = join(root, path)
  const install = path === ".smithers" ? "bun run tools:install" : frozen
  try {
    const pkg: Manifest = json(join(dir, "package.json"))
    const file = join(path === "web" ? root : dir, "bun.lock")
    const lock = Bun.JSONC.parse(readFileSync(file, "utf8")) as { workspaces: Record<string, Manifest> }
    const pin = lock.workspaces[path === "web" ? path : ""]
    if (!pin || pkg.name !== pin.name) return check(id, false, "Workspace name differs from bun.lock. Check " + file)
    let count = 0
    for (const group of ["dependencies", "devDependencies"] as const) {
      const direct = pkg[group] ?? {}
      const pinned = pin[group] ?? {}
      for (const name of new Set([...Object.keys(direct), ...Object.keys(pinned)])) {
        const version = direct[name]
        if (!version || pinned[name] !== version || !/^\d+\.\d+\.\d+(-[\w.-]+)?$/.test(version)) {
          return check(id, false, "Pin " + name + " to the same exact version in package.json and bun.lock.")
        }
        let present: string | undefined
        try { present = json(join(dir, "node_modules", name, "package.json")).version } catch {}
        if (present !== version) return check(id, false,
          `${name} needs ${version}, found ${present ?? "no installation"}. Run ${install}.`)
        count++
      }
    }
    return check(id, true, `${count} direct dependencies match the lockfile.`)
  } catch {
    return check(id, false, "Check " + join(dir, "package.json") + " and its bun.lock.")
  }
}

function version(bin: string) {
  const result = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 3000 })
  return result.status === 0 ? result.stdout.trim() : ""
}

export function compilerCheck(fresh: boolean, required: boolean, version: string, built = fresh): Check {
  const available = /\b0\.8\.30\+commit\.73712a01\b/.test(version)
  if (!built) return check("contracts", false, "Solidity inputs changed or artifacts are missing. " +
    (available ? "" : "Install native solc 0.8.30. ") + "Run bun run compile.")
  if (!fresh && (available || !required)) return { id: "contracts", status: "info",
    message: "Deployment settings changed. The next bun run dev applies them." }
  if (available) return check("contracts", true, "Solidity inputs match the artifacts. Native solc 0.8.30 is available.")
  if (required) return check("contracts", false, "Install native solc 0.8.30 and put it on PATH.")
  return { id: "contracts", status: "info", message: "Solidity inputs match. Install solc 0.8.30 to edit contracts." }
}

// Use the real native binding. Scope an empty node, without deploying user code,
// listening on a port, creating files or contacting a remote provider.
const native = Effect.gen(function* () {
  const [{ LocalChain }, { getChainId }] = yield* Effect.promise(() => Promise.all([
    import("./stack.ts"), import("@tevm/effect")
  ]))
  const chain = yield* getChainId().pipe(Effect.provide(LocalChain))
  return check("ZEVM", Number(chain) === 900, `${process.platform} ${process.arch}, local chain ${chain}.`)
}).pipe(Effect.catchCause(() => Effect.succeed(check("ZEVM", false,
  `Could not start ZEVM for ${process.platform} ${process.arch}. Reinstall with optional packages enabled on this architecture.`))))

export const diagnose = (options: Options) => Effect.gen(function* () {
  const checks: Check[] = []
  checks.push(bunCheck(Bun.version, json("package.json").packageManager))
  const app = dependencies("")
  checks.push(app, dependencies("web"))
  if (app.status === "pass") checks.push(yield* native)
  // Contact an upstream only when this environment already asks for a fork.
  if (process.env.FORK_URL || process.env.FORK_BLOCK) checks.push(yield* resolveFork(process.env).pipe(Effect.match({
    onFailure: error => check("fork", false, error.message),
    onSuccess: fork => check("fork", true, `${fork?.host}, chain ${fork?.chainId}, block ${fork?.block}.`)
  })))
  checks.push(yield* compilerPlan.pipe(
    Effect.map(({ fresh, built }) => compilerCheck(fresh, options.compiler, version("solc"), built !== undefined)),
    Effect.catch(error => Effect.succeed(check("contracts", false, error.message))),
    Effect.catchCause(() => Effect.succeed(check("contracts", false, "Cannot read the Solidity sources.")))
  ))
  if (options.factory) {
    if (!(yield* Effect.promise(() => Bun.file(".smithers/FACTORY.ts").exists()))) {
      checks.push(check("factory", false, "Smithers tooling requires the full starter profile."))
    } else {
      const node = version("node")
      checks.push(check("Node", /^v26\./.test(node), `${node || "Missing"}. Smithers uses Node 26.`), dependencies(".smithers"))
    }
  }
  return { ok: checks.every(item => item.status !== "fail"), checks }
})

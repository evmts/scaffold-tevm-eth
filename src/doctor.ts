import type { Report } from "./health.ts"

// The lockfile and CI pin one Bun version. Later 1.x releases also work, so a
// fresh Bun install can start without a downgrade. This loads before Effect.
export function bunCheck(found: string, packageManager: string) {
  const pinned = packageManager.replace(/^bun@/, "")
  if (found === pinned) return { id: "Bun", status: "pass" as const, message: found }
  if (Bun.semver.satisfies(found, ">=" + pinned + " <2.0.0")) {
    return { id: "Bun", status: "info" as const, message: `${found}. CI uses ${pinned}.` }
  }
  return { id: "Bun", status: "fail" as const, message: `Needs Bun ${pinned} or a later 1.x, found ${found}. Run bun upgrade.` }
}

const args = process.argv.slice(2)
const json = args.includes("--json")
const usage = "Usage: bun run doctor [--json] [--compiler] [--factory]"

async function run(): Promise<Report> {
  // The only check that must work even if Effect hasn't been installed.
  if (!await Bun.file("node_modules/effect/package.json").exists()) return {
    ok: false, checks: [{ id: "install", status: "fail", message: "Missing dependencies. Run bun install --frozen-lockfile." }]
  }
  const { Effect } = await import("effect")
  const { diagnose } = await import("./health.ts")
  return Effect.runPromise(diagnose({ compiler: args.includes("--compiler"), factory: args.includes("--factory") }))
}

if (import.meta.main) {
  if (args.includes("--help")) console.log(usage)
  else if (args.some(arg => !["--json", "--compiler", "--factory"].includes(arg))) {
    console.error(usage)
    process.exitCode = 2
  } else {
    const report = await run().catch((): Report => ({
      ok: false, checks: [{ id: "startup", status: "fail", message: "Cannot load the project. Check the working directory and run bun install --frozen-lockfile." }]
    }))
    if (json) console.log(JSON.stringify(report, null, 2))
    else {
      for (const { id, status, message } of report.checks) {
        console.log(status.toUpperCase().padEnd(5), id.padEnd(12), message)
      }
      console.log(report.ok ? "Ready. Run bun run dev to open the studio." : "Fix the failed checks and run bun run doctor again.")
    }
    if (!report.ok) process.exitCode = 1
  }
}
